"""
init_db.py — Inicializa la base de datos SQLite `listings_ags.db`.

Crea la tabla `listings` con todos los campos que consume el modelo de
predicción de precios (regresión hedónica + Random Forest) y los índices
necesarios para deduplicación y consultas por colonia/fecha.

Uso:
    python init_db.py                 # crea listings_ags.db junto a este script
    python init_db.py --db otra.db    # ruta alterna
    python init_db.py --reset         # ELIMINA y recrea la tabla (pide confirmación)

Es idempotente: correrlo de nuevo sobre una DB existente no borra datos
(salvo --reset). Compatible con Python 3.9+.
"""

import argparse
import os
import sqlite3
import sys

# Ruta por defecto: el archivo .db vive junto a este script.
DEFAULT_DB = os.path.join(os.path.dirname(os.path.abspath(__file__)), "listings_ags.db")

SCHEMA = """
CREATE TABLE IF NOT EXISTS listings (
    id                INTEGER PRIMARY KEY AUTOINCREMENT,

    -- ── Variables que consume el modelo hedónico / Random Forest ──
    precio            REAL,        -- precio_listado en MXN
    area_construida   REAL,        -- m² construidos
    edad_anios        INTEGER,     -- edad de la propiedad en años
    pisos             INTEGER,     -- número de pisos/niveles
    banos             INTEGER,     -- número de baños
    area_lote         REAL,        -- m² de terreno/lote
    colonia           TEXT,        -- categórica (NO distancia al centro)
    zona              TEXT,        -- zona/municipio si el portal la entrega aparte
    tipo              TEXT,        -- casa / departamento / terreno
    operacion         TEXT,        -- venta / renta

    -- ── Metadatos de scraping ──
    descripcion_corta TEXT,        -- texto breve del anuncio (contexto)
    url_fuente        TEXT NOT NULL,
    fuente            TEXT NOT NULL,    -- inmuebles24 / lamudi / vivanuncios / propiedades_com
    anio_scraping     INTEGER,          -- para calibración temporal del modelo
    fecha_scraping    TEXT NOT NULL,    -- timestamp ISO-8601 del momento de captura
    hash_dedup        TEXT NOT NULL UNIQUE,  -- MD5(url_fuente) para evitar duplicados
    created_at        TEXT DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_colonia        ON listings(colonia);
CREATE INDEX IF NOT EXISTS idx_fecha_scraping ON listings(fecha_scraping);
CREATE INDEX IF NOT EXISTS idx_url_fuente     ON listings(url_fuente);
CREATE UNIQUE INDEX IF NOT EXISTS idx_hash_dedup ON listings(hash_dedup);
"""

# Columnas esperadas por la app (para validar que el schema no se quedó atrás).
EXPECTED_COLUMNS = {
    "precio", "area_construida", "edad_anios", "pisos", "banos", "area_lote",
    "colonia", "zona", "tipo", "operacion", "descripcion_corta", "url_fuente",
    "fuente", "anio_scraping", "fecha_scraping", "hash_dedup",
}


def init_db(db_path: str = DEFAULT_DB, reset: bool = False) -> None:
    """Crea (o recrea con reset) la base de datos y reporta el estado."""
    if reset and os.path.exists(db_path):
        resp = input(
            "⚠️  --reset eliminará la tabla `listings` en '%s' y TODOS sus datos.\n"
            "Escribe 'BORRAR' para confirmar: " % db_path
        )
        if resp.strip() != "BORRAR":
            print("Cancelado. No se modificó nada.")
            return

    conn = sqlite3.connect(db_path)
    try:
        cur = conn.cursor()
        if reset:
            cur.execute("DROP TABLE IF EXISTS listings;")
        cur.executescript(SCHEMA)
        conn.commit()

        # Validación: confirmar que las columnas esperadas existen.
        cur.execute("PRAGMA table_info(listings);")
        cols = {row[1] for row in cur.fetchall()}
        faltantes = EXPECTED_COLUMNS - cols
        if faltantes:
            print("❌ Faltan columnas en la tabla: %s" % sorted(faltantes))
            sys.exit(1)

        cur.execute("SELECT COUNT(*) FROM listings;")
        n = cur.fetchone()[0]
        print("✅ Base de datos lista: %s" % db_path)
        print("   Tabla `listings` con %d columnas y %d filas existentes." % (len(cols), n))
        print("   Índices: colonia, fecha_scraping, url_fuente, hash_dedup (UNIQUE).")
    finally:
        conn.close()


def main() -> None:
    p = argparse.ArgumentParser(description="Inicializa la DB listings_ags.db")
    p.add_argument("--db", default=DEFAULT_DB, help="Ruta del archivo SQLite (default: %s)" % DEFAULT_DB)
    p.add_argument("--reset", action="store_true", help="Elimina y recrea la tabla (pide confirmación)")
    args = p.parse_args()
    init_db(args.db, args.reset)


if __name__ == "__main__":
    main()
