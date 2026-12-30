"""Persistent state: a directory of small text files kept on the `data` branch.

    fetch_log.json                 last successful download of each source
    catalog.json                   SATCAT/GCAT facts for GEO objects, newest known
    status/2026/2026-12-31.csv     declared status that day; written once, never overwritten
    history/2026/12/2026-12-31.csv derived orbit values received that day (append only)
    history/backfill/*.csv         derived values imported from Space-Track history
    pairs.json                     encounter memory for the proximity screen
    alerts/log.csv                 every level change with its issue time (append only)

Raw element sets are never written here. They go to `raw_dir`, which belongs in a private place.
"""

import csv
import gzip
import json
from datetime import date, datetime, timedelta
from pathlib import Path

import numpy as np

HISTORY_FIELDS = ["norad", "epoch", "lon", "drift", "inc", "ecc"]
STATUS_FIELDS = ["norad", "satcat_status", "gcat_active", "type", "owner"]
ALERT_FIELDS = ["issued_utc", "thresholds", "norad_a", "norad_b", "encounter_start",
                "previous_level", "level", "withheld"]


class Store:
    def __init__(self, root, raw_dir=None):
        self.root = Path(root)
        self.root.mkdir(parents=True, exist_ok=True)
        self.raw_dir = Path(raw_dir) if raw_dir else None

    def read_json(self, name, default):
        p = self.root / name
        return json.loads(p.read_text(encoding="utf-8")) if p.exists() else default

    def write_json(self, name, value):
        p = self.root / name
        tmp = p.with_suffix(".tmp")
        tmp.write_text(json.dumps(value, indent=0, sort_keys=True), encoding="utf-8")
        tmp.replace(p)

    def save_raw(self, source, now, text, ext):
        if self.raw_dir:
            p = self.raw_dir / source / f"{now:%Y}" / f"{now:%m}"
            p.mkdir(parents=True, exist_ok=True)
            with gzip.open(p / f"{source}_{now:%Y%m%dT%H%M%SZ}.{ext}.gz", "wt",
                           encoding="utf-8") as f:
                f.write(text)

    def _append(self, path, fields, rows):
        path.parent.mkdir(parents=True, exist_ok=True)
        new = not path.exists()
        with open(path, "a", encoding="utf-8", newline="") as f:
            w = csv.DictWriter(f, fields, lineterminator="\n")
            if new:
                w.writeheader()
            w.writerows(rows)

    # --- status snapshots -------------------------------------------------------------------
    def status_path(self, day):
        return self.root / "status" / f"{day:%Y}" / f"{day:%Y-%m-%d}.csv"

    def write_status(self, day, catalog):
        p = self.status_path(day)
        p.parent.mkdir(parents=True, exist_ok=True)
        with open(p, "x", encoding="utf-8", newline="") as f:  # "x": refuses to overwrite
            w = csv.writer(f, lineterminator="\n")
            w.writerow(STATUS_FIELDS)
            for norad in sorted(catalog, key=int):
                c = catalog[norad]
                w.writerow([norad, c["status"], c.get("gcat", ""), c["type"], c["owner"]])

    # --- derived orbit history --------------------------------------------------------------
    def append_history(self, day, records, name=None):
        rel = name or f"{day:%Y}/{day:%m}/{day:%Y-%m-%d}.csv"
        self._append(self.root / "history" / rel, HISTORY_FIELDS, [
            {"norad": k, "epoch": s.epoch.strftime("%Y-%m-%dT%H:%M:%S"), "lon": f"{s.lon:.4f}",
             "drift": f"{s.drift:.4f}", "inc": f"{s.inc:.4f}", "ecc": f"{s.ecc:.5f}"}
            for k, s in records])

    def load_history(self, now, days):
        """{norad: float array of [unix day, unwrapped lon, drift, inc, ecc]}, one row per epoch."""
        first, tmp = (now - timedelta(days=days)).date(), {}
        t_min, t_max = now.timestamp() / 86400 - days, now.timestamp() / 86400 + 1
        for p in sorted((self.root / "history").rglob("*.csv")):
            if p.parent.name != "backfill" and date.fromisoformat(p.stem) < first:
                continue
            with open(p, encoding="utf-8") as f:
                for r in csv.DictReader(f):
                    t = datetime.fromisoformat(r["epoch"] + "+00:00").timestamp() / 86400
                    if t_min <= t <= t_max:
                        tmp.setdefault(int(r["norad"]), {})[r["epoch"]] = (
                            t, float(r["lon"]), float(r["drift"]), float(r["inc"]),
                            float(r["ecc"]))
        out = {}
        for norad, recs in tmp.items():
            a = np.array([recs[k] for k in sorted(recs)])
            a[:, 1] = np.degrees(np.unwrap(np.radians(a[:, 1])))
            out[norad] = a
        return out

    def log_alerts(self, rows):
        if rows:
            self._append(self.root / "alerts" / "log.csv", ALERT_FIELDS, rows)
