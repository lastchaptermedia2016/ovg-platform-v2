"""Products in the platform's catalog shape.

The fields match `CatalogProduct` in `src/core/catalog/types.ts`, which is what
phase 2's WooCommerce lookup returns. `products.json` uses the same shape, so
the keyterms and the lookup work the same whichever source feeds them.
"""

from __future__ import annotations

import json
from collections.abc import Mapping
from dataclasses import dataclass
from pathlib import Path
from typing import Literal, cast

StockStatus = Literal["in_stock", "out_of_stock", "on_backorder"]
_STOCK_STATUSES: tuple[StockStatus, ...] = ("in_stock", "out_of_stock", "on_backorder")


class CatalogFormatError(ValueError):
    """A product doesn't have the catalog shape."""


@dataclass(frozen=True)
class Product:
    id: str
    name: str
    sku: str | None
    price: str | None
    currency: str | None
    stock_status: StockStatus
    stock_quantity: int | None
    brands: tuple[str, ...]
    # Stock status of each variant; empty for a simple product.
    variant_stock: tuple[StockStatus, ...]

    @property
    def orderable(self) -> bool:
        """Can be ordered now: in stock or on backorder (any variant counts)."""
        statuses = self.variant_stock or (self.stock_status,)
        return any(s != "out_of_stock" for s in statuses)


def _opt_str(data: Mapping[str, object], key: str) -> str | None:
    value = data.get(key)
    if value is None:
        return None
    if not isinstance(value, str):
        raise CatalogFormatError(f"{key} must be text")
    value = value.strip()
    return value or None


def _stock(value: object) -> StockStatus:
    for status in _STOCK_STATUSES:
        if value == status:
            return status
    raise CatalogFormatError(f"stockStatus must be one of {', '.join(_STOCK_STATUSES)}")


def product_from_contract(data: Mapping[str, object]) -> Product:
    raw_id = data.get("id")
    if isinstance(raw_id, bool) or not isinstance(raw_id, (str, int)) or str(raw_id).strip() == "":
        raise CatalogFormatError("id is required")
    name = _opt_str(data, "name")
    if name is None:
        raise CatalogFormatError("name is required")

    quantity = data.get("stockQuantity")
    if quantity is not None and (isinstance(quantity, bool) or not isinstance(quantity, int)):
        raise CatalogFormatError("stockQuantity must be a whole number")

    brands = data.get("brands", [])
    if not isinstance(brands, list) or not all(isinstance(b, str) for b in brands):
        raise CatalogFormatError("brands must be a list of names")

    variants = data.get("variants", [])
    if not isinstance(variants, list) or not all(isinstance(v, Mapping) for v in variants):
        raise CatalogFormatError("variants must be a list")

    return Product(
        id=str(raw_id).strip(),
        name=name,
        sku=_opt_str(data, "sku"),
        price=_opt_str(data, "price"),
        currency=_opt_str(data, "currency"),
        stock_status=_stock(data.get("stockStatus")),
        stock_quantity=quantity,
        brands=tuple(b.strip() for b in cast(list[str], brands) if b.strip()),
        variant_stock=tuple(_stock(cast(Mapping[str, object], v).get("stockStatus")) for v in variants),
    )


def load_products(path: Path) -> list[Product]:
    data = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(data, list):
        raise CatalogFormatError(f"{path.name} must hold a list of products")
    products = []
    for item in data:
        if not isinstance(item, Mapping):
            raise CatalogFormatError(f"{path.name} must hold a list of products")
        products.append(product_from_contract(cast(Mapping[str, object], item)))
    return products
