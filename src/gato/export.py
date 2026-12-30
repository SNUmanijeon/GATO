"""Write the files the web page reads. Derived values only, never element sets."""

import json
from datetime import datetime, timedelta, timezone

import numpy as np

from .classify import CONTROL, declared
from .orbits import SMA_PER_DRIFT, jd_of, propagate, to_ecef


def _dump(path, value):
    path.write_text(json.dumps(value, separators=(",", ":"), allow_nan=False), encoding="utf-8")


def write_site(out, rows, sats, pairs, histories, meta, now, cfg):
    data = out / "data"
    (data / "history").mkdir(parents=True, exist_ok=True)
    t0 = now.replace(minute=0, second=0, microsecond=0)
    hours = cfg["export"]["hours"]
    minutes = np.arange(-1, hours + 3) * 60  # one spare sample each side for cubic interpolation
    r, _ = propagate(rows, jd_of(t0), minutes)
    ecef = to_ecef(r, jd_of(t0) + minutes / 1440.0)
    ecef.astype("<f4").tofile(data / "positions.bin")

    listed = []
    for s in sats:
        c, o = s["cat"], s["obs"]
        listed.append({
            "id": s["norad"], "name": s["name"], "owner": s["owner"], "type": s["type"],
            "launch": c.get("launch", ""), "satcat": c.get("status", ""),
            "gcat": c.get("gcat", ""), "declared": declared(c), "cls": o["cls"],
            "control": CONTROL[o["cls"]], "basis": o["basis"], "why": o["why"],
            "verdict": s["verdict"], "note": s["note"], "lon": round(s["lon"], 3),
            "drift": round(s["drift"], 4), "inc": round(s["inc"], 3), "ecc": round(s["ecc"], 5),
            "alt": round(s["drift"] * SMA_PER_DRIFT), "epoch": s["epoch"],
        })
        h = histories.get(s["norad"])
        if h is not None and len(h):
            base = float(np.floor(h[0, 0]))
            days = np.floor(h[:, 0])
            h = h[np.concatenate([days[1:] != days[:-1], [True]])]  # last per day
            _dump(data / "history" / f"{s['norad']}.json", {
                "t0": datetime.fromtimestamp(base * 86400, timezone.utc).date().isoformat(),
                "t": np.round(h[:, 0] - base, 2).tolist(), "lon": np.round(h[:, 1], 3).tolist(),
                "drift": np.round(h[:, 2], 4).tolist(), "inc": np.round(h[:, 3], 3).tolist(),
                "man": [[round(t - base, 2), k, round(x, 3)] for t, k, x in o["manoeuvres"]],
            })
    _dump(data / "sats.json", listed)
    _dump(data / "alerts.json", pairs)
    _dump(data / "meta.json", meta | {
        "generated": now.isoformat(timespec="seconds"), "thresholds": cfg["version"],
        "t0": (t0 - timedelta(hours=1)).isoformat(), "step_s": 3600, "samples": len(minutes),
        "window_end": (t0 + timedelta(hours=hours)).isoformat(), "count": len(listed),
        "stale_hours": cfg["export"]["stale_page_hours"],
        "resolution_km": cfg["screen"]["resolution_km"],
        "publish_max_level": cfg["screen"]["publish_max_level"],
    })
