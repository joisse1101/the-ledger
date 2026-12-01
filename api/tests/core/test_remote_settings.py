"""The Remote mode duration's validator: a whole number of hours from 1 to 24."""

import pytest

from app.core.remote_settings import DEFAULT_REMOTE_HOURS, validate_remote_hours


def test_the_remote_hours_default_to_eight():
    assert DEFAULT_REMOTE_HOURS == 8


@pytest.mark.parametrize("value", [1, 8, 24])
def test_a_whole_number_in_range_is_accepted(value):
    assert validate_remote_hours(value) == value


@pytest.mark.parametrize("value", [0, 25, -1])
def test_a_number_out_of_range_is_refused_with_the_range(value):
    with pytest.raises(ValueError, match="from 1 to 24"):
        validate_remote_hours(value)


@pytest.mark.parametrize("value", [1.5, True, "3", None, [3]])
def test_a_value_that_is_not_a_whole_number_is_refused(value):
    with pytest.raises(ValueError, match="whole number"):
        validate_remote_hours(value)
