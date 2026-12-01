#!/usr/bin/env python3
"""Añade a data/products.json los SKUs de un volcado de scrape que falten.

Uso:
    python scripts/backfill_products.py
    python scripts/backfill_products.py --products data/products.json \
        --input debug/last_scrape.json

El fichero de productos es un objeto {sku: {name, url}}. Este script:
  * no modifica ninguna entrada existente (nombre, URL ni orden),
  * añade solo los SKUs ausentes con el mismo formato,
  * deja el JSON ordenado por SKU, con sangría de 2 espacios y UTF-8,
  * no toca history.csv ni ningún otro fichero.

Pensado como recuperación puntual: el scraper ya debe hacer esta fusión en
cada ejecución.
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path


def load_json(path: Path):
    with path.open("r", encoding="utf-8") as handle:
        return json.load(handle)


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Añade a products.json los SKUs que falten de un last_scrape.json"
    )
    parser.add_argument(
        "--products",
        type=Path,
        default=Path("data/products.json"),
        help="Ruta de products.json (por defecto: data/products.json)",
    )
    parser.add_argument(
        "--input",
        type=Path,
        default=Path("debug/last_scrape.json"),
        help="Volcado del scrape (por defecto: debug/last_scrape.json)",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Muestra cuántos añadiría sin escribir el fichero",
    )
    args = parser.parse_args()

    if not args.products.is_file():
        print(f"ERROR: no existe {args.products}", file=sys.stderr)
        return 1
    if not args.input.is_file():
        print(f"ERROR: no existe {args.input}", file=sys.stderr)
        return 1

    products = load_json(args.products)
    if not isinstance(products, dict):
        print(f"ERROR: {args.products} no es un objeto {{sku: ...}}", file=sys.stderr)
        return 1
    payload = load_json(args.input)
    items: list = []
    if isinstance(payload, dict):
        for key in ("products", "ti_products"):
            value = payload.get(key)
            if isinstance(value, list):
                items.extend(item for item in value if isinstance(item, dict))
    elif isinstance(payload, list):
        items = [item for item in payload if isinstance(item, dict)]
    if not items:
        print(f"ERROR: {args.input} no contiene productos", file=sys.stderr)
        return 1

    before = len(products)
    added: list[str] = []
    skipped: list[str] = []
    seen: set[str] = set()

    for item in items:
        if not isinstance(item, dict):
            continue
        sku = str(item.get("sku") or "").strip()
        if not sku or sku in seen:
            continue
        seen.add(sku)
        if sku in products:
            continue
        name = str(item.get("name") or "").strip()
        url = str(item.get("url") or "").strip()
        if not name or not url:
            skipped.append(sku)
            continue
        products[sku] = {"name": name, "url": url}
        added.append(sku)

    after = len(products)
    print(f"SKUs en products.json antes: {before}")
    print(f"SKUs en el volcado:          {len(seen)}")
    print(f"SKUs añadidos:               {len(added)}")
    print(f"SKUs en products.json después: {after}")
    if added:
        preview = ", ".join(added[:10])
        suffix = "…" if len(added) > 10 else ""
        print(f"Añadidos: {preview}{suffix}")
    if skipped:
        print(
            f"AVISO: {len(skipped)} SKUs sin nombre o URL, omitidos: "
            + ", ".join(skipped[:10]),
            file=sys.stderr,
        )

    if args.dry_run:
        print("Dry run: no se ha escrito ningún fichero.")
        return 0

    if not added:
        print("Nada que hacer: todos los SKUs del volcado ya estaban presentes.")
        return 0

    ordered = {sku: products[sku] for sku in sorted(products)}
    text = json.dumps(ordered, ensure_ascii=False, indent=2) + "\n"
    args.products.write_text(text, encoding="utf-8", newline="\n")
    print(f"Escrito {args.products} ({after} SKUs).")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
