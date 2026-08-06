"""
geojson_a_shapefile.py — Convierte el GeoJSON que exporta la app a un
shapefile (.shp) empaquetado en ZIP, para quien exige ese formato.

Por qué no lo hace el navegador: un shapefile no es un archivo sino cuatro
(.shp geometría, .shx índice, .dbf atributos, .prj sistema de coordenadas), y
el .dbf trunca los nombres de campo a 10 caracteres — si dos campos colapsan al
mismo nombre, los datos se pierden en silencio. Aquí el mapeo de nombres es
explícito (MAPEO_CAMPOS) para que eso no pase.

El GeoJSON sigue siendo el artefacto principal: un solo archivo, sin límite de
nombres, y QGIS/ArcGIS lo abren igual. Esto es solo el puente al formato viejo.

Uso
    python geojson_a_shapefile.py Estudio_Mercado_Ags_zonas_2026-08-06.geojson
    python geojson_a_shapefile.py entrada.geojson -o salida.zip

Requiere pyshp:  pip install pyshp
"""

import argparse
import json
import os
import sys
import zipfile
from typing import Dict, List, Tuple

# WKT de EPSG:4326 (WGS84) — sin .prj, QGIS pregunta el sistema de referencia
# al abrir y ArcGIS lo asume desconocido.
PRJ_WGS84 = (
    'GEOGCS["GCS_WGS_1984",DATUM["D_WGS_1984",SPHEROID["WGS_1984",6378137.0,298.257223563]],'
    'PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]]'
)

# propiedad del GeoJSON -> (nombre DBF <=10 chars, tipo, largo, decimales)
MAPEO_CAMPOS: List[Tuple[str, Tuple[str, str, int, int]]] = [
    ("llave", ("LLAVE", "C", 80, 0)),
    ("colonia", ("COLONIA", "C", 60, 0)),
    ("municipio", ("MUNICIPIO", "C", 40, 0)),
    ("zona_confiable", ("ZONA_CONF", "N", 1, 0)),
    ("n_anuncios", ("N_ANUNCIOS", "N", 9, 0)),
    ("n_venta", ("N_VENTA", "N", 9, 0)),
    ("n_renta", ("N_RENTA", "N", 9, 0)),
    ("precio_promedio", ("PRECIO_PRM", "N", 18, 2)),
    ("precio_mediana", ("PRECIO_MED", "N", 18, 2)),
    ("m2_promedio", ("M2_PRM", "N", 12, 1)),
    ("m2_mediana", ("M2_MED", "N", 12, 1)),
    ("precio_m2_promedio", ("PM2_PRM", "N", 14, 2)),
    ("precio_m2_mediana", ("PM2_MED", "N", 14, 2)),
    ("dias_mercado_mediana", ("DIAS_MED", "N", 9, 0)),
    ("precision_geo", ("PRECIS_GEO", "C", 20, 0)),
    ("metodo_geo", ("METODO_GEO", "C", 20, 0)),
    ("fuente_geo", ("FUENTE_GEO", "C", 20, 0)),
    ("asentamiento_geo", ("ASENT_GEO", "C", 60, 0)),
    ("n_establec_geo", ("N_ESTAB", "N", 9, 0)),
    ("dispersion_m", ("DISPERS_M", "N", 9, 0)),
]


def convertir(ruta_geojson: str, ruta_zip: str) -> None:
    try:
        import shapefile  # pyshp
    except ImportError:
        sys.exit("Falta pyshp. Instálalo con:  pip install pyshp")

    with open(ruta_geojson, encoding="utf-8") as f:
        geo = json.load(f)
    features = geo.get("features", [])
    if not features:
        sys.exit(f"{ruta_geojson} no tiene features: nada que convertir.")

    nombres_dbf = [campo[1][0] for campo in MAPEO_CAMPOS]
    if len(set(nombres_dbf)) != len(nombres_dbf):
        sys.exit("MAPEO_CAMPOS tiene nombres DBF repetidos: se perderían columnas.")

    base = os.path.splitext(ruta_zip)[0]
    nombre_capa = os.path.basename(base)
    # pyshp escribe los .dbf en utf-8 si se lo pides; el .cpg se lo avisa al SIG.
    escritor = shapefile.Writer(base, shapeType=shapefile.POINT, encoding="utf-8")
    for _, (nombre, tipo, largo, decimales) in MAPEO_CAMPOS:
        escritor.field(nombre, tipo, largo, decimales)

    for feature in features:
        coords = (feature.get("geometry") or {}).get("coordinates")
        if not coords or len(coords) < 2:
            continue
        props: Dict = feature.get("properties") or {}
        escritor.point(float(coords[0]), float(coords[1]))
        escritor.record(*[props.get(origen) for origen, _ in MAPEO_CAMPOS])
    escritor.close()

    with open(base + ".prj", "w", encoding="utf-8") as f:
        f.write(PRJ_WGS84)
    with open(base + ".cpg", "w", encoding="utf-8") as f:
        f.write("UTF-8")

    # Las zonas que se quedaron sin geometría viajan en el ZIP: si alguien abre
    # el shapefile sin leer nada más, debe poder ver qué NO está en el mapa.
    faltantes = (geo.get("metadata") or {}).get("zonas_sin_centroide") or []
    ruta_faltantes = base + "_zonas_sin_centroide.csv"
    with open(ruta_faltantes, "w", encoding="utf-8") as f:
        f.write("colonia,municipio,n_anuncios,motivo\n")
        for z in faltantes:
            colonia = str(z.get("colonia", "")).replace('"', '""')
            f.write(f'"{colonia}","{z.get("municipio","")}",{z.get("n_anuncios",0)},{z.get("motivo","")}\n')

    partes = [base + ext for ext in (".shp", ".shx", ".dbf", ".prj", ".cpg")] + [ruta_faltantes]
    with zipfile.ZipFile(ruta_zip, "w", zipfile.ZIP_DEFLATED) as z:
        for parte in partes:
            z.write(parte, os.path.basename(parte))
    for parte in partes:
        os.remove(parte)

    print(f"{len(features)} zonas → {ruta_zip}")
    print(f"  capa: {nombre_capa} (EPSG:4326 / WGS84, atributos en UTF-8)")
    if faltantes:
        total = sum(int(z.get("n_anuncios") or 0) for z in faltantes)
        print(f"  {len(faltantes)} zonas sin centroide ({total} anuncios) NO están en el shapefile;")
        print(f"  van listadas en {os.path.basename(ruta_faltantes)} dentro del ZIP.")


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("geojson", help="archivo exportado desde la app")
    ap.add_argument("-o", "--salida", help="ZIP de salida (por defecto, junto al GeoJSON)")
    args = ap.parse_args()

    salida = args.salida or os.path.splitext(args.geojson)[0] + "_shp.zip"
    convertir(args.geojson, salida)


if __name__ == "__main__":
    main()
