"""One run: fetch -> validate -> store -> classify -> screen -> export."""

import shutil
from datetime import datetime, timezone
from pathlib import Path

from . import classify, export, fetch, screen
from .config import ROOT, expected_pairs, reviewed_alerts
from .orbits import summarise


def run_live(store, site, cfg, now, get=fetch.download):
    """A scheduled run. Any problem with the orbit file raises, leaving the old page in place."""
    log, warnings = store.read_json("fetch_log.json", {}), []
    fetch.check_interval(log, "celestrak_gp", now, cfg["fetch"]["min_interval_hours"])
    text = get(fetch.GP_URL)
    log["celestrak_gp"] = now.isoformat(timespec="seconds")
    store.write_json("fetch_log.json", log)
    store.save_raw("gp", now, text, "csv")
    counts = store.read_json("counts.json", {})
    rows = fetch.parse_gp(text, cfg, counts.get("gp"))
    store.write_json("counts.json", {"gp": len(rows)})

    catalog = store.read_json("catalog.json", {})
    if not store.status_path(now).exists():
        catalog = _refresh_catalog(store, catalog, rows, cfg, now, log, warnings, get)
    if not catalog:
        raise fetch.FetchError("No status catalogue available yet: " + "; ".join(warnings))
    return process(store, site, cfg, now, rows, catalog, warnings)


def _refresh_catalog(store, catalog, rows, cfg, now, log, warnings, get):
    """Daily SATCAT, weekly GCAT. A failure here is reported but does not stop the orbits."""
    gcat = {k: v["gcat"] for k, v in catalog.items() if v.get("gcat")}
    last = log.get("gcat")
    if not last or (now - datetime.fromisoformat(last)).days >= 7:
        try:
            text = get(fetch.GCAT_URL)
            store.save_raw("gcat", now, text, "tsv")
            gcat = {str(k): v for k, v in fetch.parse_gcat(text).items()}
            log["gcat"] = now.isoformat(timespec="seconds")
        except fetch.FetchError as e:
            warnings.append(f"GCAT not updated: {e}")
    try:
        text = get(fetch.SATCAT_URL)
        store.save_raw("satcat", now, text, "csv")
        new = fetch.parse_satcat(text, {int(r["NORAD_CAT_ID"]) for r in rows})
        catalog = {str(k): v | {"gcat": gcat.get(str(k), "")} for k, v in new.items()}
        store.write_status(now, catalog)
        store.write_json("catalog.json", catalog)
        log["satcat"] = now.isoformat(timespec="seconds")
    except fetch.FetchError as e:
        warnings.append(f"SATCAT not updated: {e}")
    store.write_json("fetch_log.json", log)
    return catalog


def process(store, site, cfg, now, rows, catalog, warnings=(), simulated=False,
            expected=None, reviewed=None, write_page=True):
    now_day = now.timestamp() / 86400
    raw = store.load_history(now, cfg["history"]["window_days"])
    fresh, kept, sats, clean = [], [], [], {}
    for row in rows:
        s = summarise(row)
        if s is None:
            continue
        norad = int(row["NORAD_CAT_ID"])
        t = s.epoch.timestamp() / 86400
        if norad not in raw or t > raw[norad][-1, 0] + 1 / 1440:
            fresh.append((norad, s))
        kept.append((row, norad, s))
    store.append_history(now, fresh)
    raw = store.load_history(now, cfg["history"]["window_days"])

    for row, norad, s in kept:
        cat = catalog.get(str(norad), {})
        h = raw.get(norad)
        h = clean[norad] = classify.clean(h, cfg) if h is not None else None
        obs = classify.observe(h, cfg, now_day)
        verdict, note = classify.compare(cat, obs, cfg, now.date())
        man = obs["manoeuvres"]
        sats.append({
            "norad": norad, "name": row["OBJECT_NAME"].strip(), "owner": cat.get("owner", ""),
            "type": cat.get("type", "UNK"), "epoch": s.epoch.isoformat(timespec="seconds"),
            "lon": s.lon, "drift": s.drift, "inc": s.inc, "ecc": s.ecc, "cls": obs["cls"],
            "last_man": datetime.fromtimestamp(man[-1][0] * 86400, timezone.utc) if man else None,
            "cat": cat, "obs": obs, "verdict": verdict, "note": note,
        })

    rows = [k[0] for k in kept]
    state = store.read_json("pairs.json", {})
    pairs, log = screen.update(
        state, screen.close_pairs(rows, now, cfg), sats, now, cfg,
        expected_pairs() if expected is None else expected,
        reviewed_alerts() if reviewed is None else reviewed)
    store.log_alerts(log)
    store.write_json("pairs.json", state)

    if write_page:
        site = Path(site)
        if site.exists():
            shutil.rmtree(site)
        shutil.copytree(ROOT / "web", site)
        export.write_site(site, rows, sats, pairs, clean, {
            "simulated": simulated, "warnings": list(warnings),
            "learning_until": state["learning_until"], "started": state["started"],
            "sources": store.read_json("fetch_log.json", {}),
        }, now, cfg)
    return sats, pairs
