import json
from datetime import date

import numpy as np
from conftest import NOW

from gato import classify
from gato.backfill import import_file
from gato.demo import gp_row
from gato.store import Store


def series(days=60, drift=0.0, inc=0.05, lon=10.0):
    t = np.arange(days, dtype=float) + NOW.timestamp() / 86400 - days + 1
    return np.column_stack([t, lon + drift * np.arange(days), np.full(days, drift),
                            np.full(days, inc), np.full(days, 0.0003)])


def observe(h, cfg):
    return classify.observe(classify.clean(h, cfg), cfg, NOW.timestamp() / 86400)


def test_simulated_belt_is_classified_as_built(demo):
    """Checks the code against its own simulation. It is not a measure of real accuracy."""
    kinds, wrong = demo["truth"]["kinds"], []
    for s in demo["sats"]:
        k = kinds[s["norad"]]
        if k in ("station_kept", "inclined_controlled", "librating") and s["cls"] != k:
            wrong.append((s["name"], k, s["cls"]))
        if k in ("relocating", "visitor"):
            assert classify.CONTROL[s["cls"]] == "controlled", s["name"]
        if k in ("drifting", "graveyard"):
            assert s["cls"] in ("drifting", "graveyard"), s["name"]
    assert not wrong


def test_only_the_planted_status_errors_are_flagged(demo):
    flagged = [s for s in demo["sats"] if s["verdict"] == "mismatch"]
    kinds = demo["truth"]["kinds"]
    assert sorted(kinds[s["norad"]] for s in flagged) == [
        "drifting", "drifting", "librating", "librating", "station_kept", "station_kept"]


def test_single_bad_element_set_is_dropped_but_a_real_step_is_kept(cfg):
    h = series()
    h[30, 2] = 0.4
    assert len(classify.clean(h, cfg)) == 59
    assert observe(h, cfg)["manoeuvres"] == []
    h = series()
    h[30:, 2] = 0.4
    assert len(classify.clean(h, cfg)) == 60
    assert [m[1] for m in observe(h, cfg)["manoeuvres"]] == ["EW"]


def test_step_seen_only_in_the_newest_element_set_is_not_a_manoeuvre_yet(cfg):
    h = series()
    h[-1, 2] = 0.4
    assert observe(h, cfg)["manoeuvres"] == []


def test_stale_and_ambiguous_objects_stay_unknown(cfg):
    old = series()
    old[:, 0] -= 40
    assert observe(old, cfg)["cls"] == "unknown"
    assert observe(series(1, inc=5), cfg)["cls"] == "unknown"
    assert classify.observe(None, cfg, 0)["cls"] == "unknown"
    # held at a stable point with no manoeuvre: indistinguishable from slow libration
    assert observe(series(inc=5, lon=75.1), cfg)["cls"] == "unknown"


def test_highly_inclined_design_orbits_are_not_called_librating(cfg):
    for days in (1, 60):
        assert observe(series(days, drift=-0.11, inc=40, lon=134.6), cfg)["cls"] == "unknown"


def test_short_history_gives_only_a_provisional_flag(cfg):
    cat = {"type": "PAY", "status": "+", "launch": "2005-01-01"}
    obs = observe(series(1, drift=2.0, inc=9), cfg)
    assert (obs["cls"], obs["basis"]) == ("drifting", "provisional")
    assert classify.compare(cat, obs, cfg, NOW.date())[0] == "possible_mismatch"
    obs = observe(series(drift=2.0, inc=9), cfg)
    assert classify.compare(cat, obs, cfg, NOW.date())[0] == "mismatch"
    assert classify.compare(cat | {"launch": "2026-11-20"}, obs, cfg, NOW.date())[0] \
        == "not_assessed"
    assert classify.compare(cat | {"type": "DEB"}, obs, cfg, NOW.date())[0] == "not_assessed"
    assert classify.compare(cat | {"status": ""}, obs, cfg, date(2027, 1, 1))[0] == "not_assessed"


def test_backfill_imports_once(tmp_path, cfg):
    import csv

    import pytest
    rows = [gp_row(123456, "A", NOW, 10, 0, 0.1)] * 2
    src = tmp_path / "hist.csv"
    with open(src, "w", newline="") as f:
        w = csv.DictWriter(f, rows[0])
        w.writeheader()
        w.writerows(rows)
    store = Store(tmp_path / "data")
    assert import_file(store, src, cfg) == (1, 0)
    assert len(store.load_history(NOW, 180)[123456]) == 1
    with pytest.raises(RuntimeError, match="before"):
        import_file(store, src, cfg)


def test_exported_files_are_consistent(demo):
    data = demo["root"] / "site" / "data"
    meta = json.loads((data / "meta.json").read_text())
    sats = json.loads((data / "sats.json").read_text())
    pos = np.fromfile(data / "positions.bin", "<f4").reshape(len(sats), meta["samples"], 3)
    assert meta["simulated"] and np.isfinite(pos).all()
    held = [i for i, s in enumerate(sats) if s["cls"] == "station_kept"]
    lon = np.degrees(np.arctan2(pos[held, 1, 1], pos[held, 1, 0]))
    diff = (lon - [sats[i]["lon"] for i in held] + 180) % 360 - 180
    assert np.abs(diff).max() < 0.1
