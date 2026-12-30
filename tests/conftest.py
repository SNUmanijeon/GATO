import copy
from datetime import datetime, timezone

import pytest

from gato import config
from gato.demo import build
from gato.store import Store

NOW = datetime(2026, 12, 30, 12, 0, tzinfo=timezone.utc)


@pytest.fixture
def cfg():
    return copy.deepcopy(config.load())


@pytest.fixture(scope="session")
def demo(tmp_path_factory):
    """The simulated belt run through the real pipeline once, with every level published."""
    c = config.load()
    c["screen"]["publish_max_level"] = 3
    root = tmp_path_factory.mktemp("demo")
    store = Store(root / "data")
    sats, pairs, truth = build(store, root / "site", c, now=NOW)
    return {"sats": sats, "pairs": pairs, "truth": truth, "root": root, "store": store}
