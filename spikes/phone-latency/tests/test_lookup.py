import json
from pathlib import Path

from catalog import load_products, product_from_contract
from lookup import lookup, to_tool_json

PRODUCTS = load_products(Path(__file__).resolve().parent.parent / "products.json")


def test_in_stock_product_is_found() -> None:
    r = lookup(PRODUCTS, "Bosch cordless drill")
    assert r.outcome == "in_stock"
    assert [p.sku for p, _ in r.matches] == ["BSH-GSB18"]
    assert r.matches[0][1] is True


def test_out_of_stock_product_is_found_and_says_so() -> None:
    r = lookup(PRODUCTS, "Stanley screwdriver set")
    assert r.outcome == "out_of_stock"
    assert [p.sku for p, _ in r.matches] == ["STN-SD25"]


def test_misheard_name_is_no_match_with_the_closest_product() -> None:
    # What the console heard for "Bosch cordless drill" before keyterms.
    r = lookup(PRODUCTS, "posh coatless throw")
    assert r.outcome == "no_match"
    assert r.matches == []
    assert [p.sku for p in r.closest] == ["BSH-GSB18"]


def test_nothing_close_gives_no_candidates() -> None:
    r = lookup(PRODUCTS, "garden hosepipe")
    assert r.outcome == "no_match"
    assert r.closest == []


def test_partial_match_is_flagged_so_the_agent_confirms_it() -> None:
    r = lookup(PRODUCTS, "Makita cordless drill")
    assert r.outcome == "in_stock"
    assert r.matches[0][0].sku == "BSH-GSB18"
    assert r.matches[0][1] is False


def test_filler_words_do_not_count_as_a_match() -> None:
    r = lookup(PRODUCTS, "do you have any of the")
    assert r.outcome == "no_match"


def test_best_match_ranks_first() -> None:
    r = lookup(PRODUCTS, "Dulux exterior paint")
    assert r.outcome == "in_stock"
    assert r.matches[0][0].sku == "DLX-WG20"


def test_found_but_every_match_sold_out_is_out_of_stock() -> None:
    sold = [
        product_from_contract({"id": "1", "name": "Red ladder", "stockStatus": "out_of_stock"}),
        product_from_contract({"id": "2", "name": "Blue ladder", "stockStatus": "out_of_stock"}),
    ]
    assert lookup(sold, "ladder").outcome == "out_of_stock"


def test_one_orderable_match_makes_it_in_stock() -> None:
    mixed = [
        product_from_contract({"id": "1", "name": "Red ladder", "stockStatus": "out_of_stock"}),
        product_from_contract({"id": "2", "name": "Blue ladder", "stockStatus": "in_stock"}),
    ]
    assert lookup(mixed, "ladder").outcome == "in_stock"


def test_tool_json_for_no_match_never_reads_as_out_of_stock() -> None:
    out = json.loads(to_tool_json(lookup(PRODUCTS, "posh coatless throw")))
    assert out["outcome"] == "no_match"
    assert out["closest"][0]["name"] == "Bosch GSB 18V cordless impact drill"
    assert "matches" not in out
    assert "not an out-of-stock" in out["meaning"]


def test_tool_json_for_a_match_carries_price_and_stock() -> None:
    out = json.loads(to_tool_json(lookup(PRODUCTS, "Bosch drill")))
    assert out["outcome"] == "in_stock"
    assert out["matches"] == [
        {
            "name": "Bosch GSB 18V cordless impact drill",
            "sku": "BSH-GSB18",
            "price": "1899.00",
            "currency": "ZAR",
            "stock": "in_stock",
            "quantity": 7,
            "matched_every_word": True,
        }
    ]


def test_tool_json_for_a_sold_out_product_says_out_of_stock() -> None:
    out = json.loads(to_tool_json(lookup(PRODUCTS, "Stanley screwdriver")))
    assert out["outcome"] == "out_of_stock"
    assert out["matches"][0]["stock"] == "out_of_stock"
