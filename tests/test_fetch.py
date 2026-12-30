import csv
import io
import urllib.error
from datetime import timedelta

import pytest
from conftest import NOW

from gato import fetch, pipeline
from gato.demo import gp_row
from gato.store import Store


def as_csv(rows, delimiter=","):
    f = io.StringIO()
    w = csv.DictWriter(f, rows[0], delimiter=delimiter)
    w.writeheader()
    w.writerows(rows)
    return f.getvalue()


def belt(n=600):
    return [gp_row(100000 + k, f"T-{k}", NOW - timedelta(hours=6), k * 0.6 - 180, 0, 0.05)
            for k in range(n)]


def satcat(n=1200):
    return as_csv([{"OBJECT_NAME": f"T-{k}", "NORAD_CAT_ID": 100000 + k, "OBJECT_TYPE": "PAY",
                    "OPS_STATUS_CODE": "+", "OWNER": "US", "LAUNCH_DATE": "2010-01-01",
                    "DECAY_DATE": "", "PERIOD": "1436.1"} for k in range(n)])


def gcat():
    return "#JCAT\tSatcat\tActive\n# updated\n" + "".join(
        f"S{k}\t{100000 + k}\tA\n" for k in range(1200))


SOURCES = {fetch.GP_URL: lambda: as_csv(belt()), fetch.SATCAT_URL: satcat, fetch.GCAT_URL: gcat}


def test_keeps_newest_epoch_and_six_digit_numbers(cfg):
    rows = belt()
    rows.append(rows[0] | {"EPOCH": NOW.strftime("%Y-%m-%dT%H:%M:%S.%f")})
    out = fetch.parse_gp(as_csv(rows), cfg)
    assert len(out) == 600
    assert out[0]["NORAD_CAT_ID"] == "100000" and out[0]["EPOCH"].startswith("2026-12-30T12")


def test_filters_objects_outside_the_belt(cfg):
    rows = belt()
    rows[0]["MEAN_MOTION"], rows[1]["ECCENTRICITY"], rows[2]["INCLINATION"] = "2.0", "0.7", "80"
    assert len(fetch.parse_gp(as_csv(rows), cfg)) == 597


@pytest.mark.parametrize("text", [
    "", "<html>blocked</html>", "GP data has not updated since your last download"])
def test_rejects_a_page_that_is_not_a_catalogue(cfg, text):
    with pytest.raises(fetch.FetchError):
        fetch.parse_gp(text, cfg)


def test_rejects_partial_and_malformed_catalogues(cfg):
    with pytest.raises(fetch.FetchError, match="only"):
        fetch.parse_gp(as_csv(belt(50)), cfg)
    with pytest.raises(fetch.FetchError, match="partial"):
        fetch.parse_gp(as_csv(belt()), cfg, previous_count=1000)
    rows = belt()
    for r in rows[:30]:
        r["MEAN_MOTION"] = "??"
    with pytest.raises(fetch.FetchError, match="malformed"):
        fetch.parse_gp(as_csv(rows), cfg)


def test_http_error_is_not_retried(monkeypatch):
    calls = []

    def refuse(req, timeout):
        calls.append(1)
        raise urllib.error.HTTPError(req.full_url, 403, "no", {}, io.BytesIO(b"blocked"))

    monkeypatch.setattr(fetch.urllib.request, "urlopen", refuse)
    with pytest.raises(fetch.FetchError, match="403"):
        fetch.download(fetch.GP_URL)
    assert len(calls) == 1


def test_live_run_then_failures_leave_the_page_alone(tmp_path, cfg):
    store, site, calls = Store(tmp_path / "data", tmp_path / "raw"), tmp_path / "site", []

    def get(url):
        calls.append(url)
        return SOURCES[url]()

    pipeline.run_live(store, site, cfg, NOW, get)
    page = (site / "data" / "meta.json").read_text()
    snapshot = store.status_path(NOW).read_text()
    assert snapshot.count("\n") == 1201 and ",+,A," in snapshot
    assert len(list((tmp_path / "raw").rglob("*.gz"))) == 3

    with pytest.raises(fetch.FetchError, match="minimum interval"):
        pipeline.run_live(store, site, cfg, NOW + timedelta(hours=1), get)
    assert len(calls) == 3

    with pytest.raises(fetch.FetchError):
        pipeline.run_live(store, site, cfg, NOW + timedelta(hours=6), lambda url: "oops")
    assert (site / "data" / "meta.json").read_text() == page

    calls.clear()  # same day: orbits again, status not downloaded or overwritten
    pipeline.run_live(store, site, cfg, NOW + timedelta(hours=9), get)
    assert calls == [fetch.GP_URL]
    with pytest.raises(FileExistsError):
        store.write_status(NOW, {})


def test_status_source_failure_is_reported_but_orbits_continue(tmp_path, cfg):
    store = Store(tmp_path / "data")
    pipeline.run_live(store, tmp_path / "s", cfg, NOW, lambda u: SOURCES[u]())

    def get(url):
        if url == fetch.SATCAT_URL:
            raise fetch.FetchError("HTTP 500")
        return SOURCES[url]()

    pipeline.run_live(store, tmp_path / "s", cfg, NOW + timedelta(days=1), get)
    assert "SATCAT not updated" in (tmp_path / "s" / "data" / "meta.json").read_text()
    assert not store.status_path(NOW + timedelta(days=1)).exists()


def test_public_files_hold_no_element_sets(tmp_path, cfg):
    store, site = Store(tmp_path / "data"), tmp_path / "site"
    pipeline.run_live(store, site, cfg, NOW, lambda u: SOURCES[u]())
    for root in (store.root, site / "data"):
        for p in root.rglob("*"):
            if p.suffix in (".json", ".csv"):
                assert "MEAN_ANOMALY" not in p.read_text().upper()
                assert "BSTAR" not in p.read_text().upper()
