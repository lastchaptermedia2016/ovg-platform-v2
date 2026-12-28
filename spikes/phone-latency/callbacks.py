"""Callback requests: take the caller's name and number, check it, keep it.

The agent may only promise a callback once the request is saved, and it can
only save a number it has read back to the caller first. The phone number is
personal data: it goes to the store, never into a log line (mask_number).

The spike keeps requests in a local file. Phase 3 replaces JsonlCallbackStore
with the platform's own store, behind the same CallbackStore shape.
"""

from __future__ import annotations

import json
import re
import time
from collections.abc import Callable, Iterable, Mapping
from dataclasses import dataclass
from pathlib import Path
from typing import Protocol

SA_CODE = "27"
_DIGITS = ("zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine")
_SEPARATORS = re.compile(r"[\s\-.()/]")
MAX_NAME_LEN = 80
MAX_ABOUT_LEN = 200


def normalize_number(raw: str) -> str | None:
    """A dialable number in E.164 form (+27821234567), or None.

    Local SA numbers (0821234567) get the +27 code; +, 00 and a bare 27 prefix
    are understood. Anything that isn't a full number is refused, so a
    misheard digit is caught before it is saved.
    """
    text = _SEPARATORS.sub("", raw.strip())
    if text.startswith("+"):
        digits = text[1:]
    elif text.startswith("00"):
        digits = text[2:]
    elif text.startswith("0"):
        digits = SA_CODE + text[1:]
    elif text.startswith(SA_CODE):
        digits = text
    else:
        return None
    if not digits.isdigit() or digits.startswith("0"):
        return None
    if digits.startswith(SA_CODE):
        national = digits[len(SA_CODE) :]
        return f"+{digits}" if len(national) == 9 and not national.startswith("0") else None
    return f"+{digits}" if 8 <= len(digits) <= 15 else None


def _say(digits: str, groups: Iterable[int]) -> str:
    parts, i = [], 0
    for size in groups:
        if i >= len(digits):
            break
        parts.append(" ".join(_DIGITS[int(d)] for d in digits[i : i + size]))
        i += size
    if i < len(digits):
        parts.append(" ".join(_DIGITS[int(d)] for d in digits[i:]))
    return ", ".join(parts)


def spoken_number(e164: str) -> str:
    """How the agent reads a number back: one digit at a time, in groups."""
    digits = e164.lstrip("+")
    if digits.startswith(SA_CODE):
        # The way South Africans say their own number: 082 123 4567.
        return _say("0" + digits[len(SA_CODE) :], (3, 3, 4))
    return "plus " + _say(digits, (3,) * 5)


def mask_number(e164: str) -> str:
    """For logs: the country code and the last three digits only."""
    digits = e164.lstrip("+")
    code = SA_CODE if digits.startswith(SA_CODE) else digits[:2]
    rest = digits[len(code) :]
    return f"+{code}{'*' * (len(rest) - 3)}{rest[-3:]}"


def sip_caller_number(participants: Iterable[tuple[bool, Mapping[str, str]]]) -> str | None:
    """The caller ID of the phone participant, given (is_sip, attributes) pairs."""
    for is_sip, attributes in participants:
        if is_sip:
            number = normalize_number(attributes.get("sip.phoneNumber", ""))
            if number:
                return number
    return None


@dataclass(frozen=True)
class CallbackRequest:
    call_id: str
    name: str
    number: str
    about: str
    requested_at: float


class CallbackStore(Protocol):
    def save(self, request: CallbackRequest) -> None: ...


class JsonlCallbackStore:
    """One JSON line per saved request. The newest line for a call wins."""

    def __init__(self, path: Path) -> None:
        self._path = path

    def save(self, request: CallbackRequest) -> None:
        self._path.parent.mkdir(parents=True, exist_ok=True)
        record = {
            "call": request.call_id,
            "name": request.name,
            "number": request.number,
            "about": request.about,
            "requested_at": request.requested_at,
        }
        with self._path.open("a", encoding="utf-8") as f:
            f.write(json.dumps(record) + "\n")


class CallbackDesk:
    """The two steps the agent's callback tools go through, for one call.

    A number can only be saved once the caller has had a turn to answer its
    read-back. The agent tells the desk when each caller turn ends
    (note_caller_turn), so a save in the same reply as the read-back, before
    the caller has said anything, is refused however the model words it.
    """

    def __init__(
        self,
        *,
        store: CallbackStore,
        call_id: str,
        caller_number: Callable[[], str | None],
        clock: Callable[[], float] = time.time,
    ) -> None:
        self._store = store
        self._call_id = call_id
        self._caller_number = caller_number
        self._clock = clock
        self._read_back: str | None = None
        self._caller_turns = 0
        self._read_back_at_turn = 0
        self.saved: CallbackRequest | None = None

    def note_caller_turn(self) -> None:
        """The caller finished speaking: whatever was read back before this has been answered."""
        self._caller_turns += 1

    def check_number(self, phone_number: str, use_caller_id: bool) -> dict[str, object]:
        # Whatever was read back before no longer stands, even if this number fails.
        self._read_back = None
        if use_caller_id:
            number: str | None = self._caller_number()
            if number is None:
                return {"ok": False, "problem": "There is no caller ID on this call. Ask for the number."}
        else:
            number = normalize_number(phone_number)
        if number is None:
            return {
                "ok": False,
                "problem": "That isn't a full phone number: an SA number has 10 digits, like 082 123 4567. "
                "Ask the caller to say it again.",
            }
        self._read_back = number
        self._read_back_at_turn = self._caller_turns
        return {"ok": True, "read_back": spoken_number(number)}

    def save(self, caller_name: str, phone_number: str, about: str) -> dict[str, object]:
        name = " ".join(caller_name.split())[:MAX_NAME_LEN]
        if not name:
            return {"saved": False, "problem": "Ask for the caller's name first."}
        number = normalize_number(phone_number)
        if self._read_back is None or number != self._read_back:
            return {
                "saved": False,
                "problem": "Read the number back with check_callback_number and let the caller confirm it first.",
            }
        if self._caller_turns <= self._read_back_at_turn:
            return {
                "saved": False,
                "problem": "The caller hasn't answered the read-back yet. Read the number to them, "
                "ask if it's right and wait for their answer before you call save_callback.",
            }
        request = CallbackRequest(
            call_id=self._call_id,
            name=name,
            number=number,
            about=" ".join(about.split())[:MAX_ABOUT_LEN],
            requested_at=self._clock(),
        )
        self._store.save(request)
        self.saved = request
        return {"saved": True}
