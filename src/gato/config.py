"""Load thresholds and the hand-maintained lists in config/."""

import csv
from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parents[2]


def load(path=None):
    with open(path or ROOT / "config" / "thresholds.yaml", encoding="utf-8") as f:
        return yaml.safe_load(f)


def pair_key(a, b):
    a, b = int(a), int(b)
    return (a, b) if a < b else (b, a)


def expected_pairs(path=None):
    """{(a, b): reason} for co-locations a person has already explained."""
    with open(path or ROOT / "config" / "expected_pairs.csv", encoding="utf-8") as f:
        return {pair_key(r["norad_a"], r["norad_b"]): r["reason"] for r in csv.DictReader(f)}


def reviewed_alerts(path=None):
    """{((a, b), encounter start date)} cleared by a person for publication above the cap."""
    with open(path or ROOT / "config" / "reviewed_alerts.csv", encoding="utf-8") as f:
        return {
            (pair_key(r["norad_a"], r["norad_b"]), r["encounter_start"][:10])
            for r in csv.DictReader(f)
        }
