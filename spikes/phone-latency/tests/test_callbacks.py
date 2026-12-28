import json
from pathlib import Path

import pytest

from callbacks import (
    CallbackDesk,
    CallbackRequest,
    JsonlCallbackStore,
    mask_number,
    normalize_number,
    sip_caller_number,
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


def test_check_gives_the_read_back_and_remembers_the_number() -> None:
    d, _ = desk()
    out = d.check_number("082 123 4567", use_caller_id=False)
    assert out == {"ok": True, "read_back": "zero eight two, one two three, four five six seven"}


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
    out = d.check_number("082 123", use_caller_id=False)
    assert out["ok"] is False and "digits" in str(out["problem"])


def test_save_refuses_a_number_that_was_not_read_back() -> None:
    d, store = desk()
    out = d.save("Thandi", "082 123 4567", "Bosch drill")
    assert out["saved"] is False
    assert "check_callback_number" in str(out["problem"])
    assert store.saved == []


def test_save_refuses_a_number_other_than_the_one_read_back() -> None:
    d, store = desk()
    d.check_number("082 123 4567", use_caller_id=False)
    assert d.save("Thandi", "083 999 0000", "Bosch drill")["saved"] is False
    assert store.saved == []


def test_save_after_read_back_records_the_callback_once() -> None:
    d, store = desk()
    d.check_number("082 123 4567", use_caller_id=False)
    out = d.save("  Thandi  ", "+27 82 123 4567", "Bosch GSB 18V drill price")
    assert out == {"saved": True}
    assert store.saved == [
        CallbackRequest(call_id="call1", name="Thandi", number="+27821234567", about="Bosch GSB 18V drill price", requested_at=1000.0)
    ]
    # Saying it again in the same call changes the details, it doesn't add a second callback.
    d.save("Thandi Mokoena", "082 123 4567", "Bosch drill")
    assert len(store.saved) == 2 and store.saved[-1].name == "Thandi Mokoena"
    assert d.saved is not None and d.saved.name == "Thandi Mokoena"


def test_save_needs_a_name() -> None:
    d, store = desk()
    d.check_number("082 123 4567", use_caller_id=False)
    assert d.save("  ", "082 123 4567", "drill")["saved"] is False
    assert store.saved == []


def test_jsonl_store_appends_one_line_per_request(tmp_path: Path) -> None:
    store = JsonlCallbackStore(tmp_path / "callbacks" / "requests.jsonl")
    store.save(CallbackRequest(call_id="c", name="Sam", number="+27821234567", about="paint", requested_at=1.5))
    store.save(CallbackRequest(call_id="c", name="Sam", number="+27821234567", about="paint, white", requested_at=2.5))
    lines = (tmp_path / "callbacks" / "requests.jsonl").read_text(encoding="utf-8").splitlines()
    assert [json.loads(line)["about"] for line in lines] == ["paint", "paint, white"]
    assert json.loads(lines[0]) == {"call": "c", "name": "Sam", "number": "+27821234567", "about": "paint", "requested_at": 1.5}
