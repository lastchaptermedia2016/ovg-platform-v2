"""Product lookup with an explicit outcome.

Three outcomes, the same ones phase 2's search_catalog reports:
- in_stock: something matched and at least one match can be ordered now
- out_of_stock: something matched and every match is sold out
- no_match: nothing matched the words. Not an out-of-stock answer: on a
  phone line it usually means the name was misheard, so the closest products
  come back for the agent to offer.
"""

from __future__ import annotations

import json
import re
from collections.abc import Sequence
from dataclasses import dataclass
from difflib import SequenceMatcher
from typing import Literal

from catalog import Product

Outcome = Literal["in_stock", "out_of_stock", "no_match"]

MIN_WORD_LEN = 3
# How alike two words must be to count as a possible mishearing
# ("posh"/"bosch" is 0.67, "coatless"/"cordless" is 0.75).
CLOSE_WORD_RATIO = 0.6

# Words that say nothing about which product is meant.
_FILLER = frozenset(
    """the and any you have has got for with some of to in is it me my your our
    there what how much price prices cost stock do does are can could would please
    one ones thing things""".split()
)
_WORD = re.compile(r"[a-z0-9]+")


@dataclass(frozen=True)
class LookupResult:
    outcome: Outcome
    query: str
    # Each match with whether every meaningful word of the query matched it.
    matches: list[tuple[Product, bool]]
    closest: list[Product]


def _words(text: str) -> list[str]:
    return [w for w in _WORD.findall(text.lower()) if len(w) >= MIN_WORD_LEN and w not in _FILLER]


def _haystack(p: Product) -> str:
    return " ".join([p.name, p.sku or "", *p.brands]).lower()


def _closeness(query_words: Sequence[str], p: Product) -> float:
    hay = _WORD.findall(_haystack(p))
    score = 0.0
    for q in query_words:
        best = max((SequenceMatcher(None, q, h).ratio() for h in hay), default=0.0)
        if best >= CLOSE_WORD_RATIO:
            score += best
    return score


def lookup(products: Sequence[Product], query: str, limit: int = 3, closest_limit: int = 2) -> LookupResult:
    words = _words(query)
    scored: list[tuple[int, int, Product, bool]] = []
    for index, p in enumerate(products):
        hay = _haystack(p)
        hits = sum(1 for w in words if w in hay)
        if hits:
            scored.append((hits, index, p, hits == len(words)))
    scored.sort(key=lambda s: (-s[0], s[1]))
    matches = [(p, every) for _, _, p, every in scored[:limit]]

    if matches:
        outcome: Outcome = "in_stock" if any(p.orderable for p, _ in matches) else "out_of_stock"
        return LookupResult(outcome=outcome, query=query, matches=matches, closest=[])

    near = [(score, index, p) for index, p in enumerate(products) if (score := _closeness(words, p)) > 0]
    near.sort(key=lambda s: (-s[0], s[1]))
    return LookupResult(outcome="no_match", query=query, matches=[], closest=[p for _, _, p in near[:closest_limit]])


def _describe(p: Product) -> dict[str, object]:
    return {
        "name": p.name,
        "sku": p.sku,
        "price": p.price,
        "currency": p.currency,
        "stock": "in_stock" if p.orderable else "out_of_stock",
        "quantity": p.stock_quantity,
    }


def to_tool_json(result: LookupResult) -> str:
    """What the language model reads back from lookup_product."""
    if result.outcome == "no_match":
        return json.dumps(
            {
                "outcome": "no_match",
                "query": result.query,
                "meaning": (
                    "Nothing in the catalog matched these words. This is not an out-of-stock answer: "
                    "the name was probably misheard. Ask the caller to say or spell it again, "
                    "and offer the closest product by its full name if there is one."
                ),
                "closest": [_describe(p) for p in result.closest],
            }
        )
    return json.dumps(
        {
            "outcome": result.outcome,
            "query": result.query,
            "matches": [{**_describe(p), "matched_every_word": every} for p, every in result.matches],
        }
    )
