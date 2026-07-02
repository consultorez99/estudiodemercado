"""
export_para_modelo.py — Exporta un CSV limpio para el modelo hedónico / RF.

Reglas:
  * Solo filas con precio, area_construida, colonia y banos NO nulos.
  * Elimina outliers obvios:
        precio < 100,000  ó  precio > 50,000,000  (MXN)
        area_construida < 20  ó  area_construida > 2,000  (m²)
  * Agrega columna calculada `precio_por_m2`.
  * Imprime estadísticas: n total, n por portal, top-10 colonias, rango de precios.

Salida por defecto: listings_limpio.csv (junto a este script).

Uso:
    python export_para_modelo.py
    python export_para_modelo.py --out otro.csv --operacion venta
"""

import argparse
import csv
import os
import sqlite3
from collections import Counter

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DEFAULT_DB = os.path.join(BASE_DIR, "listings_ags.db")
DEFAULT_OUT = os.path.join(BASE_DIR, "listings_limpio.csv")

# Columnas exportadas (orden estable para el notebook del modelo).
COLUMNAS = [
    "precio", "area_construida", "edad_anios", "pisos", "banos", "area_lote",
    "colonia", "zona", "tipo", "operacion", "anio_scraping", "fecha_scraping",
    "fuente", "url_fuente", "precio_por_m2",
]

# Límites de outliers.
PRECIO_MIN, PRECIO_MAX = 100_000, 50_000_000
AREA_MIN, AREA_MAX = 20, 2_000


def exportar(db_path: str, out_path: str, operacion=None) -> None:
    if not os.path.exists(db_path):
        raise SystemExit("❌ No existe la DB '%s'. Corre primero: python init_db.py" % db_path)

    conn = sqlite3.connect(db_path)
    conn.row_factory = sqlite3.Row

    where = [
        "precio IS NOT NULL",
        "area_construida IS NOT NULL",
        "colonia IS NOT NULL",
        "banos IS NOT NULL",
        "precio >= ?", "precio <= ?",
        "area_construida >= ?", "area_construida <= ?",
    ]
    params = [PRECIO_MIN, PRECIO_MAX, AREA_MIN, AREA_MAX]
    if operacion:
        where.append("operacion = ?")
        params.append(operacion)

    sql = "SELECT * FROM listings WHERE %s" % " AND ".join(where)
    rows = conn.execute(sql, params).fetchall()

    # Diagnóstico: cuántas se descartaron y por qué motivo principal.
    total_db = conn.execute("SELECT COUNT(*) FROM listings").fetchone()[0]
    conn.close()

    filas = []
    for r in rows:
        precio = r["precio"]
        area = r["area_construida"]
        precio_por_m2 = round(precio / area, 2) if area else None
        d = {c: r[c] for c in COLUMNAS if c != "precio_por_m2"}
        d["precio_por_m2"] = precio_por_m2
        filas.append(d)

    with open(out_path, "w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=COLUMNAS)
        w.writeheader()
        w.writerows(filas)

    _estadisticas(filas, total_db, out_path)


def _estadisticas(filas, total_db, out_path) -> None:
    n = len(filas)
    print("\n" + "=" * 56)
    print("EXPORTACIÓN PARA EL MODELO")
    print("=" * 56)
    print("Archivo:                 %s" % out_path)
    print("Filas en la DB:          %d" % total_db)
    print("Filas exportadas (válidas): %d" % n)
    print("Descartadas (nulos/outliers): %d" % (total_db - n))

    if n == 0:
        print("\n⚠️  0 filas válidas. ¿Ya corriste el scraper (python main.py)?")
        print("=" * 56)
        return

    por_portal = Counter(f["fuente"] for f in filas)
    print("\nPor portal:")
    for portal, c in por_portal.most_common():
        print("   %-16s %d" % (portal, c))

    por_colonia = Counter(f["colonia"] for f in filas)
    print("\nTop 10 colonias:")
    for colonia, c in por_colonia.most_common(10):
        print("   %-34s %d" % (colonia[:34], c))

    precios = sorted(f["precio"] for f in filas)
    ppm2 = sorted(f["precio_por_m2"] for f in filas if f["precio_por_m2"])
    print("\nRango de precios (MXN):")
    print("   min:     ${:>14,.0f}".format(precios[0]))
    print("   mediana: ${:>14,.0f}".format(precios[n // 2]))
    print("   max:     ${:>14,.0f}".format(precios[-1]))
    if ppm2:
        print("Precio por m² (MXN/m²):")
        print("   min/mediana/max: ${:,.0f}  /  ${:,.0f}  /  ${:,.0f}".format(
            ppm2[0], ppm2[len(ppm2) // 2], ppm2[-1]))
    print("=" * 56)


def main() -> None:
    p = argparse.ArgumentParser(description="Exporta CSV limpio para el modelo")
    p.add_argument("--db", default=DEFAULT_DB)
    p.add_argument("--out", default=DEFAULT_OUT)
    p.add_argument("--operacion", choices=["venta", "renta"], default=None,
                   help="Filtra por operación (default: todas)")
    args = p.parse_args()
    exportar(args.db, args.out, args.operacion)


if __name__ == "__main__":
    main()
