"""Shape the model's text on its way to the voice and the call history.

Two things happen here, where every spoken word passes:

- Glued sentences get their space back (SpokenTextJoiner).
- A reply ends on its first question (OneQuestion). On the phone a question
  hands the turn to the caller; anything after it talks over their answer,
  and gpt-oss sometimes goes on to answer for them ("Is that correct? Yes.").

On the joining: gpt-oss on Groq can send what it says in one reply as more than one short
message, and the API hands them over as one run of text with nothing between
them ("does that look right?Great, I'll save that"). The text-to-speech then
reads it as one word, and the next turn the model reads its own glued text
back. Nothing in the stream marks where one message ended, so the join is
repaired here, where every spoken word passes: a sentence end followed
straight away by a capital letter is always a missing space in speech.
"""

from __future__ import annotations

_SENTENCE_END = frozenset(".?!")
# What may stand just before the sentence end: a lowercase letter or digit
# ("right?", "18V."), or a closing quote or bracket ("one)."). An uppercase
# letter is left out, so "U.S.A" and "ASP.NET" stay as they are.
_CLOSERS = frozenset("\"')]\u2019\u201d")


class SpokenTextJoiner:
    """Adds the missing space between glued sentences in streamed text."""

    def __init__(self) -> None:
        # Carried across pieces, so a gap between two pieces of the stream is
        # found as well as one inside a piece.
        self._prev = ""
        self._after_sentence_end = False

    def feed(self, text: str) -> str:
        out: list[str] = []
        for ch in text:
            if ch in _SENTENCE_END:
                self._after_sentence_end = self._after_sentence_end or (
                    self._prev.islower() or self._prev.isdigit() or self._prev in _CLOSERS
                )
            elif ch in _CLOSERS and self._after_sentence_end:
                pass  # "yes.\u201d" or "one)." still ends the sentence
            else:
                if ch.isupper() and self._after_sentence_end:
                    out.append(" ")
                self._after_sentence_end = False
            out.append(ch)
            self._prev = ch
        return "".join(out)


class OneQuestion:
    """Passes text up to and including the reply's first question, then nothing.

    A closing quote or bracket right after the question mark still belongs to
    the question. already_asked means an earlier step of the same reply asked
    one, so this step says nothing (its tool calls still run).
    """

    def __init__(self, *, already_asked: bool = False) -> None:
        self.asked = already_asked
        self._closing = False  # just past the question mark, closers may follow

    def feed(self, text: str) -> str:
        if self.asked and not self._closing:
            return ""
        out: list[str] = []
        for ch in text:
            if self._closing:
                if ch in _CLOSERS:
                    out.append(ch)
                    continue
                self._closing = False
                break
            out.append(ch)
            if ch == "?":
                self.asked = True
                self._closing = True
        return "".join(out)
