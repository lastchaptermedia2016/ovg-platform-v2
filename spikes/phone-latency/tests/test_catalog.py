import json
from pathlib import Path

import pytest

from catalog import CatalogFormatError, Product, load_products, product_from_contract

HERE = Path(__file__).resolve().parent.parent


def contract(**overrides: object) -> dict[str, object]:
    base: dict[str, object] = {
        "id": "9",
        "name": "Makita 18V angle grinder",
        "sku": "MK-AG18",
        "price": "1299.00",
        "currency": "ZAR",
        "stockStatus": "in_stock",
        "stockQuantity": 4,
        "permalink": "https://shop.example/p/9",
        "brands": ["Makita"],
        "variants": [],
    }
    base.update(overrides)
    return base


def test_reads_the_platform_catalog_shape() -> None:
    # The same shape phase 2's search_catalog returns (CatalogProduct), so a
    # WooCommerce-backed source drops in without changing the lookup.
    p = product_from_contract(contract())
    assert p == Product(
        id="9",
        name="Makita 18V angle grinder",
        sku="MK-AG18",
        price="1299.00",
        currency="ZAR",
        stock_status="in_stock",
        stock_quantity=4,
        brands=("Makita",),
        variant_stock=(),
    )


def test_missing_optional_fields_default_safely() -> None:
    p = product_from_contract({"id": 1, "name": "Plain hammer", "stockStatus": "out_of_stock"})
    assert p.sku is None and p.price is None and p.brands == () and p.stock_quantity is None
    assert p.id == "1"


def test_variants_decide_whether_it_can_be_ordered() -> None:
    sold_out = product_from_contract(
        contract(variants=[{"stockStatus": "out_of_stock"}, {"stockStatus": "out_of_stock"}])
    )
    one_left = product_from_contract(
        contract(stockStatus="out_of_stock", variants=[{"stockStatus": "out_of_stock"}, {"stockStatus": "in_stock"}])
    )
    assert not sold_out.orderable
    assert one_left.orderable


def test_backorder_counts_as_orderable() -> None:
    assert product_from_contract(contract(stockStatus="on_backorder")).orderable


@pytest.mark.parametrize(
    "bad",
    [
        {"name": "No id", "stockStatus": "in_stock"},
        {"id": "1", "stockStatus": "in_stock"},
        {"id": "1", "name": "x", "stockStatus": "sold"},
        {"id": "1", "name": "x", "stockStatus": "in_stock", "brands": "Bosch"},
    ],
)
def test_rejects_a_malformed_product(bad: dict[str, object]) -> None:
    with pytest.raises(CatalogFormatError):
        product_from_contract(bad)


def test_the_spike_catalog_file_loads() -> None:
    products = load_products(HERE / "products.json")
    assert [p.brands for p in products] == [("Bosch",), ("Stanley",), ("Dulux",)]


def test_load_products_rejects_a_non_list(tmp_path: Path) -> None:
    f = tmp_path / "p.json"
    f.write_text(json.dumps({"products": []}), encoding="utf-8")
    with pytest.raises(CatalogFormatError):
        load_products(f)
