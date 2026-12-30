import numpy as np
import pytest
from conftest import NOW
from sgp4 import omm
from sgp4.api import Satrec

from gato import orbits
from gato.demo import gp_row


def test_same_orbit_as_reference_omm_reader():
    row = gp_row(12345, "X", NOW, 30, 0.1, 5, ecc=0.01)
    ref = Satrec()
    omm.initialize(ref, row)
    ours = orbits.satrec(row)
    for days in (0.0, 1.3, 7.0):
        jd = orbits.jd_of(NOW) + days
        a, b = ref.sgp4(jd, 0.0), ours.sgp4(jd, 0.0)
        assert a[0] == b[0] == 0
        assert np.allclose(a[1], b[1], atol=0.05)


def test_sidereal_time_at_j2000():
    assert orbits.gmst_deg(2451545.0) == pytest.approx(280.46061837)


@pytest.mark.parametrize("norad", [900001, 123456789])
@pytest.mark.parametrize("lon,drift,inc", [(-120, 0.0, 0.05), (179.9, 1.5, 7), (30, -3.2, 14)])
def test_summary_recovers_longitude_and_drift(norad, lon, drift, inc):
    s = orbits.summarise(gp_row(norad, "X", NOW, lon, drift, inc))
    assert abs(orbits.wrap180(s.lon - lon)) < 0.05
    assert s.drift == pytest.approx(drift, abs=0.01)


def test_natural_acceleration_agrees_with_sgp4():
    """The control test relies on this model, so check it against SGP4's own resonance terms."""
    for lon in (30.0, 120.0, -60.0, -150.0):
        row = gp_row(1, "X", NOW, lon, 0.0, 0.1)
        days = np.arange(0, 40, orbits.SIDEREAL_DAY)
        r, _ = orbits.propagate([row], orbits.jd_of(NOW), days * 1440)
        e = orbits.to_ecef(r, orbits.jd_of(NOW) + days)[0]
        track = np.degrees(np.unwrap(np.arctan2(e[:, 1], e[:, 0])))
        accel = 2 * np.polyfit(days, track, 2)[0]
        assert accel == pytest.approx(float(orbits.natural_accel(track.mean())), abs=0.0004)


def test_table_of_conversions_in_plan():
    assert abs(orbits.SMA_PER_DRIFT) == pytest.approx(78, abs=0.5)
