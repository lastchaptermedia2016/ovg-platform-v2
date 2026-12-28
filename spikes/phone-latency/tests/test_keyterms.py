from catalog import Product, product_from_contract
from keyterms import DEFAULT_MAX_TERMS, build_keyterms, estimate_tokens


def product(name: str, brands: list[str] | None = None) -> Product:
    return product_from_contract(
        {"id": name, "name": name, "stockStatus": "in_stock", "brands": brands or []}
    )


def test_brands_come_first_then_product_names() -> None:
    terms = build_keyterms(
        [
            product("Bosch GSB 18V cordless impact drill", ["Bosch"]),
            product("Dulux Weatherguard exterior paint, 20 litre, white", ["Dulux"]),
        ]
    )
    assert terms == [
        "Bosch",
        "Dulux",
        "Bosch GSB 18V cordless impact drill",
        "Dulux Weatherguard exterior paint",
    ]


def test_names_drop_the_detail_after_a_comma_or_bracket() -> None:
    assert build_keyterms([product("Plascon Wall & All (5 litre)")]) == ["Plascon Wall & All"]
    assert build_keyterms([product("Gorilla wood glue - 250 ml")]) == ["Gorilla wood glue"]


def test_long_names_are_cut_to_six_words() -> None:
    assert build_keyterms([product("one two three four five six seven eight")]) == [
        "one two three four five six"
    ]


def test_duplicates_are_dropped_ignoring_case() -> None:
    terms = build_keyterms(
        [product("Bosch drill", ["Bosch"]), product("BOSCH drill", ["bosch"]), product("Bosch jigsaw", ["Bosch"])]
    )
    assert terms == ["Bosch", "Bosch drill", "Bosch jigsaw"]


def test_brands_on_more_products_rank_first() -> None:
    terms = build_keyterms(
        [product("A1", ["Acme"]), product("Z1", ["Zed"]), product("Z2", ["Zed"])], max_terms=2
    )
    assert terms == ["Zed", "Acme"]


def test_blank_brands_are_skipped() -> None:
    assert build_keyterms([product("Plain hammer", ["  ", ""])]) == ["Plain hammer"]


def test_stays_inside_the_term_and_token_limits() -> None:
    many = [product(f"Brand{i} cordless impact drill model {i}", [f"Brand{i}"]) for i in range(200)]
    terms = build_keyterms(many)
    assert len(terms) <= DEFAULT_MAX_TERMS
    assert sum(estimate_tokens(t) for t in terms) <= 450


def test_token_estimate_is_never_below_one_per_word() -> None:
    assert estimate_tokens("a b c") == 3
    assert estimate_tokens("Weatherguard") >= 3
