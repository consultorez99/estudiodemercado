"""
normalizador_colonia.py — Normaliza el texto crudo de "colonia" a un catálogo
canónico de Aguascalientes + Jesús María.

Por qué existe
--------------
La app tenía 132 "colonias", la mayoría n=1, porque muchas NO eran colonias sino
direcciones crudas ("Av del Valle No.1238", "República de Panamá 118") o títulos de
anuncio ("TROJES DEL NORTE POR ARROYO EL MOLINO 4 RECÁMARAS ..."). Con eso la
variable de ubicación del modelo hedónico colapsa (no hay señal por zona). Aquí
mapeamos cada cadena cruda a su colonia canónica y marcamos si es CONFIABLE.

`normalizar_colonia(texto_crudo) -> {"colonia", "confiable", "metodo"}`
    metodo ∈ {exacto, fuzzy, direccion_cruda, titulo_anuncio, fallback_ciudad,
              vacio, sin_match}
    confiable == True  SOLO para match exacto o fuzzy sobre el umbral.

Orden de decisión (documentado — difiere levemente del brief a propósito):
    1. vacío/None                         -> Otras, confiable=False, vacio
    2. la cadena COMPLETA es un fallback
       de ciudad ("Ciudad de Aguascalientes") -> Otras, False, fallback_ciudad
    3. limpieza (mojibake, espacios, prefijos "Fraccionamiento/Condominio/
       Residencial/Ejido/Rancho o rancheria/…", sufijo de ciudad)
    4. match EXACTO contra el catálogo     -> canónica, True, exacto
    5. ¿parece dirección / título?         -> Otras, False, direccion_cruda|titulo_anuncio
    6. fuzzy (rapidfuzz token_sort_ratio>=88) -> canónica, True, fuzzy
    7. nada                                -> Otras, False, sin_match

El match EXACTO va ANTES del filtro de dirección a propósito: así una colonia real
que lleva ordinal ("Villas de La Cantera 1a Sección") no se descarta por el "1".

El catálogo vive en colonias_canonicas.json (ampliable sin tocar código).
Compatible con Python 3.9+. Requiere rapidfuzz (con fallback a difflib si falta).
"""

import argparse
import json
import os
import re
import unicodedata
from collections import Counter
from typing import Dict, Iterable, List, Optional, Tuple

from texto_utils import reparar_mojibake

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
CATALOGO_JSON = os.path.join(BASE_DIR, "colonias_canonicas.json")

OTRAS = "Otras (sin normalizar)"
UMBRAL_FUZZY = 88  # token_sort_ratio mínimo para aceptar un match difuso (brief)

# ── Fuzzy: rapidfuzz preferido; difflib como red de seguridad si no está ───────
try:
    from rapidfuzz import fuzz as _rf_fuzz
    from rapidfuzz import process as _rf_process

    def _token_sort_ratio(a: str, b: str) -> float:
        return _rf_fuzz.token_sort_ratio(a, b)

    _TIENE_RAPIDFUZZ = True
except ImportError:  # pragma: no cover - ruta de degradación
    import difflib

    def _token_sort_ratio(a: str, b: str) -> float:
        sa = " ".join(sorted(a.split()))
        sb = " ".join(sorted(b.split()))
        return difflib.SequenceMatcher(None, sa, sb).ratio() * 100.0

    _rf_process = None
    _TIENE_RAPIDFUZZ = False


# ── Normalización de llaves (acento/mayúscula/puntuación-insensible) ───────────
def _fold(s: str) -> str:
    """Minúsculas sin acentos ni puntuación, espacios colapsados. Para comparar."""
    s = unicodedata.normalize("NFKD", s)
    s = "".join(c for c in s if not unicodedata.combining(c))
    s = s.lower()
    s = re.sub(r"[^\w\s]", " ", s, flags=re.UNICODE)
    return " ".join(s.split())


# Prefijos descriptivos que NO forman parte del nombre y deben quitarse.
# (Se quitan de forma repetida: "Condominio Residencial las Plazas" -> "las Plazas".)
# OJO: "Privada"/"Retorno" NO se quitan aquí (son colonias reales como "Privada La
# Piedra"); se tratan en el detector de direcciones solo si hay número de calle.
_PREFIJOS = [
    "fraccionamiento", "fracc", "condominio", "cond", "residencial", "resid",
    "rancho o rancheria", "rancho o ranchería", "ejido", "colonia", "col",
    "barrio", "conjunto habitacional", "conjunto", "unidad habitacional",
    "en condominio venta", "en condominio", "en venta", "en renta",
]
_PREFIJOS_RE = re.compile(
    r"^\s*(?:%s)\b[\s\.,:-]*" % "|".join(re.escape(p) for p in _PREFIJOS),
    re.IGNORECASE,
)
# Sufijo de ciudad/estado repetido al final ("Pocitos Aguascalientes" -> "Pocitos").
_SUFIJO_CIUDAD_RE = re.compile(
    r"[\s,]+(?:aguascalientes|ags\.?|méxico|mexico)\s*$", re.IGNORECASE,
)

# ── Detector de dirección / título de anuncio ─────────────────────────────────
_VIA_RE = re.compile(
    r"\b(?:av|avenida|ave|calle|calz|calzada|blvd|boulevard|bulevar|retorno|"
    r"privada|priv|prolongaci[oó]n|prol|carretera|carr|circuito|callej[oó]n|"
    r"andador|cerrada|diagonal)\b",
    re.IGNORECASE,
)
_NUM_CALLE_RE = re.compile(r"(?:n[uú]m\.?|no\.?|#)\s*\d+", re.IGNORECASE)
_NUM_CASA_RE = re.compile(r"\b\d{2,}\b")  # 2+ dígitos seguidos = probable núm. de casa
_JUNK_RE = re.compile(
    r"\b(?:rec[aá]maras?|ba[nñ]os?|casa|departamento|depto|cochera|planta|niveles?|"
    r"amuebl\w*|equipad\w*|venta|renta|m2|m²)\b",
    re.IGNORECASE,
)


def _parece_direccion(texto: str) -> Optional[str]:
    """
    Devuelve "direccion_cruda" o "titulo_anuncio" si `texto` parece una dirección
    con número de calle o un título de anuncio; None si parece un nombre de colonia.
    """
    tiene_digito = bool(re.search(r"\d", texto))
    if _NUM_CALLE_RE.search(texto):
        return "direccion_cruda"
    if _VIA_RE.search(texto) and tiene_digito:
        return "direccion_cruda"
    if _NUM_CASA_RE.search(texto):
        return "direccion_cruda"
    if len(_JUNK_RE.findall(texto)) >= 2:
        return "titulo_anuncio"
    # Título largo (7+ palabras) con algún dígito: casi siempre no es una colonia.
    if tiene_digito and len(texto.split()) >= 7:
        return "titulo_anuncio"
    return None


def _limpiar(texto: str) -> str:
    """Repara mojibake, colapsa espacios, quita prefijos descriptivos y sufijo ciudad."""
    s = reparar_mojibake(texto)
    s = " ".join(s.split()).strip(" .,- ")
    prev = None
    while prev != s:  # quitar prefijos encadenados
        prev = s
        s = _PREFIJOS_RE.sub("", s).strip()
    s = _SUFIJO_CIUDAD_RE.sub("", s).strip()
    return " ".join(s.split())


# ── Carga del catálogo ────────────────────────────────────────────────────────
class Catalogo:
    """Catálogo canónico + índice de llaves folded -> nombre display."""

    def __init__(self, colonias: Iterable[str], no_colonias: Iterable[str]):
        self.colonias: List[str] = list(dict.fromkeys(colonias))  # dedupe, orden estable
        # llave folded del NOMBRE LIMPIO (sin prefijos) -> display canónico.
        self._por_llave: Dict[str, str] = {}
        for display in self.colonias:
            llave = _fold(_limpiar(display))
            if llave and llave not in self._por_llave:
                self._por_llave[llave] = display
        self._llaves: List[str] = list(self._por_llave.keys())
        self.no_colonias_keys = {_fold(x) for x in no_colonias}

    def match_exacto(self, llave: str) -> Optional[str]:
        return self._por_llave.get(llave)

    def match_fuzzy(self, llave: str) -> Optional[Tuple[str, float]]:
        if not llave or not self._llaves:
            return None
        if _TIENE_RAPIDFUZZ:
            res = _rf_process.extractOne(
                llave, self._llaves, scorer=_rf_fuzz.token_sort_ratio)
            if res is None:
                return None
            cand_llave, score, _ = res
        else:  # pragma: no cover
            cand_llave, score = max(
                ((k, _token_sort_ratio(llave, k)) for k in self._llaves),
                key=lambda t: t[1])
        if score >= UMBRAL_FUZZY:
            return self._por_llave[cand_llave], score
        return None


def cargar_catalogo(path: str = CATALOGO_JSON) -> Catalogo:
    with open(path, "r", encoding="utf-8") as f:
        data = json.load(f)
    return Catalogo(data.get("colonias", []), data.get("no_colonias", []))


# Instancia por defecto (perezosa para no leer disco al importar en tests unitarios).
_CATALOGO: Optional[Catalogo] = None


def _catalogo() -> Catalogo:
    global _CATALOGO
    if _CATALOGO is None:
        _CATALOGO = cargar_catalogo()
    return _CATALOGO


# Lista pública de nombres canónicos (brief: "un catálogo canónico COLONIAS_CANONICAS").
def _cargar_lista() -> List[str]:
    try:
        return _catalogo().colonias
    except OSError:
        return []


COLONIAS_CANONICAS: List[str] = _cargar_lista()


# ── API principal ─────────────────────────────────────────────────────────────
def normalizar_colonia(texto_crudo: Optional[str],
                       catalogo: Optional[Catalogo] = None) -> Dict[str, object]:
    """
    Mapea una cadena cruda de colonia a su forma canónica.

    Returns:
        {"colonia": str, "confiable": bool, "metodo": str}
        confiable == True solo si metodo in {"exacto", "fuzzy"}.
    """
    cat = catalogo or _catalogo()

    if not texto_crudo or not str(texto_crudo).strip():
        return {"colonia": OTRAS, "confiable": False, "metodo": "vacio"}

    reparado = reparar_mojibake(str(texto_crudo))

    # 2. La cadena COMPLETA es un fallback de ciudad/estado (no una colonia).
    if _fold(reparado) in cat.no_colonias_keys:
        return {"colonia": OTRAS, "confiable": False, "metodo": "fallback_ciudad"}

    limpio = _limpiar(reparado)
    if not limpio:
        return {"colonia": OTRAS, "confiable": False, "metodo": "vacio"}

    llave = _fold(limpio)

    # 4. Exacto (antes del filtro de dirección: respeta ordinales como "1a Sección").
    exacto = cat.match_exacto(llave)
    if exacto:
        return {"colonia": exacto, "confiable": True, "metodo": "exacto"}

    # 5. ¿Dirección cruda o título de anuncio?
    razon = _parece_direccion(limpio)
    if razon:
        return {"colonia": OTRAS, "confiable": False, "metodo": razon}

    # 6. Fuzzy.
    fuzzy = cat.match_fuzzy(llave)
    if fuzzy:
        return {"colonia": fuzzy[0], "confiable": True, "metodo": "fuzzy"}

    # 7. Sin match.
    return {"colonia": OTRAS, "confiable": False, "metodo": "sin_match"}


# ── Reporte de normalización (para iterar el catálogo manualmente) ─────────────
def reporte_normalizacion(crudas: Iterable[Optional[str]],
                          catalogo: Optional[Catalogo] = None,
                          top: int = 20) -> str:
    """
    Corre normalizar_colonia sobre un iterable de cadenas crudas y arma un reporte:
    conteo por método (confiables vs. direcciones crudas vs. fuzzy) + las `top`
    cadenas crudas más frecuentes que NO matchearon (para agregarlas al catálogo).
    """
    cat = catalogo or _catalogo()
    por_metodo: Counter = Counter()
    confiables = no_confiables = 0
    no_match: Counter = Counter()
    total = 0
    for cruda in crudas:
        total += 1
        r = normalizar_colonia(cruda, cat)
        por_metodo[r["metodo"]] += 1
        if r["confiable"]:
            confiables += 1
        else:
            no_confiables += 1
            etiqueta = (str(cruda).strip() if cruda and str(cruda).strip()
                        else "(vacío/None)")
            no_match[etiqueta] += 1

    pct = lambda n: (100.0 * n / total) if total else 0.0
    L = []
    L.append("=" * 64)
    L.append("REPORTE DE NORMALIZACIÓN DE COLONIA")
    L.append("=" * 64)
    L.append("Motor fuzzy:        %s"
             % ("rapidfuzz" if _TIENE_RAPIDFUZZ else "difflib (fallback)"))
    L.append("Filas evaluadas:    %d" % total)
    L.append("Confiables:         %d  (%.1f%%)" % (confiables, pct(confiables)))
    L.append("NO confiables:      %d  (%.1f%%)" % (no_confiables, pct(no_confiables)))
    L.append("")
    L.append("Desglose por método:")
    orden = ["exacto", "fuzzy", "direccion_cruda", "titulo_anuncio",
             "fallback_ciudad", "sin_match", "vacio"]
    for m in orden:
        if por_metodo.get(m):
            L.append("   %-16s %5d  (%.1f%%)" % (m, por_metodo[m], pct(por_metodo[m])))
    L.append("")
    L.append("Top %d cadenas crudas SIN normalizar (candidatas al catálogo):" % top)
    if no_match:
        for cadena, n in no_match.most_common(top):
            L.append("   %4d  %s" % (n, cadena))
    else:
        L.append("   (ninguna)")
    L.append("=" * 64)
    return "\n".join(L)


def _leer_colonias_db(db_path: str, solo_casa_depto: bool = False) -> List[Optional[str]]:
    import sqlite3
    conn = sqlite3.connect(db_path)
    try:
        q = "SELECT colonia FROM listings"
        if solo_casa_depto:
            q += " WHERE tipo IN ('casa','departamento')"
        return [r[0] for r in conn.execute(q).fetchall()]
    finally:
        conn.close()


def main() -> None:
    p = argparse.ArgumentParser(
        description="Normaliza colonias / reporte de cobertura del catálogo.")
    p.add_argument("--db", default=os.path.join(BASE_DIR, "listings_ags.db"),
                   help="SQLite con la tabla listings (para --reporte).")
    p.add_argument("--reporte", action="store_true",
                   help="Imprime el reporte de normalización sobre la base.")
    p.add_argument("--solo-casa-depto", action="store_true",
                   help="Limita el reporte a tipo casa/departamento.")
    p.add_argument("--top", type=int, default=20)
    p.add_argument("texto", nargs="?", help="Normaliza una sola cadena y sale.")
    args = p.parse_args()

    if args.texto:
        print(normalizar_colonia(args.texto))
        return
    if args.reporte:
        crudas = _leer_colonias_db(args.db, args.solo_casa_depto)
        print(reporte_normalizacion(crudas, top=args.top))
        return
    p.print_help()


if __name__ == "__main__":
    main()
