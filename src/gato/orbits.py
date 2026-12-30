"""SGP4 propagation and the few derived quantities GATO keeps."""

from datetime import datetime, timezone
from types import SimpleNamespace

import numpy as np
from sgp4.api import WGS72, Satrec, SatrecArray

GEO_RADIUS_KM = 42164.17
EARTH_RATE = 360.98564736629  # deg/day
SIDEREAL_DAY = 360.0 / EARTH_RATE
SMA_PER_DRIFT = -2.0 / 3.0 * GEO_RADIUS_KM / EARTH_RATE  # km of semi-major axis per deg/day
STABLE_LON = 75.1  # deg east; the other stable point is 180 deg away
TRIAXIAL_ACCEL = 0.00168  # deg/day^2, peak natural longitude acceleration
JD_1950 = 2433281.5
JD_UNIX = 2440587.5


def parse_time(text):
    t = datetime.fromisoformat(text)
    return t if t.tzinfo else t.replace(tzinfo=timezone.utc)


def jd_of(t):
    return JD_UNIX + t.timestamp() / 86400.0


def wrap180(x):
    return (np.asarray(x) + 180.0) % 360.0 - 180.0


def gmst_deg(jd):
    """Greenwich mean sidereal time (IAU 1982), taking UT1 = UTC."""
    d = np.asarray(jd, dtype=float) - 2451545.0
    t = d / 36525.0
    return (280.46061837 + EARTH_RATE * d + 0.000387933 * t**2 - t**3 / 38710000.0) % 360.0


def satrec(row):
    """Satrec from an OMM row. The catalogue number is kept outside the record on purpose:
    SGP4 libraries limit it to 339999 and it plays no part in the orbit."""
    rad = np.pi / 180.0
    sat = Satrec()
    sat.sgp4init(
        WGS72, "i", 0, jd_of(parse_time(row["EPOCH"])) - JD_1950,
        float(row["BSTAR"] or 0),
        float(row.get("MEAN_MOTION_DOT") or 0) * 2 * np.pi / 1440.0**2,
        float(row.get("MEAN_MOTION_DDOT") or 0) * 2 * np.pi / 1440.0**3,
        float(row["ECCENTRICITY"]), float(row["ARG_OF_PERICENTER"]) * rad,
        float(row["INCLINATION"]) * rad, float(row["MEAN_ANOMALY"]) * rad,
        float(row["MEAN_MOTION"]) * 2 * np.pi / 1440.0, float(row["RA_OF_ASC_NODE"]) * rad,
    )
    return sat


def summarise(row):
    """Mean longitude and drift at epoch, averaged over the daily figure-eight.

    SGP4 is sampled one sidereal day either side of epoch, so luni-solar and J2 rates are
    included. Returns None if the element set does not propagate.
    """
    sat, epoch = satrec(row), parse_time(row["EPOCH"])
    n = 24
    tau = (np.arange(2 * n) / n - 1.0) * SIDEREAL_DAY
    jd0 = jd_of(epoch)
    whole = np.floor(jd0)
    err, r, _ = sat.sgp4_array(np.full(2 * n, whole), jd0 - whole + tau)
    if err.any():
        return None
    lon = np.degrees(np.arctan2(r[:, 1], r[:, 0])) - gmst_deg(jd0 + tau)
    lon = np.degrees(np.unwrap(np.radians(lon)))
    drift = (lon[n:].mean() - lon[:n].mean()) / SIDEREAL_DAY
    mean = lon.mean() - drift * tau.mean()
    return SimpleNamespace(
        epoch=epoch, lon=float(wrap180(mean)), drift=float(drift),
        inc=float(row["INCLINATION"]), ecc=float(row["ECCENTRICITY"]),
    )


def natural_accel(lon):
    """Longitude acceleration from the Earth's elliptical equator, deg/day^2."""
    return -TRIAXIAL_ACCEL * np.sin(2 * np.radians(np.asarray(lon) - STABLE_LON))


def is_trapped(lon, drift):
    """Would an uncontrolled object librate about a stable point rather than circulate?"""
    half = TRIAXIAL_ACCEL * np.degrees(1.0) / 2.0
    return drift**2 / 2.0 - half * np.cos(2 * np.radians(lon - STABLE_LON)) < half


def propagate(rows, jd0, minutes):
    """TEME position (km) and velocity (km/s), shape (objects, times, 3). NaN where SGP4 fails."""
    arr = SatrecArray([satrec(r) for r in rows])
    day = np.floor(jd0)
    fr = jd0 - day + np.asarray(minutes, dtype=float) / 1440.0
    err, r, v = arr.sgp4(np.full(len(fr), day), fr)
    r[err != 0] = np.nan
    v[err != 0] = np.nan
    return r, v


def to_ecef(r, jd):
    """Rotate TEME positions by sidereal time. Polar motion (metres) is ignored."""
    a = np.radians(gmst_deg(jd))
    c, s = np.cos(a), np.sin(a)
    x, y, z = r[..., 0], r[..., 1], r[..., 2]
    return np.stack([c * x + s * y, -s * x + c * y, z], axis=-1)
