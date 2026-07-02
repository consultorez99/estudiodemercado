"""
export_para_app.py — Adapta los datos del scraper al CSV que importa la app TS
(componente HedonicValuation / src/utils/hedonic.ts).

La app calibra su modelo hedónico en el navegador a partir de un CSV de
transacciones con columnas: area, edad, pisos, banos, lote, anio, colonia, precio
(el `TrainingRow`). Nuestro scraper usa otros nombres y le faltan edad/pisos/anio,
así que este script mapea y rellena con valores razonables.

Mapeo:
    area_construida -> area
    area_lote       -> lote   (NULL -> 0)
    banos           -> banos
    colonia         -> colonia
    precio          -> precio  (lo necesita la app para calibrar)

Rellenos (la app los espera pero el scraping no los tiene):
    edad  -> mediana de edad_anios no-NULL; si todos son NULL -> 15 (estimado AGS)
    pisos -> 1 (default seguro, casas y departamentos)
    anio  -> 0 (año base, sin ajuste temporal)

Filtros:
    * solo colonia_confiable = 1
    * solo tipo 'casa' y 'departamento' (no terrenos)
    * outliers: area en [20, 2000] m²; precio en [100k, 50M] MXN

No modifica ningún archivo existente (lee la DB, escribe un CSV nuevo).
Compatible con Python 3.9+.

Uso:
    python export_para_app.py
    python export_para_app.py --db otra.db --out otro.csv
"""

import argparse
import csv
import os
import sqlite3
import statistics

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DEFAULT_DB = os.path.join(BASE_DIR, "listings_ags.db")
DEFAULT_OUT = os.path.join(BASE_DIR, "listings_para_app.csv")

EDAD_DEFAULT = 15  # estimado conservador para AGS cuando no hay dato de edad

# Límites de outliers (mismos que export_para_modelo.py / export_con_flag.py).
PRECIO_MIN, PRECIO_MAX = 100_000, 50_000_000
AREA_MIN, AREA_MAX = 20, 2_000

# Columnas en el orden/nombres que espera la app (TrainingRow de hedonic.ts).
COLUMNAS_APP = ["area", "edad", "pisos", "banos", "lote", "anio", "colonia", "precio"]


def exportar(db_path: str, out_path: str) -> None:
    if not os.path.exists(db_path):
        raise SystemExit("❌ No existe la DB '%s'. Corre primero: python init_db.py" % db_path)

    conn = sqlite3.connect(db_path)
    conn.row_factory = sqlite3.Row

    cols = {r[1] for r in conn.execute("PRAGMA table_info(listings)")}
    if "colonia_confiable" not in cols:
        raise SystemExit("❌ Falta la columna 'colonia_confiable'. "
                         "Córrela con: python marcar_colonia_confiable.py")

    # Filtros explícitos: colonia confiable + solo casa/departamento.
    candidatos = conn.execute(
        "SELECT * FROM listings "
        "WHERE colonia_confiable = 1 AND tipo IN ('casa', 'departamento')"
    ).fetchall()
    conn.close()

    # --- edad: mediana de edad_anios no-NULL (o 15 si todos son NULL) ---
    edades = [r["edad_anios"] for r in candidatos if r["edad_anios"] is not None]
    total = len(candidatos)
    n_null_edad = total - len(edades)
    if edades:
        edad_val = round(statistics.median(edades), 1)
        edad_origen = "mediana de edad_anios"
    else:
        edad_val = EDAD_DEFAULT
        edad_origen = "default %d (todos los edad_anios son NULL)" % EDAD_DEFAULT

    # --- construir filas con el schema de la app ---
    filas = []
    excluidas_null = 0
    excluidas_outlier = 0
    for r in candidatos:
        area = r["area_construida"]
        precio = r["precio"]
        banos = r["banos"]
        # Campos estructuralmente necesarios para una fila de entrenamiento válida.
        if area is None or precio is None or banos is None:
            excluidas_null += 1
            continue
        # Filtro de outliers (mismos límites que los otros exports).
        if not (AREA_MIN <= area <= AREA_MAX and PRECIO_MIN <= precio <= PRECIO_MAX):
            excluidas_outlier += 1
            continue
        lote = r["area_lote"] if r["area_lote"] is not None else 0
        filas.append({
            "area": area,
            "edad": edad_val,
            "pisos": 1,                 # default seguro (casas y deptos)
            "banos": banos,
            "lote": lote,               # NULL -> 0
            "anio": 0,                  # año base, sin ajuste temporal
            "colonia": r["colonia"],
            "precio": precio,
        })

    # "Antes del filtro de outliers" = filas que pasaron los checks de NULL.
    n_antes_outlier = len(filas) + excluidas_outlier

    with open(out_path, "w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=COLUMNAS_APP)
        w.writeheader()
        w.writerows(filas)

    _reporte(filas, out_path, total, n_null_edad, excluidas_null,
             excluidas_outlier, n_antes_outlier, edad_val, edad_origen)


def _reporte(filas, out_path, total_candidatos, n_null_edad, excluidas_null,
             excluidas_outlier, n_antes_outlier, edad_val, edad_origen) -> None:
    n = len(filas)
    print("=" * 60)
    print("EXPORTACIÓN PARA LA APP (HedonicValuation)")
    print("=" * 60)
    print("Archivo:            %s" % out_path)
    if excluidas_null:
        print("Excluidas (area/precio/banos NULL): %d" % excluidas_null)
    print("Filas antes del filtro de outliers:   %d" % n_antes_outlier)
    print("Filas después del filtro de outliers: %d  (excluidas %d)"
          % (n, excluidas_outlier))
    print("edad rellenada con: %s -> %s" % (edad_origen, edad_val))
    print("\nColumnas del CSV:   %s" % ", ".join(COLUMNAS_APP))

    if n:
        areas = [f["area"] for f in filas]
        precios = [f["precio"] for f in filas]
        print("\nRango que quedó:")
        print("   area:   %.1f – %.1f m²" % (min(areas), max(areas)))
        print("   precio: ${:,.0f} – ${:,.0f} MXN".format(min(precios), max(precios)))

    print("\nEjemplo de fila del CSV final:")
    for fila in filas[:1]:
        print("   " + ", ".join("%s=%s" % (k, fila[k]) for k in COLUMNAS_APP))

    # Advertencia de calidad sobre edad.
    if total_candidatos:
        pct_null = 100.0 * n_null_edad / total_candidatos
        print("")
        if pct_null > 50.0:
            print("⚠️  ADVERTENCIA: edad_anios es NULL en %.0f%% de las filas (%d/%d)."
                  % (pct_null, n_null_edad, total_candidatos))
            print("   La columna 'edad' del CSV es un ESTIMADO (%s)," % edad_origen)
            print("   no un dato real. El coeficiente de edad del modelo será poco fiable.")
        else:
            print("edad_anios NULL en %.0f%% de las filas (%d/%d)."
                  % (pct_null, n_null_edad, total_candidatos))
    print("=" * 60)


def main() -> None:
    p = argparse.ArgumentParser(description="Exporta CSV con el schema que importa la app")
    p.add_argument("--db", default=DEFAULT_DB)
    p.add_argument("--out", default=DEFAULT_OUT)
    args = p.parse_args()
    exportar(args.db, args.out)


if __name__ == "__main__":
    main()
