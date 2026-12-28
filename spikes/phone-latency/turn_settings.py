"""When the agent decides the caller has finished speaking.

LiveKit waits `min_delay` after speech stops when its turn detector thinks the
caller is done, and `max_delay` when it thinks they are mid-sentence. Short
questions like "Are you sure" often score as unfinished, so the ceiling is
what callers feel as dead air. LiveKit's default ceiling with a streaming STT
is 2.5 s; 1.5 s still covers a normal pause for breath. Tune with
TURN_MIN_DELAY and TURN_MAX_DELAY and watch end_of_turn_delay in the logs.
"""

from __future__ import annotations

from collections.abc import Mapping

from livekit.agents.voice.turn import EndpointingOptions

DEFAULT_MIN_DELAY = 0.3
DEFAULT_MAX_DELAY = 1.5
_CEILING = 5.0


def _seconds(env: Mapping[str, str], name: str, default: float) -> float:
    raw = env.get(name, "").strip()
    if raw == "":
        return default
    try:
        value = float(raw)
    except ValueError:
        raise SystemExit(f"{name} must be a number of seconds") from None
    if not 0 < value <= _CEILING:
        raise SystemExit(f"{name} must be more than 0 and at most {_CEILING:g} seconds")
    return value


def endpointing_from_env(env: Mapping[str, str]) -> EndpointingOptions:
    min_delay = _seconds(env, "TURN_MIN_DELAY", DEFAULT_MIN_DELAY)
    max_delay = _seconds(env, "TURN_MAX_DELAY", DEFAULT_MAX_DELAY)
    if min_delay > max_delay:
        raise SystemExit("TURN_MIN_DELAY can't be more than TURN_MAX_DELAY")
    return {"mode": "fixed", "min_delay": min_delay, "max_delay": max_delay}
