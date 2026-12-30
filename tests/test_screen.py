import copy
from datetime import timedelta

import numpy as np
from conftest import NOW

from gato import screen
from gato.demo import gp_row


def sat(norad, cls="station_kept", **kw):
    return {"norad": norad, "name": f"S{norad} X", "owner": f"O{norad}", "type": "PAY",
            "epoch": "e0", "drift": 0.0, "cls": cls, "last_man": None} | kw


def run(cfg, distances, a=None, b=None, start_day=20, expected=None, reviewed=(), state=None):
    """Feed one pair a distance per day; the tool has already been running for start_day days."""
    state = state if state is not None else {"started": NOW.isoformat()}
    history, logs = [], []
    for k, km in enumerate(distances):
        now = NOW + timedelta(days=start_day + k)
        s = [(a or sat(1)) | {"epoch": f"e{k}"}, b or sat(2)]
        p = [] if km is None else [{"i": 0, "j": 1, "min_km": km, "t_min": 1.0, "dwell_h": 72.0}]
        out, log = screen.update(state, p, s, now, cfg, expected or {}, set(reviewed))
        history.append(out[0] if out else None)
        logs += log
    return history, logs


def test_closest_approach_matches_a_fine_propagation(cfg):
    rows = [gp_row(1, "A", NOW, 10, 0.0, 0.05), gp_row(2, "B", NOW, 10.6, -0.25, 0.4)]
    (p,) = screen.close_pairs(rows, NOW, cfg)
    r, _ = screen.propagate(rows, screen.jd_of(NOW), np.arange(0, 72 * 60 + 0.1, 0.25))
    fine = np.linalg.norm(r[0] - r[1], axis=1).min()
    assert abs(p["min_km"] - fine) < 0.5


def test_same_longitude_but_different_altitude_is_not_close(cfg):
    rows = [gp_row(1, "A", NOW, 10, 0, 0.05), gp_row(2, "B", NOW, 10, -4, 0.05)]
    (p,) = screen.close_pairs(rows, NOW + timedelta(hours=3), cfg) or [{"min_km": 999}]
    assert p["min_km"] > 150


def test_planted_visitor_reaches_level_3(demo):
    want = {demo["truth"]["visitor"], demo["truth"]["target"]}
    (p,) = [p for p in demo["pairs"] if {p["a"], p["b"]} == want]
    assert p["level"] == 3 and p["min_km"] >= 10
    log = (demo["store"].root / "alerts" / "log.csv").read_text().splitlines()
    assert any(str(demo["truth"]["visitor"]) in ln for ln in log)


def test_levels_rise_and_clear_with_hysteresis(cfg):
    cfg["screen"]["publish_max_level"] = 3
    mover = sat(1, last_man=NOW + timedelta(days=19))
    h, log = run(cfg, [90] + [40] * 8 + [120, 160, None, None, None, None], a=mover)
    assert [x and x["level"] for x in h[:10]] == [0, 2, 2, 2, 2, 2, 2, 2, 3, 2]
    assert log[-1]["level"] == 0
    h, _ = run(cfg, [120, 120, 120])  # never inside raise_km
    assert h == [None] * 3


def test_level_needs_two_orbit_updates_and_a_stop(cfg):
    h, _ = run(cfg, [40, 40])
    assert [x["level"] for x in h] == [0, 1]
    h, _ = run(cfg, [40, 40], a=sat(1, drift=0.8))
    assert h[-1]["level"] == 0
    h, _ = run(cfg, [40, 40], a=sat(1, cls="drifting"))
    assert h[-1]["level"] == 0


def test_baseline_expected_and_fleet_pairs_raise_nothing(cfg):
    assert run(cfg, [40] * 5, start_day=2)[0][-1]["known"]
    h, _ = run(cfg, [40] * 5, expected={(1, 2): "servicing mission"})
    assert h[-1]["level"] == 0 and h[-1]["expected"] == "servicing mission"
    assert screen.fleet({"name": "ASTRA 1KR", "owner": "SES"}, {"name": "ASTRA 1L", "owner": "SES"})
    assert not screen.fleet({"name": "ASTRA 1KR", "owner": "SES"}, {"name": "ASTRA 1L", "owner": ""})


def test_distance_below_resolution_is_never_published(cfg):
    h, _ = run(cfg, [9.99, 9.99])
    assert h[-1]["min_km"] is None and h[-1]["t_min"] is None and h[-1]["ambiguous"]


def test_publication_cap_until_reviewed(cfg):
    mover = sat(1, last_man=NOW + timedelta(days=19))
    capped = copy.deepcopy(cfg)
    capped["screen"]["publish_max_level"] = 1
    h, log = run(capped, [40] * 9, a=mover)
    assert h[-1]["level"] == 1 and "manoeuvred" not in h[-1]["reason"] and log[-1]["withheld"]
    start = (NOW + timedelta(days=20)).date().isoformat()
    h, _ = run(capped, [40] * 9, a=mover, reviewed=[((1, 2), start)])
    assert h[-1]["level"] == 3
