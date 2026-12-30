"""Download and validate the public catalogues.

One attempt per file, no retries: CelesTrak blocks clients that keep asking after an error.
"""

import csv
import io
import urllib.error
import urllib.request
from datetime import datetime, timedelta

GP_URL = "https://celestrak.org/NORAD/elements/gp.php?SPECIAL=GPZ-PLUS&FORMAT=csv"
SATCAT_URL = "https://celestrak.org/pub/satcat.csv"
GCAT_URL = "https://planet4589.org/space/gcat/tsv/derived/currentcat.tsv"
USER_AGENT = "GATO-GEO-monitor/0.1 (research; scheduled every 6 h)"

GP_FIELDS = (
    "OBJECT_NAME OBJECT_ID EPOCH MEAN_MOTION ECCENTRICITY INCLINATION RA_OF_ASC_NODE "
    "ARG_OF_PERICENTER MEAN_ANOMALY NORAD_CAT_ID BSTAR"
).split()
SATCAT_FIELDS = "OBJECT_NAME NORAD_CAT_ID OBJECT_TYPE OPS_STATUS_CODE OWNER LAUNCH_DATE".split()


class FetchError(RuntimeError):
    """The source did not give a usable catalogue. Keep the last good data and stop."""


def download(url, timeout=90):
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            if r.status != 200:
                raise FetchError(f"HTTP {r.status} from {url}")
            return r.read().decode("utf-8", "replace")
    except urllib.error.HTTPError as e:
        body = e.read(300).decode("utf-8", "replace").strip()
        raise FetchError(f"HTTP {e.code} from {url}: {body}") from e
    except (urllib.error.URLError, OSError) as e:
        raise FetchError(f"{url}: {e}") from e


def check_interval(log, source, now, min_hours):
    last = log.get(source)
    if last and now - datetime.fromisoformat(last) < timedelta(hours=min_hours):
        raise FetchError(f"{source} was last fetched at {last}; minimum interval is {min_hours} h")


def _read(text, fields, what, delimiter=","):
    reader = csv.DictReader(io.StringIO(text), delimiter=delimiter)
    missing = [f for f in fields if f not in (reader.fieldnames or [])]
    if missing:
        raise FetchError(f"{what}: missing columns {missing}; starts with {text[:120]!r}")
    return list(reader)


def parse_gp(text, cfg, previous_count=None):
    """Validated GP rows inside the belt filter, newest epoch per object."""
    rows = _read(text, GP_FIELDS, "GP")
    f, belt = cfg["fetch"], cfg["belt"]
    good, bad = {}, 0
    for r in rows:
        try:
            n, e, i = (float(r[k]) for k in ("MEAN_MOTION", "ECCENTRICITY", "INCLINATION"))
            for k in ("RA_OF_ASC_NODE", "ARG_OF_PERICENTER", "MEAN_ANOMALY"):
                float(r[k])
            norad = int(r["NORAD_CAT_ID"])
            epoch = datetime.fromisoformat(r["EPOCH"])
        except (TypeError, ValueError):
            bad += 1
            continue
        lo, hi = belt["mean_motion"]
        if not (lo <= n <= hi and 0 <= e < belt["max_eccentricity"]
                and i < belt["max_inclination_deg"]):
            continue
        if norad not in good or epoch > datetime.fromisoformat(good[norad]["EPOCH"]):
            good[norad] = r
    if bad > 0.02 * max(len(rows), 1):
        raise FetchError(f"GP: {bad} of {len(rows)} rows are malformed")
    if len(good) < f["min_rows"]:
        raise FetchError(f"GP: only {len(good)} usable objects, expected {f['min_rows']}+")
    if previous_count and len(good) < (1 - f["max_drop_fraction"]) * previous_count:
        raise FetchError(f"GP: {len(good)} objects, down from {previous_count}; looks partial")
    return [good[k] for k in sorted(good)]


def parse_satcat(text, wanted):
    """SATCAT rows for the wanted catalogue numbers plus anything with a near-GEO period."""
    rows = _read(text, SATCAT_FIELDS, "SATCAT")
    if len(rows) < 1000:
        raise FetchError(f"SATCAT: only {len(rows)} rows")
    out = {}
    for r in rows:
        try:
            norad = int(r["NORAD_CAT_ID"])
        except (TypeError, ValueError):
            continue
        try:
            geo = 1300 <= float(r.get("PERIOD") or 0) <= 1600 and not r.get("DECAY_DATE")
        except ValueError:
            geo = False
        if geo or norad in wanted:
            out[norad] = {
                "name": r["OBJECT_NAME"].strip(),
                "type": r["OBJECT_TYPE"].strip(),
                "status": r["OPS_STATUS_CODE"].strip(),
                "owner": r["OWNER"].strip(),
                "launch": r["LAUNCH_DATE"].strip(),
            }
    return out


def parse_gcat(text):
    """{norad: GCAT activity code}. Column names are looked up, not assumed by position."""
    lines = [ln for ln in text.splitlines() if ln.strip()]
    if not lines:
        raise FetchError("GCAT: empty file")
    lines[0] = lines[0].lstrip("#")
    body = [lines[0]] + [ln for ln in lines[1:] if not ln.startswith("#")]
    rows = _read("\n".join(body), ("Satcat", "Active"), "GCAT", "\t")
    out = {}
    for r in rows:
        try:
            out[int(r["Satcat"])] = (r["Active"] or "").strip()
        except (TypeError, ValueError):
            continue
    if len(out) < 1000:
        raise FetchError(f"GCAT: only {len(out)} rows")
    return out
