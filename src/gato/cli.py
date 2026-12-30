"""Command line: gato update | backfill | demo."""

import argparse
import shutil
import sys
from collections import Counter
from datetime import datetime, timezone

from . import config
from .backfill import import_file
from .fetch import FetchError
from .store import Store


def main(argv=None):
    ap = argparse.ArgumentParser(prog="gato", description="GEO Asset Tracker and Observer")
    sub = ap.add_subparsers(dest="cmd", required=True)
    up = sub.add_parser("update", help="fetch current catalogues and rebuild the site")
    up.add_argument("--data", default="data", help="state directory (the `data` branch)")
    up.add_argument("--raw", help="private directory for raw downloads; omit to discard them")
    up.add_argument("--site", default="site")
    bf = sub.add_parser("backfill", help="import Space-Track gp_history CSV files")
    bf.add_argument("files", nargs="+")
    bf.add_argument("--data", default="data")
    dm = sub.add_parser("demo", help="build the site from simulated satellites, no network")
    dm.add_argument("--data", default="demo-data", help="scratch directory; erased first")
    dm.add_argument("--site", default="site")
    a = ap.parse_args(argv)
    cfg = config.load()
    try:
        if a.cmd == "backfill":
            for f in a.files:
                n, bad = import_file(Store(a.data), f, cfg)
                print(f"{f}: {n} records imported, {bad} skipped")
            return 0
        if a.cmd == "demo":
            from .demo import build
            if a.data == "data":
                raise FetchError("refusing to erase the real state directory for a demo")
            shutil.rmtree(a.data, ignore_errors=True)
            sats, pairs, _ = build(Store(a.data), a.site, cfg)
        else:
            from .pipeline import run_live
            sats, pairs = run_live(Store(a.data, a.raw), a.site, cfg, datetime.now(timezone.utc))
    except FetchError as e:
        print(f"::error::{e}" if a.cmd == "update" else f"error: {e}", file=sys.stderr)
        return 1
    print(f"{len(sats)} objects")
    print("behaviour:", dict(Counter(s["cls"] for s in sats)))
    print("verdicts: ", dict(Counter(s["verdict"] for s in sats)))
    print("pairs:    ", len(pairs), "within range;",
          sum(p["level"] > 0 for p in pairs), "at level 1 or above")
    return 0


if __name__ == "__main__":
    sys.exit(main())
