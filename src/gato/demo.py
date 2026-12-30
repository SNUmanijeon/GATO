"""Simulated belt with known behaviours, run through the real pipeline.

Used for tests and for looking at the page without network access. Every satellite is fictional
and the page shows a "simulated data" banner.
"""

from datetime import datetime, timedelta, timezone

import numpy as np

from .orbits import EARTH_RATE, SMA_PER_DRIFT, gmst_deg, jd_of, natural_accel, wrap180

J2_RATE = 0.0134  # deg/day: secular J2 motion of mean longitude at GEO
KINDS = {  # behaviour: (count, declared status)
    "station_kept": (130, "+"), "inclined_controlled": (25, "+"), "relocating": (6, "+"),
    "librating": (18, "-"), "drifting": (22, "-"), "graveyard": (25, "-"),
}


def gp_row(norad, name, when, lon, drift, inc, ecc=0.0003, raan=80.0, argp=30.0):
    """An OMM row whose mean longitude and drift are the ones given."""
    jd = jd_of(when)
    return {
        "OBJECT_NAME": name, "OBJECT_ID": "2000-001A", "EPOCH": when.strftime("%Y-%m-%dT%H:%M:%S.%f"),
        "MEAN_MOTION": f"{(EARTH_RATE + drift - J2_RATE) / 360:.8f}", "ECCENTRICITY": f"{ecc:.7f}",
        "INCLINATION": f"{inc:.4f}", "RA_OF_ASC_NODE": f"{raan:.4f}",
        "ARG_OF_PERICENTER": f"{argp:.4f}",
        "MEAN_ANOMALY": f"{(lon + float(gmst_deg(jd)) - raan - argp) % 360:.4f}",
        "EPHEMERIS_TYPE": "0", "CLASSIFICATION_TYPE": "U", "NORAD_CAT_ID": str(norad),
        "ELEMENT_SET_NO": "999", "REV_AT_EPOCH": "1", "BSTAR": "0", "MEAN_MOTION_DOT": "0",
        "MEAN_MOTION_DDOT": "0",
    }


def _track(kind, rng, days, lon0):
    """Daily (lon, drift, inc) for one behaviour."""
    lon, drift, inc = np.empty(days), np.empty(days), np.empty(days)
    x, i = float(lon0), 0.03 + 0.04 * rng.random()
    d = 0.0
    if kind == "inclined_controlled":
        i = rng.uniform(1, 6)
    elif kind == "librating":
        x = rng.choice([75.1, -104.9]) + rng.uniform(8, 45) * rng.choice([-1, 1])
        i = rng.uniform(4, 14)
    elif kind == "drifting":
        d, i = rng.uniform(0.6, 5) * rng.choice([-1, 1]), rng.uniform(4, 14)
    elif kind == "graveyard":
        d, i = rng.uniform(250, 420) / SMA_PER_DRIFT, rng.uniform(1, 14)
    centre, stop = x, rng.integers(days - 12, days + 12)
    go = stop - rng.integers(15, 30)
    for k in range(days):
        if kind in ("station_kept", "inclined_controlled") and abs(x - centre) > 0.04 \
                and (x - centre) * d >= 0:
            d = -np.sign(x - centre) * 0.022
        if kind == "relocating":
            if k == go:
                d = rng.uniform(0.5, 2) * rng.choice([-1, 1])
            if k == stop:
                d, centre = 0.0, x
            if not go <= k < stop and abs(x - centre) > 0.04 and (x - centre) * d >= 0:
                d = -np.sign(x - centre) * 0.022
        lon[k], drift[k], inc[k] = x, d, i
        a = float(natural_accel(x))
        x, d = x + d + a / 2, d + a
        i += 0.85 / 365 if kind in ("inclined_controlled", "librating", "drifting") else 0
        if kind in ("station_kept", "relocating") and i > 0.09:
            i = 0.02
    return lon, drift, inc


def scenario(now, days=120, seed=7):
    """(rows for each day, catalogue, truth). Includes staged status errors and one approach."""
    rng = np.random.default_rng(seed)
    objects, catalog, truth = [], {}, {}
    norad = 900001  # six digits on purpose
    for kind, (count, status) in KINDS.items():
        slots = np.linspace(-175, 175, count) + rng.uniform(-0.5, 0.5, count)
        for q in range(count):
            objects.append((norad, *_track(kind, rng, days, slots[q]), rng.uniform(0, 360)))
            truth[norad] = kind
            wrong = (kind in ("drifting", "librating") and q < 2) or \
                    (kind == "station_kept" and q in (40, 41))
            s = {"+": "-", "-": "+"}[status] if wrong else status
            catalog[str(norad)] = {"name": f"SIM-{norad - 900000:03d}", "type": "PAY", "status": s,
                                   "owner": f"OP{norad % 9}", "launch": "2012-05-01",
                                   "gcat": ""}
            norad += 1
    # One satellite leaves its slot and stops 0.05 deg from another, 12 days before the end.
    target = objects[60]
    lon, drift, inc = _track("station_kept", rng, days, float(target[1][0]) - 0.05)
    arrive = days - 12
    for k in range(arrive - 20, arrive):
        lon[k], drift[k] = lon[arrive] - 0.8 * (arrive - k), 0.8
    lon[:arrive - 20], drift[:arrive - 20] = lon[arrive] - 16, 0.0
    lon[arrive:], drift[arrive:], inc[:] = target[1][arrive:] - 0.05, target[2][arrive:], 0.05
    objects.append((norad, lon, drift, inc, target[4]))
    truth[norad] = "visitor"
    catalog[str(norad)] = {"name": f"SIM-{norad - 900000:03d}", "type": "PAY", "status": "+",
                           "owner": "OPX", "launch": "2014-09-01", "gcat": ""}
    daily = []
    for k in range(days):
        when = now - timedelta(days=days - 1 - k, hours=5)
        daily.append([gp_row(n, f"SIM-{n - 900000:03d}", when, float(wrap180(lo[k])), dr[k],
                             ic[k], raan=raan) for n, lo, dr, ic, raan in objects])
    return daily, catalog, {"kinds": truth, "visitor": norad, "target": target[0]}


def build(store, site, cfg, now=None, days=120, live_days=30):
    from .orbits import summarise
    from .pipeline import process

    now = now or datetime.now(timezone.utc)
    daily, catalog, truth = scenario(now, days)
    past = [(int(r["NORAD_CAT_ID"]), summarise(r)) for day in daily[:-live_days] for r in day]
    store.append_history(None, past, name="backfill/simulated.csv")
    for k in range(live_days, 0, -1):
        sats, pairs = process(store, site, cfg, now - timedelta(days=k - 1), daily[-k], catalog,
                              simulated=True, expected={}, reviewed=set(), write_page=k == 1)
    return sats, pairs, truth
