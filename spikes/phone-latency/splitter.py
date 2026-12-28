"""Split agent replies into TTS-sized pieces.

Groq Orpheus rejects input over 200 characters, so every piece sent to TTS
must stay at or under MAX_CHARS. Pieces break at sentence ends first, then at
clause marks, then at spaces, and never inside a number or a price such as
"R1,299.00", "R1 299" or "3.5".
"""

from __future__ import annotations

import re

MAX_CHARS = 200

# Short forms that end in a full stop but don't end a sentence.
_ABBREVIATIONS = {
    "mr", "mrs", "ms", "dr", "prof", "st", "no", "nr", "vs", "etc", "e.g", "i.e",
    "approx", "incl", "excl", "ltd", "pty", "co",
}

# A sentence ends at . ! or ? (plus closing quotes or brackets) followed by space.
_SENTENCE_END = re.compile(r"[.!?]+[\"')\]]*(?=\s)")


def _protected_spaces(text: str) -> set[int]:
    """Indexes of spaces that sit inside a number or a price."""
    protected: set[int] = set()
    for i, ch in enumerate(text):
        if ch != " ":
            continue
        before = text[:i]
        after = text[i + 1 :]
        # "1 299" style thousands groups (SA writes prices this way).
        if before[-1:].isdigit() and re.match(r"\d{3}(?!\d)", after):
            protected.add(i)
        # A currency sign or code standing apart from its amount: "R 99", "ZAR 99".
        if re.search(r"(?:^|\s)(?:R|ZAR|\$|USD|€|EUR|£|GBP)$", before) and after[:1].isdigit():
            protected.add(i)
        # An amount followed by its unit or code: "99 ZAR", "5 kg".
        if before[-1:].isdigit() and re.match(r"(?:ZAR|USD|EUR|GBP|kg|g|mm|cm|m|l|ml|litres?|liters?|metres?|meters?|%)(?!\w)", after):
            protected.add(i)
    return protected


def _sentences(text: str) -> list[str]:
    out: list[str] = []
    start = 0
    for m in _SENTENCE_END.finditer(text):
        end = m.end()
        word = text[start:m.start()].rsplit(None, 1)
        last = word[-1].lower().rstrip(".") if word else ""
        if m.group().startswith(".") and (last in _ABBREVIATIONS or len(last) == 1 and last.isalpha()):
            continue
        piece = text[start:end].strip()
        if piece:
            out.append(piece)
        start = end
    tail = text[start:].strip()
    if tail:
        out.append(tail)
    return out


def _hard_split(piece: str, limit: int) -> list[str]:
    """Split one over-long piece at the best boundary at or before `limit`."""
    out: list[str] = []
    rest = piece
    while len(rest) > limit:
        protected = _protected_spaces(rest)
        window = rest[: limit + 1]
        cut = -1
        # Prefer a clause mark followed by a space.
        for m in re.finditer(r"[,;:](?= )", window):
            if m.end() <= limit:
                cut = m.end()
        if cut <= 0:
            for i in range(min(limit, len(rest) - 1), 0, -1):
                if rest[i] == " " and i not in protected:
                    cut = i
                    break
        if cut <= 0:
            # One unbroken run longer than the limit (a URL, say). Nothing safe
            # to do but cut it; numbers are never this long.
            cut = limit
        out.append(rest[:cut].strip())
        rest = rest[cut:].strip()
    if rest:
        out.append(rest)
    return out


def split_for_tts(text: str, limit: int = MAX_CHARS) -> list[str]:
    """Return pieces of `text`, each non-empty and at most `limit` characters."""
    if limit < 20:
        raise ValueError("limit must be at least 20 characters")
    normalised = re.sub(r"\s+", " ", text).strip()
    if not normalised:
        return []
    pieces: list[str] = []
    for sentence in _sentences(normalised):
        if len(sentence) <= limit:
            pieces.append(sentence)
        else:
            pieces.extend(_hard_split(sentence, limit))
    return [p for p in pieces if p]
