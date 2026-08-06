"""
geocodificar_colonias.py — Asigna a cada zona canónica (colonia|municipio) un
punto representativo real, para poder exportar el estudio a un SIG.

Por qué existe
--------------
El mapa anterior se quitó del dashboard porque las coordenadas eran inventadas
(commit eb2b6ff). Los anuncios NO traen lat/lon y la base del scraper tampoco
tiene código postal, así que la única llave geográfica disponible es el nombre
de la colonia. Este script la resuelve contra una fuente oficial en vez de
adivinarla, y deja por escrito de dónde salió cada punto.

Fuente: DENUE (INEGI), entidad 01 = Aguascalientes.
    https://www.inegi.org.mx/contenidos/masiva/denue/denue_01_csv.zip
Es el directorio de unidades económicas del país: cada establecimiento trae
lat/lon medidas en campo Y el nombre del asentamiento (colonia) donde está. El
centroide de una colonia se calcula como la MEDIANA de las coordenadas de sus
establecimientos — robusta a un negocio mal geocodificado, a diferencia del
promedio. No es el centroide del polígono catastral (ese dato no es público a
nivel colonia); es un punto dentro de la colonia, y eso es lo que declara el
campo `precision`.

Se descartó OpenStreetMap como fuente primaria: se midió su cobertura contra
estas mismas zonas (Nominatim + volcado Overpass del estado) y solo resolvía
25% de las zonas / 38% de los anuncios, fallando justo en los fraccionamientos
grandes. DENUE llega a ~75% / ~84%.

Emparejamiento de nombres (conservador a propósito: es preferible dejar una
zona sin centroide que colocarla en la colonia equivocada)
    1. exacto            — normalizado idéntico.
    2. centro_municipal  — "<Municipio> Centro" / "Zona Centro" → el asenta-
                           miento CENTRO / ZONA CENTRO de ese municipio.
    3. fuzzy             — token_sort_ratio >= 88 (mismo umbral que
                           normalizador_colonia.py) para erratas: "Trojes de
                           Kristal" ↔ "TROJES DE CRISTAL".
    4. nucleo            — mismo conjunto de palabras DISTINTIVAS, ignorando
                           genéricos (Residencial, Fraccionamiento, Sección…):
                           "Residencial Arroyo El Molino" ↔ "ARROYO EL MOLINO".
    Reglas de corte: norte/sur/oriente/poniente deben coincidir ("Pulgas Pandas
    Sur" nunca cae en "Pulgas Pandas Norte"), y el match SIEMPRE ocurre dentro
    del mismo municipio — se probó permitir el estado completo y colocaba, por
    ejemplo, la "Santa Bárbara" de Aguascalientes en San Francisco de los Romo,
    a 25 km. Una zona sin match se queda sin centroide, no se aproxima.

Salida: ../src/utils/colonias_centroides.json — lo consume src/utils/geo.ts
para la exportación GeoJSON. Contiene TODOS los asentamientos del DENUE en el
estado (no solo las zonas ya vistas) más un alias por cada zona de la app que
necesitó fuzzy/nucleo: mapeo_zonas.json es una foto de lo capturado hasta hoy y
el DENUE es el universo, así que una colonia nueva en un workset futuro ya trae
centroide sin volver a correr esto. Las entradas con "fuente": "manual" NUNCA se
sobrescriben: ahí se corrigen a mano las zonas que la heurística no resuelve
(mismo patrón que overrides_zonas.json).

Uso
    python geocodificar_colonias.py                # usa el DENUE ya cacheado
    python geocodificar_colonias.py --descargar    # refresca el DENUE (6.8 MB)
    python geocodificar_colonias.py --reporte      # no escribe: solo cobertura

Entrada: ../data/mapeo_zonas.json (se genera con `npm run mapeo:zonas`), que es
la lista de zonas canónicas tal como las produce el parser de la app.
Compatible con Python 3.9+.
"""

import argparse
import csv
import io
import json
import math
import os
import re
import statistics
import sys
import unicodedata
import zipfile
from collections import defaultdict
from datetime import date
from typing import Dict, List, Optional, Sequence, Set, Tuple

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
RAIZ = os.path.dirname(BASE_DIR)
ENTRADA_ZONAS = os.path.join(RAIZ, "data", "mapeo_zonas.json")
SALIDA = os.path.join(RAIZ, "src", "utils", "colonias_centroides.json")
CACHE_DENUE = os.path.join(BASE_DIR, "cache", "denue_01_csv.zip")
URL_DENUE = "https://www.inegi.org.mx/contenidos/masiva/denue/denue_01_csv.zip"

UMBRAL_FUZZY = 88  # igual que normalizador_colonia.py
MIN_ESTABLECIMIENTOS = 3  # abajo de esto el punto se marca 'aproximada'
RADIO_OUTLIER_KM = 5.0  # un establecimiento a >5 km de la mediana no es de la colonia

try:
    from rapidfuzz import fuzz

    def _token_sort_ratio(a: str, b: str) -> float:
        return fuzz.token_sort_ratio(a, b)

except ImportError:  # red de seguridad si falta rapidfuzz
    import difflib

    def _token_sort_ratio(a: str, b: str) -> float:
        ta, tb = " ".join(sorted(a.split())), " ".join(sorted(b.split()))
        return difflib.SequenceMatcher(None, ta, tb).ratio() * 100


# ── Normalización de nombres ──────────────────────────────────────────────────
# Prefijos de tipo de asentamiento; misma lista que normalizador_colonia.py.
_PREFIJO = re.compile(
    r"^(?:fraccionamiento|fracc\.?|condominio residencial|condominio|privada|"
    r"barrio|ejido|pueblo|colonia|col\.?)\s+"
)
_STOP = {"de", "del", "la", "el", "los", "las", "y", "a", "en"}
# Palabras que describen el TIPO de desarrollo, no lo identifican. Deliberada-
# mente corta: 'Villas', 'Campestre', 'Lomas', 'Real' o 'Torre' SÍ forman parte
# de nombres propios distintos entre sí ("Real del Molino" ≠ "Villas del
# Molino") y meterlas aquí produce falsos positivos.
_GENERICAS = {
    "residencial", "fraccionamiento", "fracc", "condominio", "conjunto",
    "habitacional", "unidad", "privada", "zona", "colonia", "seccion",
    "subdivision", "ampliacion", "infonavit", "fovissste", "etapa",
}
_DIRECCIONES = {"norte", "sur", "oriente", "poniente", "ote", "pte"}
_ORDINAL = re.compile(r"^\d+[a-z]{0,2}$")  # "1a", "2da", "3" — sección, se ignora

# El nombre oficial del municipio es "…de los Romo"; el scraper y la app usan
# "…de los Romos". Sin este alias las 3 zonas de ahí quedarían sin centroide.
_ALIAS_MUNICIPIO = {"san francisco de los romos": "san francisco de los romo"}


def plegar(texto: Optional[str]) -> str:
    """Minúsculas sin acentos ni puntuación, sin prefijo de tipo de asentamiento."""
    s = unicodedata.normalize("NFD", texto or "").encode("ascii", "ignore").decode()
    s = re.sub(r"[^a-z0-9 ]", " ", s.lower())
    s = re.sub(r"\s+", " ", s).strip()
    return _PREFIJO.sub("", s).strip()


def plegar_municipio(texto: Optional[str]) -> str:
    s = plegar(texto)
    return _ALIAS_MUNICIPIO.get(s, s)


def _partes(nombre: str) -> Tuple[Set[str], Set[str]]:
    """(palabras distintivas, palabras de rumbo) de un nombre ya plegado."""
    tokens = [t for t in nombre.split() if t not in _STOP and not _ORDINAL.match(t)]
    distintivas = {t for t in tokens if t not in _GENERICAS and t not in _DIRECCIONES and len(t) >= 4}
    rumbos = {t for t in tokens if t in _DIRECCIONES}
    return distintivas, rumbos


def emparejar(zona: str, asentamiento: str) -> Tuple[Optional[str], float]:
    """Método de match y score entre dos nombres plegados, o (None, score)."""
    if zona == asentamiento:
        return "exacto", 100.0
    dist_z, rumbo_z = _partes(zona)
    dist_a, rumbo_a = _partes(asentamiento)
    if rumbo_z != rumbo_a:  # Norte y Sur son colonias distintas, no erratas
        return None, 0.0
    score = _token_sort_ratio(zona, asentamiento)
    if score >= UMBRAL_FUZZY:
        return "fuzzy", score
    if dist_z and dist_z == dist_a:
        return "nucleo", max(score, float(UMBRAL_FUZZY))
    return None, score


# ── Geometría ─────────────────────────────────────────────────────────────────
def _metros_entre(a: Tuple[float, float], b: Tuple[float, float]) -> float:
    """Distancia aproximada en metros (equirectangular; sobra a escala de colonia)."""
    lat_m = math.radians((a[0] + b[0]) / 2)
    dx = math.radians(b[1] - a[1]) * math.cos(lat_m)
    dy = math.radians(b[0] - a[0])
    return math.hypot(dx, dy) * 6371000


def centroide(puntos: Sequence[Tuple[float, float]]) -> Tuple[float, float, int, int]:
    """
    Mediana de lat/lon, descartando establecimientos a más de RADIO_OUTLIER_KM.
    Devuelve (lat, lon, n_usados, dispersion_m) — la dispersión es la mediana de
    distancias al centroide: sirve para saber qué tan grande/dispersa es la zona.
    """
    lat0 = statistics.median(p[0] for p in puntos)
    lon0 = statistics.median(p[1] for p in puntos)
    limpios = [p for p in puntos if _metros_entre((lat0, lon0), p) <= RADIO_OUTLIER_KM * 1000]
    if not limpios:
        limpios = list(puntos)
    lat = statistics.median(p[0] for p in limpios)
    lon = statistics.median(p[1] for p in limpios)
    dispersion = statistics.median(_metros_entre((lat, lon), p) for p in limpios)
    return round(lat, 6), round(lon, 6), len(limpios), round(dispersion)


# ── DENUE ─────────────────────────────────────────────────────────────────────
def descargar_denue(destino: str) -> None:
    import requests  # solo se necesita al descargar

    os.makedirs(os.path.dirname(destino), exist_ok=True)
    print(f"Descargando DENUE 01 de INEGI…\n  {URL_DENUE}")
    r = requests.get(URL_DENUE, timeout=300, headers={"User-Agent": "estudio-de-mercado-ags/1.0"})
    r.raise_for_status()
    with open(destino, "wb") as f:
        f.write(r.content)
    print(f"  {len(r.content) / 1e6:.1f} MB → {os.path.relpath(destino, RAIZ)}")


def leer_denue(zip_path: str) -> Dict[Tuple[str, str], Dict]:
    """
    {(asentamiento_plegado, municipio_plegado): {nombre, municipio, puntos[]}}
    El CSV del DENUE viene en latin-1, no UTF-8.
    """
    asentamientos: Dict[Tuple[str, str], Dict] = {}
    with zipfile.ZipFile(zip_path) as z:
        nombre_csv = next(n for n in z.namelist() if n.endswith(".csv") and "conjunto_de_datos" in n)
        with z.open(nombre_csv) as raw:
            for fila in csv.DictReader(io.TextIOWrapper(raw, encoding="latin-1")):
                asent, muni = fila.get("nomb_asent"), fila.get("municipio")
                if not asent or not muni:
                    continue
                try:
                    punto = (float(fila["latitud"]), float(fila["longitud"]))
                except (TypeError, ValueError, KeyError):
                    continue
                llave = (plegar(asent), plegar_municipio(muni))
                entrada = asentamientos.get(llave)
                if entrada is None:
                    entrada = {"nombre": asent.strip(), "municipio": muni.strip(), "puntos": []}
                    asentamientos[llave] = entrada
                entrada["puntos"].append(punto)
    return asentamientos


# ── Zonas de la app ───────────────────────────────────────────────────────────
def leer_zonas(path: str) -> Dict[str, Dict]:
    """
    Zonas del mapeo con su volumen de anuncios. Se geocodifican TODAS las que
    tengan llave, incluidas las que el parser marcó no confiables: el flag
    depende del workset (una misma colonia puede venir confiable en un estudio y
    no en otro) y tener el centroide de más no cuesta nada — quien decide si la
    zona sale al mapa es la app al exportar, no este catálogo.
    """
    with open(path, encoding="utf-8") as f:
        filas = json.load(f)
    zonas: Dict[str, Dict] = {}
    for fila in filas:
        if not fila.get("llave"):
            continue
        z = zonas.setdefault(
            fila["llave"],
            {"colonia": fila["colonia"], "municipio": fila["municipio"], "n": 0},
        )
        z["n"] += int(fila.get("n") or 0)
    return zonas


def resolver(zona: Dict, por_municipio: Dict[str, List]) -> Optional[Dict]:
    """Mejor asentamiento del DENUE para una zona, dentro de su municipio, o None."""
    colonia = plegar(zona["colonia"])
    municipio = plegar_municipio(zona["municipio"])
    candidatos = por_municipio.get(municipio, [])

    # "Jesús María Centro" / "Zona Centro" no son nombres propios: el DENUE los
    # registra como CENTRO o ZONA CENTRO dentro del municipio.
    if colonia in (f"{municipio} centro", "zona centro", "centro"):
        for plegado, datos in candidatos:
            if plegado in ("zona centro", "centro"):
                return {"metodo": "centro_municipal", "score": 95.0, "datos": datos}

    elegido = None
    for plegado, datos in candidatos:
        metodo, score = emparejar(colonia, plegado)
        if not metodo:
            continue
        # A igual score gana el asentamiento con más establecimientos: es el que
        # tiene el centroide mejor sustentado.
        if elegido is None or (score, len(datos["puntos"])) > (
            elegido["score"], len(elegido["datos"]["puntos"])
        ):
            elegido = {"metodo": metodo, "score": score, "datos": datos}
    return elegido


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--zonas", default=ENTRADA_ZONAS, help="mapeo_zonas.json (npm run mapeo:zonas)")
    ap.add_argument("--salida", default=SALIDA)
    ap.add_argument("--denue", default=CACHE_DENUE, help="zip del DENUE en cache")
    ap.add_argument("--descargar", action="store_true", help="vuelve a bajar el DENUE aunque haya cache")
    ap.add_argument("--reporte", action="store_true", help="no escribe el catálogo: solo imprime cobertura")
    args = ap.parse_args()

    if not os.path.exists(args.zonas):
        sys.exit(f"Falta {args.zonas}. Genéralo con:  npm run mapeo:zonas")
    if args.descargar or not os.path.exists(args.denue):
        descargar_denue(args.denue)

    zonas = leer_zonas(args.zonas)
    asentamientos = leer_denue(args.denue)
    print(f"DENUE: {len(asentamientos)} asentamientos, "
          f"{sum(len(a['puntos']) for a in asentamientos.values())} establecimientos")
    print(f"Zonas a geocodificar: {len(zonas)}")

    por_municipio: Dict[str, List] = defaultdict(list)
    for (asent, muni), datos in asentamientos.items():
        por_municipio[muni].append((asent, datos))

    # Las entradas manuales del catálogo previo se respetan tal cual.
    previo = {}
    if os.path.exists(args.salida):
        with open(args.salida, encoding="utf-8") as f:
            previo = json.load(f).get("centroides", {})
    manuales = {k: v for k, v in previo.items() if v.get("fuente") == "manual"}

    centroides: Dict[str, Dict] = {}
    sin_centroide: List[Dict] = []
    anuncios_ok = anuncios_total = zonas_ok = 0

    # 1) TODOS los asentamientos del DENUE, con la llave que produciría el parser
    # de la app para ese nombre. Así una colonia que aparezca por primera vez en
    # un workset futuro ya tiene centroide sin volver a correr esto: la lista de
    # zonas conocidas (mapeo_zonas.json) es una foto, el DENUE es el universo.
    for (asent, muni), datos in asentamientos.items():
        llave = f"{asent}|{muni}"
        lat, lon, n_usados, dispersion = centroide(datos["puntos"])
        centroides[llave] = {
            "colonia": datos["nombre"].title(),
            "municipio": datos["municipio"],
            "lat": lat,
            "lon": lon,
            "precision": "colonia" if n_usados >= MIN_ESTABLECIMIENTOS else "aproximada",
            "metodo": "denue_directo",
            "fuente": "denue",
            "asentamiento_denue": datos["nombre"],
            "municipio_denue": datos["municipio"],
            "n_establecimientos": n_usados,
            "dispersion_m": dispersion,
        }

    # 2) Las zonas que la app ya produjo. Las que necesitaron fuzzy/nucleo tienen
    # una llave distinta a la del DENUE y se agregan como entrada propia; las que
    # coinciden exacto solo se re-etiquetan con el nombre que usa la app.
    for llave, zona in sorted(zonas.items(), key=lambda kv: -kv[1]["n"]):
        anuncios_total += zona["n"]
        if llave in manuales:
            centroides[llave] = manuales[llave]
            anuncios_ok += zona["n"]
            zonas_ok += 1
            continue

        hallazgo = resolver(zona, por_municipio)
        if not hallazgo:
            sin_centroide.append({
                "llave": llave, "colonia": zona["colonia"],
                "municipio": zona["municipio"], "anuncios": zona["n"],
            })
            continue

        datos = hallazgo["datos"]
        lat, lon, n_usados, dispersion = centroide(datos["puntos"])
        fiable = n_usados >= MIN_ESTABLECIMIENTOS
        centroides[llave] = {
            "colonia": zona["colonia"],
            "municipio": zona["municipio"],
            "lat": lat,
            "lon": lon,
            "precision": "colonia" if fiable else "aproximada",
            "metodo": hallazgo["metodo"],
            "fuente": "denue",
            "asentamiento_denue": datos["nombre"],
            "municipio_denue": datos["municipio"],
            "n_establecimientos": n_usados,
            "dispersion_m": dispersion,
        }
        anuncios_ok += zona["n"]
        zonas_ok += 1

    pct_zonas = zonas_ok / len(zonas) if zonas else 0
    pct_anuncios = anuncios_ok / anuncios_total if anuncios_total else 0
    print(f"\nCatálogo: {len(centroides)} centroides "
          f"({len(asentamientos)} asentamientos del DENUE + alias de las zonas de la app)")
    print(f"Zonas conocidas resueltas: {zonas_ok}/{len(zonas)} ({pct_zonas:.0%}), "
          f"{anuncios_ok}/{anuncios_total} anuncios ({pct_anuncios:.0%})")
    conteo: Dict[str, int] = defaultdict(int)
    for c in centroides.values():
        conteo[c.get("metodo", "manual")] += 1
    print("  por método: " + ", ".join(f"{k}={v}" for k, v in sorted(conteo.items())))
    aprox = sum(1 for c in centroides.values() if c.get("precision") == "aproximada")
    print(f"  precisión 'aproximada' (menos de {MIN_ESTABLECIMIENTOS} establecimientos): {aprox}")

    if sin_centroide:
        print(f"\nSin centroide ({len(sin_centroide)}) — se exportan al CSV pero no al GeoJSON:")
        for z in sorted(sin_centroide, key=lambda z: -z["anuncios"])[:15]:
            print(f"  n={z['anuncios']:3d}  {z['colonia']} [{z['municipio']}]")
        if len(sin_centroide) > 15:
            print(f"  … y {len(sin_centroide) - 15} más")
        print("  Para corregir a mano: agrega la llave a 'centroides' con \"fuente\": \"manual\".")

    if args.reporte:
        print("\n--reporte: no se escribió nada.")
        return

    salida = {
        "_doc": (
            "Punto representativo por zona canónica (colonia|municipio) para exportar a SIG. "
            "Generado por scraper_ags/geocodificar_colonias.py — NO editar a mano salvo para "
            "agregar entradas con \"fuente\": \"manual\", que el script nunca sobrescribe. "
            "lat/lon = mediana de las coordenadas de los establecimientos del DENUE en esa "
            "colonia; es un punto DENTRO de la colonia, no el centroide de su polígono "
            "catastral. precision='colonia' cuando el asentamiento tiene >=3 establecimientos; "
            "'aproximada' cuando tiene 1 o 2. dispersion_m = mediana de la "
            "distancia de los establecimientos al punto: da una idea del tamaño de la zona."
        ),
        "_fuente": {
            "nombre": "DENUE — Directorio Estadístico Nacional de Unidades Económicas (INEGI)",
            "entidad": "01 Aguascalientes",
            "url": URL_DENUE,
            "licencia": "Términos de Libre Uso de la Información del INEGI",
        },
        "_generado": date.today().isoformat(),
        "_cobertura": {
            "centroides_en_catalogo": len(centroides),
            "zonas_conocidas_resueltas": zonas_ok,
            "zonas_conocidas_totales": len(zonas),
            "anuncios_cubiertos": anuncios_ok,
            "anuncios_totales": anuncios_total,
        },
        "centroides": dict(sorted(centroides.items())),
        "sin_centroide": sorted(sin_centroide, key=lambda z: -z["anuncios"]),
    }
    os.makedirs(os.path.dirname(args.salida), exist_ok=True)
    with open(args.salida, "w", encoding="utf-8") as f:
        json.dump(salida, f, ensure_ascii=False, indent=2)
        f.write("\n")
    print(f"\nEscrito {os.path.relpath(args.salida, RAIZ)}")


if __name__ == "__main__":
    main()
