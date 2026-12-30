"""Observed behaviour from orbit history, and comparison with declared status.

Observed behaviour says whether the ORBIT is controlled. It says nothing about the payload.
"""

from datetime import date

import numpy as np

from .orbits import SMA_PER_DRIFT, is_trapped, natural_accel, wrap180

CONTROL = {
    "station_kept": "controlled", "inclined_controlled": "controlled",
    "relocating": "controlled", "librating": "uncontrolled", "drifting": "uncontrolled",
    "graveyard": "uncontrolled", "unknown": "uncertain",
}
# CelesTrak operational status codes
DECLARED = {"+": "active", "P": "active", "B": "active", "S": "active", "X": "active",
            "-": "inactive", "D": "inactive"}


def clean(h, cfg):
    """Drop an element set that disagrees with both neighbours while they agree with each other."""
    c = cfg["history"]
    if len(h) < 3:
        return h
    prev, mid, nxt = h[:-2], h[1:-1], h[2:]
    bad = np.zeros(len(mid), bool)
    for col, tol in ((2, c["outlier_drift_deg_day"]), (3, c["outlier_inclination_deg"])):
        agree = np.abs(prev[:, col] - nxt[:, col]) < tol / 3
        bad |= (agree & (np.abs(mid[:, col] - prev[:, col]) > tol)
                & (np.abs(mid[:, col] - nxt[:, col]) > tol))
    bad &= nxt[:, 0] - prev[:, 0] <= c["outlier_max_gap_days"]
    return h[np.concatenate([[True], ~bad, [True]])]


def manoeuvres(h, cfg):
    """[(unix day, "EW" | "NS", size)]. A step must still be there one element set later."""
    c, found = cfg["manoeuvre"], []
    if len(h) < 3:
        return found
    t = h[:, 0]
    t1, t2 = t[1:-1] - t[:-2], t[2:] - t[:-2]
    near = t2 <= c["max_gap_days"]
    acc = natural_accel(h[:-2, 1])
    for kind, col, thr, rate in (("EW", 2, c["drift_step_deg_day"], acc),
                                 ("NS", 3, c["inclination_step_deg"], 0.0)):
        x = h[:, col]
        d1, d2 = x[1:-1] - x[:-2] - rate * t1, x[2:] - x[:-2] - rate * t2
        hit = near & (np.abs(d2) > thr) & (np.abs(d1) > thr / 3) & (d1 * d2 > 0)
        last = None
        for k in np.flatnonzero(hit):
            ev = (float(t[k + 1]), kind, float(d2[k]))
            if last is not None and ev[0] - last <= c["merge_days"]:
                if abs(ev[2]) > abs(found[-1][2]):
                    found[-1] = (found[-1][0], kind, ev[2])
            else:
                found.append(ev)
            last = ev[0]
    return sorted(found)


def observe(h, cfg, now_day):
    """Classify one object. `h` is a cleaned history array ending at the newest element set."""
    c = cfg["classify"]
    out = {"cls": "unknown", "basis": "none", "manoeuvres": [], "why": "No usable element set"}
    if h is None or not len(h):
        return out
    age = now_day - h[-1, 0]
    lon, drift, inc = float(wrap180(h[-1, 1])), float(h[-1, 2]), float(h[-1, 3])
    out.update(manoeuvres=manoeuvres(h, cfg), age=float(age), span=float(h[-1, 0] - h[0, 0]))
    if age > c["stale_days"]:
        return out | {"why": f"Newest element set is {age:.0f} days old"}
    offset = drift * SMA_PER_DRIFT
    full = out["span"] >= c["min_span_days"] and len(h) >= c["min_records"]
    out["basis"] = "history" if full else "provisional"

    if offset >= c["graveyard_offset_km"]:
        return out | {"cls": "graveyard", "why": f"Mean altitude {offset:.0f} km above GEO"}
    if full:
        cls, why = _from_history(h, out["manoeuvres"], c, lon, drift, inc)
    else:
        cls, why = _from_snapshot(c, lon, drift, inc)
    return out | {"cls": cls, "why": why}


IGSO_NOTE = ("Orbit this inclined is a design choice (as for QZSS and BeiDou) with a wide longitude "
             "range, so slow movement does not show loss of control")


def _from_snapshot(c, lon, drift, inc):
    """What a single element set can support. Anything ambiguous stays unknown."""
    if abs(drift) <= c["provisional_hold_drift_deg_day"]:
        if inc < c["controlled_inclination_deg"]:
            return "station_kept", (f"Drift {drift:+.3f}°/day at inclination {inc:.2f}°; "
                                    "inclination this low needs recent north-south control")
        return "unknown", "Nearly stationary but inclined: needs 30 days of history to tell " \
                          "control from slow libration"
    if inc < 1.0:
        return "unknown", f"Drifting {drift:+.2f}°/day at low inclination: possibly relocating"
    if abs(drift) < c["relocating_drift_deg_day"]:
        return "unknown", "Slow drift: needs history"
    if is_trapped(lon, drift):
        if inc > c["igso_inclination_deg"]:
            return "unknown", IGSO_NOTE
        return "librating", f"Drift {drift:+.2f}°/day is within the libration range"
    return "drifting", f"Drift {drift:+.2f}°/day at inclination {inc:.1f}°"


def _from_history(h, man, c, lon, drift, inc):
    end = h[-1, 0]
    w = h[h[:, 0] >= end - c["hold_window_days"]]
    recent = [m for m in man if m[0] >= end - c["manoeuvre_window_days"]]
    n = f"{len(recent) or 'no'} manoeuvre{'' if len(recent) == 1 else 's'} detected in " \
        f"{c['manoeuvre_window_days']} days"
    half = float(np.ptp(w[:, 1])) / 2 if len(w) >= 3 else np.inf
    span = w[-1, 0] - w[0, 0]
    low_inc = float(np.median(w[:, 3])) < c["controlled_inclination_deg"]
    if half <= c["box_half_width_deg"] and span >= 0.6 * c["hold_window_days"]:
        # Half-range an uncontrolled object would cover, from the best-case turning point.
        free = abs(float(natural_accel(lon))) * (span / 2) ** 2 / 4
        if low_inc:
            return "station_kept", f"Longitude held within ±{half:.2f}°, inclination " \
                                   f"{inc:.2f}°; {n}"
        if recent or free > c["free_drift_factor"] * max(half, 0.02):
            return "inclined_controlled", f"Longitude held within ±{half:.2f}°, " \
                                          f"inclination {inc:.1f}°; {n}"
        # Same test over the whole record: longer spans separate the two cases better.
        full_half, full_span = float(np.ptp(h[:, 1])) / 2, h[-1, 0] - h[0, 0]
        free = abs(float(natural_accel(lon))) * (full_span / 2) ** 2 / 4
        if full_half <= c["box_half_width_deg"] and free > c["free_drift_factor"] * full_half:
            return "inclined_controlled", f"Held within ±{full_half:.2f}° for " \
                                          f"{full_span:.0f} days; {n}"
        return "unknown", "Nearly stationary with no manoeuvre seen: control and slow " \
                          "libration cannot be separated yet"
    if recent:
        if abs(drift) >= c["relocating_drift_deg_day"]:
            return "relocating", f"Drifting {drift:+.2f}°/day; {n}"
        if low_inc:
            return "station_kept", f"Longitude moved ±{half:.2f}° but inclination is held; {n}"
        return "unknown", f"Longitude not held, drift {drift:+.3f}°/day; {n}"
    if low_inc:
        return "unknown", f"Drifting {drift:+.2f}°/day at low inclination; {n}"
    if is_trapped(lon, drift):
        if inc > c["igso_inclination_deg"]:
            return "unknown", IGSO_NOTE
        return "librating", f"Oscillating about a stable point, drift {drift:+.2f}°/day; {n}"
    return "drifting", f"Circulating at {drift:+.2f}°/day; {n}"


def declared(cat):
    return DECLARED.get(cat.get("status", ""), "unknown")


def compare(cat, obs, cfg, today):
    """(verdict, note). Verdicts: consistent | mismatch | possible_mismatch | not_assessed."""
    d, control = declared(cat), CONTROL[obs["cls"]]
    if cat.get("type") not in ("PAY", "PAYLOAD"):
        return "not_assessed", "Not a payload"
    if d == "unknown":
        return "not_assessed", "No declared status in SATCAT"
    if control == "uncertain":
        return "not_assessed", "Observed behaviour is uncertain"
    if (d == "active") == (control == "controlled"):
        return "consistent", "Orbit behaviour matches the declared status"
    try:
        days = (today - date.fromisoformat(cat.get("launch", ""))).days
    except ValueError:
        days = None
    if days is not None and days < cfg["classify"]["new_launch_days"]:
        return "not_assessed", "Recently launched: orbit raising or commissioning"
    note = ("Declared active, but the orbit looks uncontrolled: possible loss of orbital control, "
            "retirement, or a stale catalogue entry" if d == "active" else
            "Declared inactive, but the orbit looks controlled: possible stale catalogue entry")
    if obs["basis"] == "history":
        return "mismatch", note
    return "possible_mismatch", note + ". Based on the latest orbit only; needs history to confirm"
