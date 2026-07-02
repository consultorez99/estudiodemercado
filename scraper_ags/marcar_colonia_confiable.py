"""
marcar_colonia_confiable.py — Marca qué colonias son reales vs. fallback de geocoding.

Agrega (si no existe) la columna `colonia_confiable` a la tabla `listings`:
    1 = colonia real
    0 = fallback genérico de geocoding (o NULL)

Algunos portales (Lamudi) ponen una "zona postal" genérica como colonia cuando no
resuelven la real: ej. 'Centro SCT Aguascalientes', 'Ciudad de Aguascalientes'.
Esas no son colonias y sesgarían la variable categórica del modelo; se marcan con 0.

Es idempotente y reutilizable: córrelo después de cada scrape.
No modifica init_db.py ni base_scraper.py.

Uso:
    python marcar_colonia_confiable.py [--db listings_ags.db]
"""
import argparse
import os
import sqlite3

DEFAULT_DB = os.path.join(os.path.dirname(os.path.abspath(__file__)), "listings_ags.db")

# Valores que NO son colonias reales sino fallbacks de geocoding.
FALLBACKS = {
    "Centro SCT Aguascalientes",
    "Ciudad de Aguascalientes",
    "Aguascalientes",
    "Ags",
    "Ags.",
}


def main():
    p = argparse.ArgumentParser(description="Marca colonia_confiable en la DB")
    p.add_argument("--db", default=DEFAULT_DB)
    args = p.parse_args()

    conn = sqlite3.connect(args.db)
    cols = {r[1] for r in conn.execute("PRAGMA table_info(listings)")}
    if "colonia_confiable" not in cols:
        conn.execute("ALTER TABLE listings ADD COLUMN colonia_confiable INTEGER DEFAULT 1")
        print("✅ Columna 'colonia_confiable' agregada.")
    else:
        print("Columna 'colonia_confiable' ya existía.")

    marcadores = ",".join("?" for _ in FALLBACKS)
    # 0 si es fallback o NULL; 1 en cualquier otro caso.
    conn.execute(
        "UPDATE listings SET colonia_confiable = "
        "CASE WHEN colonia IS NULL OR colonia IN (%s) THEN 0 ELSE 1 END" % marcadores,
        tuple(FALLBACKS),
    )
    conn.commit()

    n1 = conn.execute("SELECT COUNT(*) FROM listings WHERE colonia_confiable=1").fetchone()[0]
    n0 = conn.execute("SELECT COUNT(*) FROM listings WHERE colonia_confiable=0").fetchone()[0]
    print("colonia_confiable=1 (real):     %d" % n1)
    print("colonia_confiable=0 (fallback): %d" % n0)
    print("\nDetalle de las marcadas como 0:")
    for r in conn.execute("""SELECT fuente, colonia, COUNT(*) FROM listings
        WHERE colonia_confiable=0 GROUP BY fuente, colonia ORDER BY COUNT(*) DESC"""):
        print("   %-12s | %-30s | %d" % (r[0], r[1] if r[1] else "(NULL)", r[2]))
    conn.close()


if __name__ == "__main__":
    main()
