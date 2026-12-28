import pytest

from spoken_text import OneQuestion, SpokenTextJoiner


def joined(*pieces: str) -> str:
    joiner = SpokenTextJoiner()
    return "".join(joiner.feed(p) for p in pieces)


def test_puts_a_space_where_two_sentences_were_glued_together() -> None:
    # What the model sent in the console call.
    assert joined("Zero eight two, one one five, six five three five, does that look right?Great, I'll save that.") == (
        "Zero eight two, one one five, six five three five, does that look right? Great, I'll save that."
    )


def test_finds_the_gap_when_it_falls_between_two_pieces_of_the_stream() -> None:
    assert joined("does that look right?", "Great, I'll save it.") == "does that look right? Great, I'll save it."
    assert joined("It's in stock.", "Would you like a callback?") == "It's in stock. Would you like a callback?"
    assert joined("Great", "!", "Thanks") == "Great! Thanks"


def test_leaves_text_that_already_has_its_spaces_alone() -> None:
    text = "It's eighteen ninety-nine rand. Would you like a callback? Sure!"
    assert joined(text) == text
    assert joined("It's in stock. ", "Would you like it?") == "It's in stock. Would you like it?"


@pytest.mark.parametrize(
    "text",
    [
        "It's R18.99 today.",
        "Visit oakstreet.co.za for more.",
        "We use ASP.NET and Node.js.",
        "The U.S.A model is out.",
    ],
)
def test_leaves_numbers_web_addresses_and_abbreviations_alone(text: str) -> None:
    assert joined(text) == text


def test_handles_curly_quotes_and_brackets_before_the_next_sentence() -> None:
    assert joined("He said \u201cyes.\u201dGreat.") == "He said \u201cyes.\u201d Great."
    assert joined("It's in stock (the 18V one).Want it?") == "It's in stock (the 18V one). Want it?"


def test_an_ellipsis_ends_a_sentence_too() -> None:
    assert joined("Well...Okay.") == "Well... Okay."


def asked(*pieces: str, already: bool = False) -> tuple[str, bool]:
    cut = OneQuestion(already_asked=already)
    return "".join(cut.feed(p) for p in pieces), cut.asked


def test_a_reply_ends_on_its_first_question() -> None:
    # The console call: the model answered its own question.
    assert asked("Zero two six, two six seven, five four three one. Is that correct? Yes.") == (
        "Zero two six, two six seven, five four three one. Is that correct?",
        True,
    )
    assert asked("Is that correct? Is that the correct number?") == ("Is that correct?", True)


def test_finds_the_question_across_pieces_of_the_stream() -> None:
    assert asked("Is that", " correct?", " Yes.", " Great.") == ("Is that correct?", True)


def test_keeps_a_closing_quote_or_bracket_after_the_question_mark() -> None:
    assert asked('Did you say "Bosch?" Great.') == ('Did you say "Bosch?"', True)


def test_a_reply_without_a_question_is_left_whole() -> None:
    assert asked("It's in stock. ", "It's eighteen ninety-nine rand.") == (
        "It's in stock. It's eighteen ninety-nine rand.",
        False,
    )


def test_says_nothing_more_once_the_question_was_asked_earlier_in_the_reply() -> None:
    assert asked("Please confirm the number.", already=True) == ("", True)
