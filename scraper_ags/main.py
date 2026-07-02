"""
main.py — Orquestador de los scrapers de portales inmobiliarios (Aguascalientes).

Corre los scrapers en SECUENCIA (no en paralelo, para no disparar bloqueos) y
al terminar imprime un resumen de nuevos / skips / errores por portal.

Ejemplos:
    python main.py
    python main.py --portales lamudi
    python main.py --portales lamudi inmuebles24 --limite 200
    python main.py --solo-nuevos
    python main.py --operacion renta

Requiere haber corrido antes:  python init_db.py
"""

import argparse
import sqlite3
import sys
from datetime import datetime, timedelta, timezone

from base_scraper import DEFAULT_DB, LOGGER
from scraper_lamudi import LamudiScraper
from scraper_inmuebles24 import Inmuebles24Scraper
from scraper_vivanuncios import VivanunciosScraper
from scraper_propiedades import PropiedadesScraper

# Mapea el nombre de portal (CLI) -> (clase, etiqueta en la columna `fuente`).
PORTALES = {
    "lamudi":       (LamudiScraper,       "lamudi"),
    "inmuebles24":  (Inmuebles24Scraper,  "inmuebles24"),
    "vivanuncios":  (VivanunciosScraper,  "vivanuncios"),
    "propiedades":  (PropiedadesScraper,  "propiedades_com"),
}


def _ultima_captura(db_path: str, fuente: str):
    """Devuelve el datetime de la última fecha_scraping de `fuente`, o None."""
    try:
        conn = sqlite3.connect(db_path)
        row = conn.execute(
            "SELECT MAX(fecha_scraping) FROM listings WHERE fuente = ?", (fuente,)
        ).fetchone()
        conn.close()
    except sqlite3.Error:
        return None
    if not row or not row[0]:
        return None
    try:
        return datetime.fromisoformat(row[0])
    except ValueError:
        return None


def _cambios_en_24h(db_path: str, fuente: str) -> bool:
    ultima = _ultima_captura(db_path, fuente)
    if ultima is None:
        return False  # nunca capturado => NO se salta (hay que correrlo)
    ahora = datetime.now(timezone.utc).astimezone()
    if ultima.tzinfo is None:
        ahora = ahora.replace(tzinfo=None)
    return (ahora - ultima) < timedelta(hours=24)


def main(argv=None) -> int:
    p = argparse.ArgumentParser(description="Orquestador de scrapers inmobiliarios AGS")
    p.add_argument("--portales", nargs="+", default=list(PORTALES.keys()),
                   help="Portales a correr, separados por espacio o coma "
                        "(default: todos). Opciones: " + ", ".join(PORTALES.keys()))
    p.add_argument("--limite", type=int, default=500,
                   help="Máximo de listings por portal (default: 500)")
    p.add_argument("--operacion", choices=["venta", "renta"], default="venta",
                   help="Tipo de operación a scrapear (default: venta)")
    p.add_argument("--solo-nuevos", action="store_true",
                   help="Salta portales con capturas en las últimas 24h")
    p.add_argument("--db", default=DEFAULT_DB, help="Ruta del archivo SQLite")
    args = p.parse_args(argv)

    # Aceptar "--portales a,b" y "--portales a b"; validar contra PORTALES.
    portales = []
    for tok in args.portales:
        portales.extend(x.strip() for x in tok.split(",") if x.strip())
    invalidos = [x for x in portales if x not in PORTALES]
    if invalidos:
        p.error("portales inválidos: %s. Opciones: %s"
                % (", ".join(invalidos), ", ".join(PORTALES.keys())))

    resumen_global = {}
    saltados = []

    for nombre in portales:
        clase, fuente = PORTALES[nombre]

        if args.solo_nuevos and _cambios_en_24h(args.db, fuente):
            ultima = _ultima_captura(args.db, fuente)
            LOGGER.info("[%s] --solo-nuevos: saltado (última captura %s).", nombre, ultima)
            saltados.append(nombre)
            continue

        LOGGER.info(">>> Corriendo portal: %s", nombre)
        try:
            scraper = clase(db_path=args.db, limite=args.limite, operacion=args.operacion)
            resumen = scraper.run()
        except Exception as e:  # un portal nunca debe tumbar a los demás
            LOGGER.error("[%s] Falló por completo: %s", nombre, e)
            resumen = {"nuevos": 0, "skips": 0, "errores": 1, "fatal": str(e)}
        resumen_global[nombre] = resumen

    _imprimir_resumen(resumen_global, saltados, args)
    return 0


def _imprimir_resumen(resumen_global, saltados, args) -> None:
    print("\n" + "=" * 64)
    print("RESUMEN DEL RUN  (operación=%s, límite=%d/portal)" % (args.operacion, args.limite))
    print("=" * 64)
    print("%-14s %8s %8s %9s   %s" % ("PORTAL", "NUEVOS", "SKIPS", "ERRORES", "NOTA"))
    print("-" * 64)
    tot_n = tot_s = tot_e = 0
    for nombre, r in resumen_global.items():
        nota = ""
        if r.get("blocked"):
            nota = "🔴 bloqueado (ver docstring del scraper)"
        elif r.get("fatal"):
            nota = "💥 %s" % r["fatal"][:30]
        tot_n += r.get("nuevos", 0)
        tot_s += r.get("skips", 0)
        tot_e += r.get("errores", 0)
        print("%-14s %8d %8d %9d   %s" % (
            nombre, r.get("nuevos", 0), r.get("skips", 0), r.get("errores", 0), nota))
    print("-" * 64)
    print("%-14s %8d %8d %9d" % ("TOTAL", tot_n, tot_s, tot_e))
    if saltados:
        print("Saltados por --solo-nuevos: %s" % ", ".join(saltados))
    print("=" * 64)


if __name__ == "__main__":
    sys.exit(main())
