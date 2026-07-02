"""
export_con_flag.py — Como export_para_modelo.py, pero incluyendo `colonia_confiable`.

Diferencias con el original:
  * Lee directo de la DB (no del CSV existente).
  * Incluye la columna `colonia_confiable` (1=colonia real, 0=fallback de geocoding)
    en el CSV de salida.
  * Argumento --solo-confiables: filtra además WHERE colonia_confiable = 1.
  * Guarda en listings_modelo.csv (NO toca listings_limpio.csv ni el original).

Mismos filtros que el original:
  * precio, area_construida, colonia, banos NO nulos.
  * outliers: precio en [100k, 50M] MXN; area_construida en [20, 2000] m².

Requiere que exista la columna colonia_confiable (créala con:
  python marcar_colonia_confiable.py).

Uso:
    python export_con_flag.py
    python export_con_flag.py --solo-confiables
    python export_con_flag.py --out otra.csv --operacion venta
"""

import argparse
import csv
import os
import sqlite3
from collections import Counter

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DEFAULT_DB = os.path.join(BASE_DIR, "listings_ags.db")
DEFAULT_OUT = os.path.join(BASE_DIR, "listings_modelo.csv")

# Columnas exportadas: las del original + colonia_confiable (tras colonia).
COLUMNAS = [
    "precio", "area_construida", "edad_anios", "pisos", "banos", "area_lote",
    "colonia", "colonia_confiable", "zona", "tipo", "operacion",
    "anio_scraping", "fecha_scraping", "fuente", "url_fuente", "precio_por_m2",
]

# Límites de outliers (idénticos al original).
PRECIO_MIN, PRECIO_MAX = 100_000, 50_000_000
AREA_MIN, AREA_MAX = 20, 2_000


def _tiene_flag(conn) -> bool:
    cols = {r[1] for r in conn.execute("PRAGMA table_info(listings)")}
    return "colonia_confiable" in cols


def exportar(db_path: str, out_path: str, operacion=None, solo_confiables=False) -> None:
    if not os.path.exists(db_path):
        raise SystemExit("❌ No existe la DB '%s'. Corre primero: python init_db.py" % db_path)

    conn = sqlite3.connect(db_path)
    conn.row_factory = sqlite3.Row

    has_flag = _tiene_flag(conn)
    if not has_flag:
        print("⚠️  La columna 'colonia_confiable' no existe. "
              "Córrela con: python marcar_colonia_confiable.py")
        print("   Continuo tratando todas las colonias como confiables (=1).")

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
    if solo_confiables:
        if has_flag:
            where.append("colonia_confiable = 1")
        else:
            print("   (--solo-confiables ignorado: no hay columna colonia_confiable)")

    sql = "SELECT * FROM listings WHERE %s" % " AND ".join(where)
    rows = conn.execute(sql, params).fetchall()
    total_db = conn.execute("SELECT COUNT(*) FROM listings").fetchone()[0]
    conn.close()

    filas = []
    for r in rows:
        precio = r["precio"]
        area = r["area_construida"]
        precio_por_m2 = round(precio / area, 2) if area else None
        d = {}
        for c in COLUMNAS:
            if c == "precio_por_m2":
                d[c] = precio_por_m2
            elif c == "colonia_confiable":
                d[c] = (r["colonia_confiable"] if has_flag else 1)
            else:
                d[c] = r[c]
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

    # Línea extra: cuántas de las exportadas tienen colonia confiable.
    confiables = sum(1 for f in filas if f["colonia_confiable"] == 1)
    print("Colonias confiables: %d / %d total" % (confiables, n))
    print("=" * 56)


def main() -> None:
    p = argparse.ArgumentParser(description="Exporta CSV para el modelo con colonia_confiable")
    p.add_argument("--db", default=DEFAULT_DB)
    p.add_argument("--out", default=DEFAULT_OUT)
    p.add_argument("--operacion", choices=["venta", "renta"], default=None,
                   help="Filtra por operación (default: todas)")
    p.add_argument("--solo-confiables", action="store_true",
                   help="Excluye filas con colonia_confiable = 0 (fallback de geocoding)")
    args = p.parse_args()
    exportar(args.db, args.out, args.operacion, args.solo_confiables)


if __name__ == "__main__":
    main()
