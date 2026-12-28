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
from typing import Literal, Protocol

SA_CODE = "27"
_DIGITS = ("zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine")
_SEPARATORS = re.compile(r"[\s\-.()/]")
_WORD_DIGITS = {name: str(i) for i, name in enumerate(_DIGITS)} | {"oh": "0", "o": "0"}
_REPEATS = {"double": 2, "triple": 3}
# Number words that aren't one digit: a number said this way can't be checked digit by digit.
_NUMBER_WORDS = frozenset(
    "ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen "
    "twenty thirty forty fifty sixty seventy eighty ninety hundred thousand".split()
)
_YES = frozenset("yes yeah yep yup ja correct right exactly perfect affirmative".split())
_NO = frozenset("no nope nah wrong incorrect".split())
_NEGATIONS = frozenset("not isn't isnt wasn't wasnt".split())
MAX_NAME_LEN = 80
MAX_ABOUT_LEN = 200


def spoken_digits(text: str) -> tuple[str, bool]:
    """The digits in what the caller said, in order, and whether every number in it was digit by digit.

    "zero eight two, double five" gives ("08255", True). "forty five" gives
    False: the caller said a number this can't read one digit at a time.
    """
    digits: list[str] = []
    readable = True
    repeat = 1
    for token in re.findall(r"[a-z']+|\d+", text.lower()):
        if token.isdigit():
            digits.append(token[0] * (repeat - 1) + token)
            repeat = 1
        elif token in _WORD_DIGITS:
            digits.append(_WORD_DIGITS[token] * repeat)
            repeat = 1
        elif token in _REPEATS:
            repeat = _REPEATS[token]
        elif token in _NUMBER_WORDS:
            readable = False
    return "".join(digits), readable


Answer = Literal["yes", "no", "unclear"]


def classify_answer(text: str) -> Answer:
    """What the caller's answer to a read-back says: the first yes or no in it wins.

    "not right" and "isn't correct" count as a no. Anything without a clear yes
    or no is unclear, so the agent asks again rather than guess.
    """
    for word in re.findall(r"[a-z']+", text.lower()):
        if word in _NO or word in _NEGATIONS:
            return "no"
        if word in _YES:
            return "yes"
    return "unclear"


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

    The agent tells the desk what the caller says each turn (note_caller_turn).
    From that the desk knows which digits the caller actually said, so the
    model can't check a number it made up, and how the caller answered the
    read-back, so a number is saved only after a clear yes. A save in the same
    reply as the read-back, or after a no, is refused however the model words it.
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
        self._heard = ""
        self._heard_readable = True
        self._read_back: str | None = None
        self._answer: Answer | None = None
        self._rejected = False
        self.saved: CallbackRequest | None = None

    @property
    def awaiting_answer(self) -> bool:
        """A number was read back and the caller hasn't said yes to it yet."""
        return self._read_back is not None and self._answer != "yes"

    def note_caller_turn(self, text: str) -> None:
        """The caller finished speaking: keep the digits they said and how they answered a read-back."""
        digits, readable = spoken_digits(text)
        self._heard += digits
        self._heard_readable = self._heard_readable and readable
        if self._read_back is None or self._answer == "yes":
            return
        self._answer = classify_answer(text)
        if self._answer == "no":
            self._read_back = None
            self._rejected = True

    def check_number(self, phone_number: str, use_caller_id: bool) -> dict[str, object]:
        # Whatever was read back before no longer stands, even if this number fails.
        self._read_back = None
        self._answer = None
        self._rejected = False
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
            if problem := self._not_what_was_said(number):
                return {"ok": False, "problem": problem}
        self._heard, self._heard_readable = "", True
        self._read_back = number
        return {"ok": True, "read_back": spoken_number(number)}

    def _not_what_was_said(self, number: str) -> str | None:
        """Why the number isn't the one in the caller's words, or None if it is."""
        if not self._heard_readable:
            return None  # said as "forty five" and the like: the read-back is the check
        if not self._heard:
            return "The caller hasn't said a number yet. Ask them for it."
        digits = number.lstrip("+")
        forms = {digits}
        if digits.startswith(SA_CODE):
            forms.add("0" + digits[len(SA_CODE) :])
        if any(form in self._heard for form in forms):
            return None
        return (
            f"The caller didn't say that number. The digits in their words were {' '.join(self._heard)}. "
            "Use only digits the caller said. If that isn't a full number, ask them to say the whole number again."
        )

    def save(self, caller_name: str, phone_number: str, about: str) -> dict[str, object]:
        name = " ".join(caller_name.split())[:MAX_NAME_LEN]
        if not name:
            return {"saved": False, "problem": "Ask for the caller's name first."}
        if self._rejected:
            return {
                "saved": False,
                "problem": "The caller said the number you read back is wrong. Don't read it again. "
                "Ask them for the right number and check it with check_callback_number.",
            }
        number = normalize_number(phone_number)
        if self._read_back is None or number != self._read_back:
            return {
                "saved": False,
                "problem": "Read the number back with check_callback_number and let the caller confirm it first.",
            }
        if self._answer is None:
            return {
                "saved": False,
                "problem": "The caller hasn't answered the read-back yet. Say nothing more now: "
                "end on your question and wait for their answer before you call save_callback.",
            }
        if self._answer != "yes":
            return {
                "saved": False,
                "problem": "The caller didn't clearly say the number is right. Ask them if it's right.",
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
