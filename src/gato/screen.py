"""Proximity screening. A screening aid from public element sets, not a safety service."""

from datetime import datetime, timedelta

import numpy as np
from scipy.spatial import cKDTree

from .classify import CONTROL
from .orbits import jd_of, propagate

FAST_KM_S = 1.0  # pairs closing faster than this are brief crossings and may be missed


def close_pairs(rows, now, cfg, r=None, v=None):
    """Closest approach over the look-ahead window for every pair within `clear_km`.

    Works on full 3-D positions, so altitude and north-south offsets count, not just longitude.
    Returns dicts with row indices i < j, min_km, t_min (hours) and dwell_h within clear_km.
    """
    c = cfg["screen"]
    step = c["step_minutes"]
    minutes = np.arange(0, c["ahead_hours"] * 60 + 1, step)
    if r is None:
        r, v = propagate(rows, jd_of(now), minutes)
    half = step * 60 / 2
    reach = c["clear_km"] + FAST_KM_S * half
    found = []
    for k in range(r.shape[1]):
        ok = np.flatnonzero(np.isfinite(r[:, k, 0]))
        if len(ok) < 2:
            continue
        p = cKDTree(r[ok, k]).query_pairs(reach, output_type="ndarray")
        if not len(p):
            continue
        i, j = ok[p[:, 0]], ok[p[:, 1]]
        i, j = np.minimum(i, j), np.maximum(i, j)
        dr, dv = r[j, k] - r[i, k], v[j, k] - v[i, k]
        # Straight-line relative motion inside the half step either side of the sample
        lo, hi = (0 if k == 0 else -half), (0 if k == r.shape[1] - 1 else half)
        ts = np.clip(-(dr * dv).sum(1) / np.maximum((dv**2).sum(1), 1e-12), lo, hi)
        dmin = np.linalg.norm(dr + dv * ts[:, None], axis=1)
        keep = dmin <= c["clear_km"]
        inside = np.linalg.norm(dr, axis=1) <= c["clear_km"]
        found.append(np.column_stack(
            [i, j, dmin, minutes[k] / 60 + ts / 3600, inside * step / 60])[keep])
    a = np.concatenate(found) if found else np.empty((0, 5))
    if not len(a):
        return []
    a = a[np.lexsort((a[:, 2], a[:, 1], a[:, 0]))]
    first = np.concatenate([[True], (np.diff(a[:, 0]) != 0) | (np.diff(a[:, 1]) != 0)])
    starts = np.flatnonzero(first)
    dwell = np.add.reduceat(a[:, 4], starts)
    return [{"i": int(a[s, 0]), "j": int(a[s, 1]), "min_km": float(a[s, 2]),
             "t_min": float(a[s, 3]), "dwell_h": float(d)} for s, d in zip(starts, dwell)]


def fleet(a, b):
    """Same owner and same leading name word, e.g. two ASTRA satellites sharing a slot."""
    wa, wb = a["name"].split(), b["name"].split()
    if a.get("owner") and a["owner"] == b.get("owner") and wa and wb:
        x, y = (w[0].split("-")[0].rstrip("0123456789") for w in (wa, wb))
        return len(x) >= 3 and x == y
    return False


def update(state, pairs, sats, now, cfg, expected, reviewed):
    """Advance the encounter memory one run and assign levels.

    `sats` is a list parallel to the screened rows with norad, name, owner, type, epoch, drift,
    cls and last_man (datetime or None). Returns (published pair records, alert log rows).
    """
    c = cfg["screen"]
    iso = now.isoformat(timespec="seconds")
    state.setdefault("started", iso)
    learning = now < datetime.fromisoformat(state["started"]) + timedelta(days=c["learning_days"])
    mem = state.setdefault("pairs", {})
    out, log = [], []

    for p in pairs:
        a, b = sorted((sats[p["i"]], sats[p["j"]]), key=lambda s: s["norad"])
        key = f"{a['norad']}-{b['norad']}"
        m = mem.get(key)
        gap = m and now - datetime.fromisoformat(m["last"]) > timedelta(days=c["encounter_gap_days"])
        if m is None or gap:
            if p["min_km"] > c["raise_km"]:
                continue  # hysteresis: between raise_km and clear_km only keeps an encounter going
            known = bool(m) and (m["known"] or m["days"] >= c["baseline_min_days"])
            m = mem[key] = {"start": iso, "known": known or learning, "updates": 0,
                            "epochs": "", "near": None, "level": 0, "days": 0}
        m["last"] = iso
        m["days"] = (now - datetime.fromisoformat(m["start"])).total_seconds() / 86400
        if m["days"] >= c["baseline_days"]:
            m["known"] = True
        epochs = f"{a['epoch']}/{b['epoch']}"
        if epochs != m["epochs"]:
            m["epochs"], m["updates"] = epochs, m["updates"] + 1
        if p["min_km"] <= c["sustained_km"]:
            m["near"] = m["near"] or iso
        elif p["min_km"] > c["sustained_clear_km"]:
            m["near"] = None

        level, reason = _level(m, a, b, now, c)
        why = expected.get((a["norad"], b["norad"])) or ("Same operator fleet" if fleet(a, b) else "")
        if why:
            level = min(level, 0)
        ok = ((a["norad"], b["norad"]), m["start"][:10]) in reviewed
        shown = level if ok else min(level, c["publish_max_level"])
        if level != m["level"]:
            log.append({"issued_utc": iso, "thresholds": cfg["version"], "norad_a": a["norad"],
                        "norad_b": b["norad"], "encounter_start": m["start"],
                        "previous_level": min(m["level"], c["publish_max_level"]) if not ok
                        else m["level"], "level": shown, "withheld": int(shown < level)})
            m["level"] = level
        resolved = p["min_km"] >= c["resolution_km"]
        out.append({
            "a": a["norad"], "b": b["norad"], "level": shown, "known": m["known"],
            "min_km": round(p["min_km"]) if resolved else None,
            "t_min": (now + timedelta(hours=p["t_min"])).isoformat(timespec="minutes")
            if resolved else None,
            "since": m["start"], "dwell_h": round(p["dwell_h"]), "expected": why,
            "ambiguous": not resolved,
            "reason": reason if shown == level else "New neighbour; under review",
        })

    seen = {f"{x['a']}-{x['b']}" for x in out}
    for key, m in list(mem.items()):
        age = now - datetime.fromisoformat(m["last"])
        if key not in seen and m["level"] and age > timedelta(days=c["encounter_gap_days"]):
            a, b = key.split("-")
            log.append({"issued_utc": iso, "thresholds": cfg["version"], "norad_a": a,
                        "norad_b": b, "encounter_start": m["start"],
                        "previous_level": min(m["level"], c["publish_max_level"]), "level": 0,
                        "withheld": 0})
            m["level"] = 0
        if age > timedelta(days=c["baseline_days"]):
            del mem[key]
    state["learning_until"] = (datetime.fromisoformat(state["started"])
                               + timedelta(days=c["learning_days"])).isoformat()
    out.sort(key=lambda x: (-x["level"], x["known"], x["min_km"] or 0))
    return out, log


def _level(m, a, b, now, c):
    if m["known"]:
        return 0, "Known neighbours (baseline)"
    if any(s["type"] not in ("PAY", "PAYLOAD", "UNK", "UNKNOWN") for s in (a, b)):
        return 0, "Involves debris or a rocket body"
    if any(CONTROL[s["cls"]] == "uncontrolled" for s in (a, b)):
        return 0, "Uncontrolled object drifting past"
    if abs(a["drift"] - b["drift"]) >= c["passing_drift_deg_day"]:
        return 0, "Passing: the two drift rates differ, neither has stopped"
    if m["updates"] < c["min_updates"]:
        return 0, "Seen in one orbit update only; waiting for confirmation"
    start = datetime.fromisoformat(m["start"])
    movers = [s["name"] for s in (a, b) if s["last_man"]
              and s["last_man"] >= start - timedelta(days=c["approach_manoeuvre_days"])]
    if not movers and "relocating" not in (a["cls"], b["cls"]):
        return 1, "New neighbour: this pair was not close before"
    who = " and ".join(movers) or "One object"
    if m["near"] and now - datetime.fromisoformat(m["near"]) >= timedelta(days=c["sustained_days"]):
        return 3, f"Sustained unexplained proximity; {who} manoeuvred before or during it"
    return 2, f"Unexplained approach; {who} manoeuvred before or during it"
