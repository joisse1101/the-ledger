import pytest

from app.core.handover_settings import DEFAULT_HANDOVER_MINUTES, validate_handover_minutes


def test_default_is_twenty():
    assert DEFAULT_HANDOVER_MINUTES == 20


@pytest.mark.parametrize("good", [5, 20, 240])
def test_good_values(good):
    assert validate_handover_minutes(good) == good


@pytest.mark.parametrize("bad", [0, 4, 241, 1.5, True, "20", None])
def test_bad_values(bad):
    with pytest.raises(ValueError):
        validate_handover_minutes(bad)
