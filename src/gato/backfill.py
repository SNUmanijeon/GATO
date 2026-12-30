"""Import past orbits from Space-Track `gp_history` CSV files downloaded by the user.

Only derived values reach the store. The CSV has the same OMM columns as the live feed.
"""

import csv
from pathlib import Path

from .fetch import GP_FIELDS, FetchError
from .orbits import summarise


def import_file(store, path, cfg):
    path, seen, out, skipped = Path(path), set(), [], 0
    with open(path, encoding="utf-8", newline="") as f:
        reader = csv.DictReader(f)
        missing = [k for k in GP_FIELDS if k not in (reader.fieldnames or [])]
        if missing:
            raise FetchError(f"{path}: missing columns {missing}")
        for r in reader:
            lo, hi = cfg["belt"]["mean_motion"]
            try:
                key = (int(r["NORAD_CAT_ID"]), r["EPOCH"][:19])
                if key in seen or not lo <= float(r["MEAN_MOTION"]) <= hi:
                    continue
                s = summarise(r)
            except (TypeError, ValueError):
                s = None
            if s is None:
                skipped += 1
                continue
            seen.add(key)
            out.append((key[0], s))
    target = store.root / "history" / "backfill" / f"{path.stem}.csv"
    if target.exists():
        raise FetchError(f"{target} already exists: this file was imported before")
    store.append_history(None, out, name=f"backfill/{path.stem}.csv")
    return len(out), skipped
