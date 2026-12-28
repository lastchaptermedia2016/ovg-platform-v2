import re

import pytest

from splitter import MAX_CHARS, split_for_tts

PRICES = ["R1,299.00", "R1 299", "R 99", "R2 399.50", "3.5", "1,000,000", "ZAR 450", "$45.00", "20 litre"]


def test_short_text_is_one_piece():
    assert split_for_tts("We have it in stock.") == ["We have it in stock."]


def test_splits_at_sentence_ends():
    assert split_for_tts("Yes, we do. It costs R1,299.00. Want me to hold one?") == [
        "Yes, we do.",
        "It costs R1,299.00.",
        "Want me to hold one?",
    ]


def test_does_not_split_after_abbreviations_or_initials():
    assert split_for_tts("Ask for Mr. Naidoo at the counter. He knows.") == [
        "Ask for Mr. Naidoo at the counter.",
        "He knows.",
    ]


def test_empty_and_whitespace():
    assert split_for_tts("") == []
    assert split_for_tts("   \n\t ") == []


def test_collapses_whitespace():
    assert split_for_tts("Hello\n\n  there.") == ["Hello there."]


@pytest.mark.parametrize("price", PRICES)
def test_never_splits_a_number_or_price_even_at_the_limit(price):
    # Put the price exactly where a naive cut at the limit would land.
    for offset in range(0, len(price) + 2):
        filler = ("word " * 60)[: MAX_CHARS - offset].rstrip()
        text = filler + " " + price + " and then some more words follow here to go past the limit"
        pieces = split_for_tts(text)
        assert all(len(p) <= MAX_CHARS for p in pieces)
        assert any(price in p for p in pieces), (offset, pieces)


def test_never_over_limit_for_long_run_on_text():
    text = ("this is a very long reply without any full stops that keeps going and going " * 20).strip()
    pieces = split_for_tts(text)
    assert len(pieces) > 1
    assert all(0 < len(p) <= MAX_CHARS for p in pieces)
    assert " ".join(pieces) == text


def test_prefers_clause_marks_when_a_sentence_is_too_long():
    first = "The cordless drill is in stock at the Main Road branch" + " and" * 30 + ","
    text = first + " and the screwdriver set is sold out until next week."
    pieces = split_for_tts(text)
    assert pieces[0].endswith(",")
    assert all(len(p) <= MAX_CHARS for p in pieces)


def test_single_unbroken_token_longer_than_limit_is_still_capped():
    text = "Visit https://example.co.za/" + "a" * 300
    assert all(len(p) <= MAX_CHARS for p in split_for_tts(text))


def test_keeps_every_word():
    text = "We have three drills. The Bosch is R1 899, the Makita is R2 199.00, and the Ryobi is sold out. " * 4
    pieces = split_for_tts(text)
    assert re.sub(r"\s+", " ", " ".join(pieces)) == re.sub(r"\s+", " ", text).strip()


def test_rejects_a_tiny_limit():
    with pytest.raises(ValueError):
        split_for_tts("hello", limit=5)
