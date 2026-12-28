"""Speech-to-text key terms built from the store's own catalog.

Deepgram Nova-3 hears a name much better when it is told the name ahead of
time ("Bosch", not "posh"). The terms come from the same products the lookup
searches, so a new brand in the store is a new key term with no code change.

Deepgram's limits: 500 tokens across all key terms in one request, and it
works best with the 20 to 50 terms that matter most. Brands go first because
they are the words a general model gets wrong; product names follow in the
catalog's own order.
"""

from __future__ import annotations

import math
import re
from collections import Counter
from collections.abc import Iterable

from catalog import Product

DEFAULT_MAX_TERMS = 50
# Under Deepgram's 500 so the estimate below has room to be wrong.
DEFAULT_TOKEN_BUDGET = 450
MAX_NAME_WORDS = 6

# Detail after these marks is size, colour or pack ("..., 20 litre, white").
_DETAIL = re.compile(r"\s*(?:,|\(|\s-\s|\s–\s|\|).*$")


def estimate_tokens(term: str) -> int:
    """A deliberately high guess at Deepgram's token count for a term."""
    return sum(max(1, math.ceil(len(word) / 3)) for word in term.split())


def _clean(text: str) -> str:
    return " ".join(text.split())


def _product_phrase(name: str) -> str:
    return " ".join(_clean(_DETAIL.sub("", name)).split()[:MAX_NAME_WORDS])


def build_keyterms(
    products: Iterable[Product],
    max_terms: int = DEFAULT_MAX_TERMS,
    token_budget: int = DEFAULT_TOKEN_BUDGET,
) -> list[str]:
    products = list(products)

    brand_count: Counter[str] = Counter()
    brand_spelling: dict[str, str] = {}
    for p in products:
        for brand in {_clean(b) for b in p.brands}:
            if brand:
                key = brand.casefold()
                brand_count[key] += 1
                brand_spelling.setdefault(key, brand)
    brands = [brand_spelling[k] for k, _ in sorted(brand_count.items(), key=lambda kv: (-kv[1], kv[0]))]

    names = [_product_phrase(p.name) for p in products]

    terms: list[str] = []
    seen: set[str] = set()
    used = 0
    for term in [*brands, *names]:
        key = term.casefold()
        if not term or key in seen:
            continue
        cost = estimate_tokens(term)
        if used + cost > token_budget:
            continue
        terms.append(term)
        seen.add(key)
        used += cost
        if len(terms) >= max_terms:
            break
    return terms
