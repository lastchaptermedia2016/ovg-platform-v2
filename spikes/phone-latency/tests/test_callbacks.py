import json
from pathlib import Path

import pytest

from callbacks import (
    CallbackDesk,
    CallbackRequest,
    JsonlCallbackStore,
    classify_answer,
    mask_number,
    normalize_number,
    sip_caller_number,
    spoken_digits,
    spoken_number,
)


@pytest.mark.parametrize(
    "raw, e164",
    [
        ("082 123 4567", "+27821234567"),
        ("0821234567", "+27821234567"),
        ("082-123-4567", "+27821234567"),
        ("(082) 123 4567", "+27821234567"),
        ("+27 82 123 4567", "+27821234567"),
        ("0027821234567", "+27821234567"),
        ("27821234567", "+27821234567"),
        ("011 555 0199", "+27115550199"),
        ("+44 20 7946 0958", "+442079460958"),
    ],
)
def test_normalizes_sa_and_international_numbers(raw: str, e164: str) -> None:
    assert normalize_number(raw) == e164


@pytest.mark.parametrize("raw", ["", "12345", "082 123 456", "08212345678", "+27 82 123", "call me", "+1234567890123456"])
def test_rejects_numbers_that_cannot_be_dialled(raw: str) -> None:
    assert normalize_number(raw) is None


def test_reads_an_sa_number_back_digit_by_digit_in_local_form() -> None:
    assert spoken_number("+27821234567") == "zero eight two, one two three, four five six seven"


def test_reads_an_international_number_back_with_its_country_code() -> None:
    assert spoken_number("+442079460958") == "plus four four two, zero seven nine, four six zero, nine five eight"


def test_masks_all_but_the_last_three_digits() -> None:
    assert mask_number("+27821234567") == "+27******567"


def test_sip_caller_number_reads_only_a_phone_participant() -> None:
    assert sip_caller_number([(False, {"sip.phoneNumber": "+27820000000"}), (True, {"sip.phoneNumber": "+27821234567"})]) == "+27821234567"
    assert sip_caller_number([(True, {"sip.phoneNumber": "anonymous"})]) is None
    assert sip_caller_number([(False, {})]) is None


class MemoryStore:
    def __init__(self) -> None:
        self.saved: list[CallbackRequest] = []

    def save(self, request: CallbackRequest) -> None:
        self.saved.append(request)


def desk(caller: str | None = None) -> tuple[CallbackDesk, MemoryStore]:
    store = MemoryStore()
    return CallbackDesk(store=store, call_id="call1", caller_number=lambda: caller, clock=lambda: 1000.0), store


def read_back(d: CallbackDesk, said: str = "Zero eight two one two three four five six seven.") -> dict[str, object]:
    """The caller says a number and the model checks what it heard."""
    d.note_caller_turn(said)
    return d.check_number("082 123 4567", use_caller_id=False)


# What the caller said, and the digits in it.


@pytest.mark.parametrize(
    "said, digits",
    [
        ("Zero eight two one one five six five three five.", "0821156535"),
        ("082 123 4567", "0821234567"),
        ("It's oh eight two, double five, triple zero, one two three.", "08255000123"),
        ("No. The correct number is zero eight two. Six three four", "082634"),
        ("Oh, I two six six seven five four three one.", "026675431"),
        ("I want to buy a Bosch drill.", ""),
    ],
)
def test_reads_the_digits_out_of_the_callers_words(said: str, digits: str) -> None:
    assert spoken_digits(said) == (digits, True)


def test_says_when_the_words_hold_numbers_it_cannot_read_digit_by_digit() -> None:
    assert spoken_digits("Zero eight two, forty five, sixty seven")[1] is False
    assert spoken_digits("Eight hundred")[1] is False


@pytest.mark.parametrize(
    "said, answer",
    [
        ("Yes.", "yes"),
        ("Correct.", "yes"),
        ("Yes, that's right.", "yes"),
        ("Yep", "yes"),
        ("Ja, that's it.", "yes"),
        ("That's right", "yes"),
        ("No.", "no"),
        ("Nope, wrong number.", "no"),
        ("No. The correct number is zero eight two.", "no"),
        ("That's not right.", "no"),
        ("That isn't correct", "no"),
        ("It's wrong", "no"),
        ("Do you need anything else?", "unclear"),
        ("Hmm, hang on.", "unclear"),
        ("", "unclear"),
    ],
)
def test_tells_a_yes_from_a_no_in_the_callers_answer(said: str, answer: str) -> None:
    assert classify_answer(said) == answer


# Checking the number.


def test_check_gives_the_read_back_of_the_digits_the_caller_said() -> None:
    d, _ = desk()
    assert read_back(d) == {"ok": True, "read_back": "zero eight two, one two three, four five six seven"}


def test_check_refuses_digits_the_caller_never_said() -> None:
    # The console call: the caller's words held 9 digits; the model made up a 10th.
    d, _ = desk()
    d.note_caller_turn("Oh, I two six six seven five four three one.")
    out = d.check_number("026 2675 431", use_caller_id=False)
    assert out["ok"] is False
    assert "0 2 6 6 7 5 4 3 1" in str(out["problem"])
    assert "again" in str(out["problem"])


def test_check_accepts_a_number_said_over_two_turns() -> None:
    d, _ = desk()
    d.note_caller_turn("It's zero eight two, one two three")
    d.note_caller_turn("four five six seven.")
    assert d.check_number("+27 82 123 4567", use_caller_id=False)["ok"] is True


def test_check_skips_the_digit_check_when_the_words_cannot_be_read_digit_by_digit() -> None:
    d, _ = desk()
    d.note_caller_turn("Zero eight two, one two three, forty five sixty seven")
    assert d.check_number("082 123 4567", use_caller_id=False)["ok"] is True


def test_check_needs_the_caller_to_have_said_a_number() -> None:
    d, _ = desk()
    out = d.check_number("082 123 4567", use_caller_id=False)
    assert out["ok"] is False and "ask" in str(out["problem"]).lower()


def test_check_can_use_the_number_the_caller_is_calling_from() -> None:
    d, _ = desk(caller="+27821234567")
    assert d.check_number("", use_caller_id=True)["read_back"] == "zero eight two, one two three, four five six seven"


def test_check_without_caller_id_asks_for_the_number() -> None:
    d, _ = desk(caller=None)
    out = d.check_number("", use_caller_id=True)
    assert out["ok"] is False
    assert "ask" in str(out["problem"]).lower()


def test_check_rejects_a_bad_number_and_says_why() -> None:
    d, _ = desk()
    d.note_caller_turn("082 123")
    out = d.check_number("082 123", use_caller_id=False)
    assert out["ok"] is False and "digits" in str(out["problem"])


# Saving it.


def test_save_refuses_a_number_that_was_not_read_back() -> None:
    d, store = desk()
    out = d.save("Thandi", "082 123 4567", "Bosch drill")
    assert out["saved"] is False
    assert "check_callback_number" in str(out["problem"])
    assert store.saved == []


def test_save_refuses_a_number_other_than_the_one_read_back() -> None:
    d, store = desk()
    read_back(d)
    d.note_caller_turn("Yes.")
    assert d.save("Thandi", "083 999 0000", "Bosch drill")["saved"] is False
    assert store.saved == []


def test_save_in_the_same_reply_as_the_read_back_is_refused_and_says_to_stop_talking() -> None:
    d, store = desk()
    read_back(d)
    out = d.save("John", "082 123 4567", "Bosch drill")
    assert out["saved"] is False
    problem = str(out["problem"]).lower()
    assert "wait" in problem and "say nothing more" in problem
    assert store.saved == []


def test_save_after_a_yes_is_allowed() -> None:
    d, store = desk()
    read_back(d)
    assert d.awaiting_answer is True
    d.note_caller_turn("Correct.")
    assert d.awaiting_answer is False
    assert d.save("John", "082 123 4567", "Bosch drill") == {"saved": True}
    assert len(store.saved) == 1


def test_a_no_drops_the_number_so_it_cannot_be_saved() -> None:
    d, store = desk()
    read_back(d)
    d.note_caller_turn("No.")
    out = d.save("John", "082 123 4567", "Bosch drill")
    assert out["saved"] is False and "wrong" in str(out["problem"])
    d.note_caller_turn("Yes it is.")  # a later yes doesn't bring the wrong number back
    assert d.save("John", "082 123 4567", "Bosch drill")["saved"] is False
    assert store.saved == []


def test_an_unclear_answer_needs_a_clear_yes_before_saving() -> None:
    d, store = desk()
    read_back(d)
    d.note_caller_turn("Do you need anything else?")  # the laptop echo from the console call
    out = d.save("John", "082 123 4567", "Bosch drill")
    assert out["saved"] is False and "clearly" in str(out["problem"])
    d.note_caller_turn("Yes, that's right.")
    assert d.save("John", "082 123 4567", "Bosch drill") == {"saved": True}


def test_a_yes_stays_a_yes_when_the_caller_keeps_talking() -> None:
    d, _ = desk()
    read_back(d)
    d.note_caller_turn("Yes.")
    d.note_caller_turn("And please call after five.")
    assert d.save("John", "082 123 4567", "Bosch drill") == {"saved": True}


def test_a_caller_turn_before_the_read_back_does_not_count() -> None:
    d, store = desk()
    d.note_caller_turn("Yes, zero eight two one two three four five six seven.")
    d.check_number("082 123 4567", use_caller_id=False)
    assert d.save("John", "082 123 4567", "Bosch drill")["saved"] is False
    assert store.saved == []


def test_a_new_check_replaces_the_number_that_was_read_back() -> None:
    d, store = desk()
    read_back(d)
    d.note_caller_turn("Yes. Actually, use zero eight two one one five")
    # The caller corrected it; the new number fails, so the old one may not be saved either.
    assert d.check_number("082 115", use_caller_id=False)["ok"] is False
    d.note_caller_turn("Yes.")
    assert d.save("John", "082 123 4567", "Bosch drill")["saved"] is False
    assert store.saved == []


def test_save_records_each_callback_and_the_latest_counts() -> None:
    d, store = desk()
    read_back(d)
    d.note_caller_turn("Yes.")
    out = d.save("  Thandi  ", "+27 82 123 4567", "Bosch GSB 18V drill price")
    assert out == {"saved": True}
    assert store.saved == [
        CallbackRequest(call_id="call1", name="Thandi", number="+27821234567", about="Bosch GSB 18V drill price", requested_at=1000.0)
    ]
    d.save("Thandi Mokoena", "082 123 4567", "Bosch drill")
    assert len(store.saved) == 2 and store.saved[-1].name == "Thandi Mokoena"
    assert d.saved is not None and d.saved.name == "Thandi Mokoena"


def test_save_needs_a_name() -> None:
    d, store = desk()
    read_back(d)
    d.note_caller_turn("Yes.")
    assert d.save("  ", "082 123 4567", "drill")["saved"] is False
    assert store.saved == []


def test_jsonl_store_appends_one_line_per_request(tmp_path: Path) -> None:
    store = JsonlCallbackStore(tmp_path / "callbacks" / "requests.jsonl")
    store.save(CallbackRequest(call_id="c", name="Sam", number="+27821234567", about="paint", requested_at=1.5))
    store.save(CallbackRequest(call_id="c", name="Sam", number="+27821234567", about="paint, white", requested_at=2.5))
    lines = (tmp_path / "callbacks" / "requests.jsonl").read_text(encoding="utf-8").splitlines()
    assert [json.loads(line)["about"] for line in lines] == ["paint", "paint, white"]
    assert json.loads(lines[0]) == {"call": "c", "name": "Sam", "number": "+27821234567", "about": "paint", "requested_at": 1.5}
