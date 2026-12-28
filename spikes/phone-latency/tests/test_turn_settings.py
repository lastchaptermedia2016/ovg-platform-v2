import pytest

from turn_settings import DEFAULT_MAX_DELAY, DEFAULT_MIN_DELAY, endpointing_from_env


def test_defaults() -> None:
    assert endpointing_from_env({}) == {"mode": "fixed", "min_delay": DEFAULT_MIN_DELAY, "max_delay": DEFAULT_MAX_DELAY}
    assert DEFAULT_MAX_DELAY < 2.5


def test_env_overrides() -> None:
    assert endpointing_from_env({"TURN_MIN_DELAY": "0.4", "TURN_MAX_DELAY": "2.0"}) == {
        "mode": "fixed",
        "min_delay": 0.4,
        "max_delay": 2.0,
    }


@pytest.mark.parametrize(
    "env",
    [
        {"TURN_MAX_DELAY": "abc"},
        {"TURN_MAX_DELAY": "0"},
        {"TURN_MIN_DELAY": "-1"},
        {"TURN_MIN_DELAY": "1.5", "TURN_MAX_DELAY": "1.0"},
        {"TURN_MAX_DELAY": "9"},
    ],
)
def test_rejects_bad_values(env: dict[str, str]) -> None:
    with pytest.raises(SystemExit):
        endpointing_from_env(env)
