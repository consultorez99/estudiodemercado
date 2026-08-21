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
    colonia         -> colonia  (NORMALIZADA a canónica, ver normalizador_colonia.py)
    precio          -> precio   (lo necesita la app para calibrar)

Rellenos (la app los espera pero el scraping no los tiene):
    edad  -> mediana de edad_anios no-NULL; si todos son NULL -> 15 (estimado AGS)
    pisos -> 1 (default seguro, casas y departamentos)
    anio  -> 0 (año base, sin ajuste temporal)

Filtros:
    * solo colonia CONFIABLE según normalizar_colonia (match exacto o fuzzy);
      esto REEMPLAZA el flag ad-hoc `colonia_confiable` de la DB. Las direcciones
      crudas y títulos de anuncio ("Av del Valle No.1238") quedan fuera.
    * solo tipo 'casa' y 'departamento' (no terrenos)
    * outliers: area en [20, 2000] m²; precio en [100k, 50M] MXN

La normalización COLAPSA variantes ("Fraccionamiento Rancho Santa Mónica" y
"Rancho Santa Mónica" -> una sola colonia), que es justo lo que debe recuperar el
R² del modelo hedónico (antes 132 colonias, casi todas n=1).

El CSV mantiene el esquema de TrainingRow (area, edad, pisos, banos, lote, anio,
colonia, precio) y AÑADE una columna `colonia_confiable` corregida al final.

No modifica ningún archivo existente (lee la DB, escribe un CSV nuevo).
Compatible con Python 3.9+.

Uso:
    python export_para_app.py
    python export_para_app.py --db otra.db --out otro.csv
    python export_para_app.py --reporte-normalizacion   # solo el reporte, no exporta
"""

import argparse
import csv
import json
import os
import sqlite3
import statistics
import urllib.error
import urllib.request

from normalizador_colonia import (
    cargar_catalogo, normalizar_colonia, reporte_normalizacion,
)
from texto_utils import sanear_texto

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DEFAULT_DB = os.path.join(BASE_DIR, "listings_ags.db")
DEFAULT_OUT = os.path.join(BASE_DIR, "listings_para_app.csv")

EDAD_DEFAULT = 15  # estimado conservador para AGS cuando no hay dato de edad

# Límites de outliers (mismos que export_para_modelo.py / export_con_flag.py).
PRECIO_MIN, PRECIO_MAX = 100_000, 50_000_000
AREA_MIN, AREA_MAX = 20, 2_000

# Columnas en el orden/nombres que espera la app (TrainingRow de hedonic.ts)
# + `colonia_confiable` corregido al final (nuevo; la app aún no lo consume).
COLUMNAS_APP = ["area", "edad", "pisos", "banos", "lote", "anio", "colonia",
                "precio", "colonia_confiable"]


def exportar(db_path: str, out_path: str) -> None:
    if not os.path.exists(db_path):
        raise SystemExit("❌ No existe la DB '%s'. Corre primero: python init_db.py" % db_path)

    conn = sqlite3.connect(db_path)
    conn.row_factory = sqlite3.Row

    # Ya NO se depende del flag ad-hoc `colonia_confiable` de la DB: la confiabilidad
    # la decide normalizar_colonia sobre el texto crudo. Solo filtramos por tipo.
    candidatos = conn.execute(
        "SELECT * FROM listings WHERE tipo IN ('casa', 'departamento')"
    ).fetchall()
    conn.close()

    catalogo = cargar_catalogo()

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
    excluidas_colonia = 0   # colonia no confiable (dirección cruda / sin match)
    for r in candidatos:
        # Normalización de colonia: solo entran al entrenamiento las confiables.
        norm = normalizar_colonia(r["colonia"], catalogo)
        if not norm["confiable"]:
            excluidas_colonia += 1
            continue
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
            "colonia": norm["colonia"],           # canónica
            "precio": precio,
            "colonia_confiable": "true",          # todas las exportadas son confiables
        })

    # "Antes del filtro de outliers" = filas que pasaron colonia + checks de NULL.
    n_antes_outlier = len(filas) + excluidas_outlier

    with open(out_path, "w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=COLUMNAS_APP)
        w.writeheader()
        w.writerows(filas)

    _reporte(filas, out_path, total, n_null_edad, excluidas_null,
             excluidas_outlier, excluidas_colonia, n_antes_outlier,
             edad_val, edad_origen)


def _reporte(filas, out_path, total_candidatos, n_null_edad, excluidas_null,
             excluidas_outlier, excluidas_colonia, n_antes_outlier,
             edad_val, edad_origen) -> None:
    n = len(filas)
    print("=" * 60)
    print("EXPORTACIÓN PARA LA APP (HedonicValuation)")
    print("=" * 60)
    print("Archivo:            %s" % out_path)
    print("Candidatos casa/depto:                %d" % total_candidatos)
    print("Excluidas (colonia NO confiable):     %d" % excluidas_colonia)
    if excluidas_null:
        print("Excluidas (area/precio/banos NULL):   %d" % excluidas_null)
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

        # Efecto de la normalización: nº de colonias distintas y las más pobladas.
        from collections import Counter
        conteo = Counter(f["colonia"] for f in filas)
        print("\nColonias canónicas distintas en el CSV: %d" % len(conteo))
        print("Top colonias por n (post-normalización):")
        for col, c in conteo.most_common(8):
            print("   %3d  %s" % (c, col))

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


# ── B4: POST del inventario al endpoint /ingest/v1 (cierre del lazo) ───────────
# El scraping semanal manda TODO el inventario en un lote 'snapshot' por operación;
# el endpoint hace UPSERT por hash_dedupe y marca activo=false lo que ya no vino.
# Se manda todo en UNA petición por operación (modo snapshot no admite chunking:
# partir el lote desactivaría anuncios que llegan en el siguiente chunk).

def _fila_a_item(r, catalogo, es_renta: bool):
    """Construye el item del contrato v1 desde una fila de `listings`."""
    url = (r["url_fuente"] or "").strip()
    monto = r["precio"]
    if not url or monto is None or monto <= 0:
        return None
    norm = normalizar_colonia(r["colonia"], catalogo)
    item = {
        "fuente": (r["fuente"] or "desconocida"),
        "url": url,
        "hash_dedupe": r["hash_dedup"],
        "tipo": r["tipo"],
        "area_m2": r["area_construida"],
        "area_lote_m2": r["area_lote"],
        "banos": r["banos"],
        "colonia_canonica": norm["colonia"],          # "Otras (sin normalizar)" si no confiable
        "colonia_confiable": bool(norm["confiable"]),  # el inventario incluye TODO, con el flag honesto
        "zona": sanear_texto(r["zona"]),
        "descripcion": sanear_texto(r["descripcion_corta"]),
        # Primera corrida que vio el anuncio. `fecha_scraping` nunca se actualiza
        # (el insert es OR IGNORE sobre hash_dedup UNIQUE), así que es la fecha
        # de primera vista, no la de la última corrida. Es lo que permite a la
        # app calcular días en mercado en vez de guardar un entero congelado.
        "fecha_primera_vista": r["fecha_scraping"],
    }
    if es_renta:
        item["renta_mensual"] = float(monto)
    else:
        item["precio"] = float(monto)
    return item


def _post_json(url: str, payload: dict, token: str):
    data = json.dumps(payload).encode("utf-8")
    headers = {"Content-Type": "application/json"}
    if token:
        headers["Authorization"] = "Bearer %s" % token
    req = urllib.request.Request(url, data=data, headers=headers, method="POST")
    with urllib.request.urlopen(req, timeout=120) as resp:
        return json.loads(resp.read().decode("utf-8"))


def post_ingest(db_path: str, base_url: str, token: str, modo: str, dry_run: bool) -> None:
    if not os.path.exists(db_path):
        raise SystemExit("❌ No existe la DB '%s'." % db_path)
    conn = sqlite3.connect(db_path)
    conn.row_factory = sqlite3.Row
    filas = conn.execute("SELECT * FROM listings").fetchall()
    conn.close()

    catalogo = cargar_catalogo()
    anuncios, rentas, descartadas = [], [], 0
    for r in filas:
        es_renta = (r["operacion"] or "venta") == "renta"
        item = _fila_a_item(r, catalogo, es_renta)
        if item is None:
            descartadas += 1
            continue
        (rentas if es_renta else anuncios).append(item)

    base = base_url.rstrip("/")
    print("=" * 60)
    print("POST INGEST v1  (modo=%s)  ->  %s" % (modo, base))
    print("=" * 60)
    print("Anuncios (venta): %d | Rentas: %d | Descartadas (sin url/precio): %d"
          % (len(anuncios), len(rentas), descartadas))

    if dry_run:
        print("\n--dry-run: no se envía nada. Ejemplo de anuncio:")
        if anuncios:
            print(json.dumps(anuncios[0], ensure_ascii=False, indent=2))
        return

    if not token:
        print("⚠️  Sin INGEST_TOKEN: el endpoint lo rechazará si el servidor lo exige.")

    for tabla, items in (("anuncios", anuncios), ("rentas", rentas)):
        if not items:
            continue
        endpoint = "%s/ingest/v1/%s" % (base, tabla)
        payload = {"modo": modo, tabla: items}
        try:
            res = _post_json(endpoint, payload, token)
            print("✅ %s -> %s" % (endpoint, json.dumps(res, ensure_ascii=False)))
        except urllib.error.HTTPError as e:
            cuerpo = e.read().decode("utf-8", "replace")
            print("❌ %s -> HTTP %d: %s" % (endpoint, e.code, cuerpo))
        except urllib.error.URLError as e:
            print("❌ %s -> no se pudo conectar: %s" % (endpoint, e.reason))
    print("=" * 60)


def _reporte_normalizacion(db_path: str) -> None:
    """Corre la normalización sobre TODA la base y muestra cobertura + crudas sin match."""
    if not os.path.exists(db_path):
        raise SystemExit("❌ No existe la DB '%s'." % db_path)
    conn = sqlite3.connect(db_path)
    try:
        # Todas las colonias crudas de casa/departamento (lo que se intentaría exportar).
        crudas = [r[0] for r in conn.execute(
            "SELECT colonia FROM listings WHERE tipo IN ('casa','departamento')")]
    finally:
        conn.close()
    print(reporte_normalizacion(crudas, catalogo=cargar_catalogo(), top=20))


def main() -> None:
    p = argparse.ArgumentParser(description="Exporta CSV con el schema que importa la app")
    p.add_argument("--db", default=DEFAULT_DB)
    p.add_argument("--out", default=DEFAULT_OUT)
    p.add_argument("--reporte-normalizacion", action="store_true",
                   help="Solo imprime el reporte de normalización de colonia (no exporta).")
    p.add_argument("--post-ingest", action="store_true",
                   help="POST del inventario a /ingest/v1 (cierra el lazo con Supabase).")
    p.add_argument("--endpoint", default=os.environ.get("INGEST_URL", "http://localhost:3001"),
                   help="Base del endpoint (env INGEST_URL). Default http://localhost:3001")
    p.add_argument("--token", default=os.environ.get("INGEST_TOKEN", ""),
                   help="Bearer token del ingest (env INGEST_TOKEN).")
    p.add_argument("--modo", choices=["snapshot", "append"], default="snapshot",
                   help="snapshot (default) = ingest diferencial; append = solo upsert.")
    p.add_argument("--dry-run", action="store_true",
                   help="Con --post-ingest: arma el lote y muestra un ejemplo, sin enviar.")
    args = p.parse_args()
    if args.reporte_normalizacion:
        _reporte_normalizacion(args.db)
        return
    if args.post_ingest:
        post_ingest(args.db, args.endpoint, args.token, args.modo, args.dry_run)
        return
    exportar(args.db, args.out)


if __name__ == "__main__":
    main()
