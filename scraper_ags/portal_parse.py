"""
portal_parse.py — Extractor genérico de listings desde JSON-LD schema.org.

Muchos portales inmobiliarios embeben sus anuncios como JSON-LD
(`<script type="application/ld+json">`) con @type Product / Residence / House /
Apartment / RealEstateListing. Este módulo recorre esos bloques (incluyendo
@graph y listas anidadas) y devuelve dicts con las llaves que esperan los
scrapers: precio, area_construida, banos, colonia, zona, tipo, operacion,
descripcion_corta, url.

Es AUTO-VALIDANTE: si el HTML no trae JSON-LD de inmuebles (o trae otra cosa),
devuelve [] en vez de fallar. Se usa como punto de partida para los portales que
llegan vía chrome_bridge; al ver el HTML real de cada portal se afinan los
selectores específicos en su scraper.

Solo BeautifulSoup + stdlib. Compatible con Python 3.9+.
"""

import json
import re
from typing import Dict, List, Optional
from urllib.parse import urljoin

from bs4 import BeautifulSoup

# @type de schema.org que representan una propiedad.
TIPOS_INMUEBLE = {
    "product", "residence", "house", "apartment", "singlefamilyresidence",
    "realestatelisting", "accommodation", "place", "offer",
}


def _to_float(v) -> Optional[float]:
    if v is None:
        return None
    if isinstance(v, (int, float)):
        return float(v)
    m = re.search(r"\d+(?:[.,]\d+)?", str(v).replace(",", ""))
    return float(m.group()) if m else None


def _to_int(v) -> Optional[int]:
    f = _to_float(v)
    return int(f) if f is not None else None


def _iter_nodes(obj):
    """Recorre recursivamente dicts/listas y emite cada dict que tenga @type."""
    if isinstance(obj, dict):
        if "@graph" in obj:
            for n in _iter_nodes(obj["@graph"]):
                yield n
        if "@type" in obj:
            yield obj
        for v in obj.values():
            if isinstance(v, (dict, list)):
                for n in _iter_nodes(v):
                    yield n
    elif isinstance(obj, list):
        for item in obj:
            for n in _iter_nodes(item):
                yield n


def _types_of(node) -> List[str]:
    t = node.get("@type")
    if isinstance(t, list):
        return [str(x).lower() for x in t]
    return [str(t).lower()] if t else []


def _infer_tipo(node) -> Optional[str]:
    texto = " ".join(filter(None, [
        str(node.get("@type", "")),
        str(node.get("name", "")),
        str(node.get("category", "")),
    ])).lower()
    if "apartment" in texto or "departamento" in texto or "depto" in texto:
        return "departamento"
    if "terreno" in texto or "lote" in texto or "land" in texto:
        return "terreno"
    if "house" in texto or "casa" in texto or "residence" in texto:
        return "casa"
    return None


def _split_location(node):
    """Saca (colonia, zona) de address schema.org o de strings sueltos."""
    addr = node.get("address")
    colonia = zona = None
    if isinstance(addr, dict):
        colonia = (addr.get("addressNeighborhood")
                   or addr.get("streetAddress")
                   or addr.get("addressLocality"))
        zona = addr.get("addressLocality") or addr.get("addressRegion")
    elif isinstance(addr, str):
        partes = [p.strip() for p in addr.split(",") if p.strip()]
        if partes:
            colonia = partes[0]
            zona = partes[1] if len(partes) > 1 else None
    return colonia, zona


def _precio(node) -> Optional[float]:
    offers = node.get("offers")
    if isinstance(offers, list) and offers:
        offers = offers[0]
    if isinstance(offers, dict):
        return _to_float(offers.get("price") or offers.get("lowPrice"))
    return _to_float(node.get("price"))


def _area(node) -> Optional[float]:
    fs = node.get("floorSize") or node.get("area")
    if isinstance(fs, dict):
        return _to_float(fs.get("value"))
    return _to_float(fs)


def _banos(node) -> Optional[int]:
    return _to_int(node.get("numberOfBathroomsTotal")
                   or node.get("numberOfBathrooms")
                   or node.get("numberOfFullBathrooms"))


def extract_listings_jsonld(html: str, base_url: str,
                            operacion: str = "venta") -> List[Dict]:
    """Devuelve una lista de dicts-listing extraídos del JSON-LD del HTML."""
    soup = BeautifulSoup(html, "lxml")
    out: List[Dict] = []
    vistos = set()
    for tag in soup.find_all("script", type="application/ld+json"):
        if not tag.string:
            continue
        try:
            data = json.loads(tag.string)
        except (ValueError, TypeError):
            continue
        for node in _iter_nodes(data):
            if not (set(_types_of(node)) & TIPOS_INMUEBLE):
                continue
            url = node.get("url") or node.get("@id")
            if isinstance(url, str) and url:
                url = urljoin(base_url, url)
            precio = _precio(node)
            area = _area(node)
            # Filtrar nodos schema.org que no son anuncios (ej. la Organización).
            if precio is None and area is None and not url:
                continue
            key = url or json.dumps(node, sort_keys=True)[:120]
            if key in vistos:
                continue
            vistos.add(key)
            colonia, zona = _split_location(node)
            out.append({
                "precio": precio,
                "area_construida": area,
                "edad_anios": None,
                "pisos": _to_int(node.get("numberOfFloors")),
                "banos": _banos(node),
                "area_lote": None,
                "colonia": colonia,
                "zona": zona,
                "tipo": _infer_tipo(node),
                "operacion": operacion,
                "descripcion_corta": (node.get("name") or node.get("description")),
                "url": url,
            })
    return out


# ══════════════════════════════════════════════════════════════════════════════
#  PARSER DE CARDS NAVENT  (inmuebles24 y vivanuncios comparten esta plataforma)
# ══════════════════════════════════════════════════════════════════════════════
#  Los anuncios viven en el HTML como `div[data-qa="posting PROPERTY"]`, NO en el
#  JSON-LD per-listing (que solo trae name/image/address). De cada card se saca:
#    - url    : a[href] (se le quita el query string para deduplicar)
#    - precio : [data-qa=POSTING_CARD_PRICE]  ("MN 2,612,663")
#    - colonia: [data-qa=POSTING_CARD_LOCATION] (1er segmento útil antes del estado)
#    - banos / pisos / superficie: spans de [data-qa=POSTING_CARD_FEATURES]
#  El JSON-LD per-listing (alineado en orden con los cards) refuerza `tipo` y colonia.
#
#  NOTA DE SUPERFICIE: el listado Navent expone UNA sola superficie por anuncio,
#  etiquetada "lote". Para departamentos esa superficie es la CONSTRUIDA (no tienen
#  lote), así que se asigna a area_construida; para casas/otros se asigna a area_lote.
#  Separar construida vs. lote con certeza requeriría la página de detalle.

_PROP_TYPES_JSONLD = {"apartment", "house", "residence", "place", "villa",
                      "singlefamilyresidence"}


def _tipo_from_jsonld_type(t) -> Optional[str]:
    s = str(t).lower()
    if "apartment" in s:
        return "departamento"
    if "house" in s or "residence" in s or "singlefamily" in s or "villa" in s:
        return "casa"
    return None  # "Place" es ambiguo -> se resuelve por texto


def _tipo_from_text(s: Optional[str]) -> Optional[str]:
    if not s:
        return None
    s = s.lower()
    if "departamento" in s or "depto" in s or "loft" in s:
        return "departamento"
    if "terreno" in s or "lote en venta" in s:
        return "terreno"
    if "casa" in s:
        return "casa"
    return None


def _navent_colonia(loc: Optional[str]) -> Optional[str]:
    """'Pocitos, Aguascalientes' -> 'Pocitos'; 'Aguascalientes, Aguascalientes' -> None."""
    if not loc:
        return None
    partes = [p.strip() for p in loc.split(",") if p.strip()]
    if not partes:
        return None
    primero = partes[0]
    # Si el 1er segmento es el municipio/estado genérico, no es una colonia.
    if primero.lower() in ("aguascalientes", "ags", "ags."):
        return None
    return primero


# Prefijos de ruido en address.name del JSON-LD ("Departamentos Venta …", etc.).
_ADDR_NOISE = re.compile(
    r"^(casas?|departamentos?|terrenos?|inmuebles?|locales?|oficinas?)"
    r"(\s+(en\s+)?(venta|renta))?(\s+(casa|departamento|terreno)\s+en\s+(venta|renta))?"
    r"(\s+en\s+aguascalientes)?\s*",
    re.IGNORECASE,
)


def _colonia_from_addr_name(s: Optional[str]) -> Optional[str]:
    """
    Saca la colonia del address.name del JSON-LD (fuente: paso 4).
    Ej: 'Departamentos Venta República de Argentina, Aguascalientes, Aguascalientes'
        -> 'República de Argentina'
    """
    if not s:
        return None
    partes = [p.strip() for p in s.split(",") if p.strip()]
    # Quitar las repeticiones finales de municipio/estado.
    while len(partes) > 1 and partes[-1].lower() in ("aguascalientes", "ags", "méxico", "mexico"):
        partes.pop()
    if not partes:
        return None
    primero = _ADDR_NOISE.sub("", partes[0]).strip()
    if primero.lower() in ("aguascalientes", "ags", "", "aguascalientes aguascalientes"):
        return None
    return primero or None


def _navent_jsonld_listings(soup):
    """JSON-LD per-listing (Apartment/House/Residence/Place) en orden de documento."""
    nodos = []
    for tag in soup.find_all("script", type="application/ld+json"):
        if not tag.string:
            continue
        try:
            data = json.loads(tag.string)
        except (ValueError, TypeError):
            continue
        for node in _iter_nodes(data):
            if set(_types_of(node)) & _PROP_TYPES_JSONLD:
                name = node.get("name") or ""
                m = re.search(r"(\d[\d.,]*)\s*m²", name)
                addr = node.get("address")
                addr_name = addr.get("name") if isinstance(addr, dict) else None
                nodos.append({
                    "tipo": _tipo_from_jsonld_type(node.get("@type")) or _tipo_from_text(name),
                    "area_name": _to_float(m.group(1)) if m else None,
                    "address_name": addr_name,
                })
    return nodos


def _parse_navent_features(feat_el):
    """Lee los spans de POSTING_CARD_FEATURES -> superficie etiquetada, baños, pisos."""
    res = {"surface_val": None, "surface_label": None,
           "area_construida": None, "area_lote": None,
           "banos": None, "pisos": None}
    if not feat_el:
        return res
    for span in feat_el.find_all("span"):
        txt = span.get_text(" ", strip=True).lower()
        if "m²" in txt or "m2" in txt:
            val = _to_float(txt)
            res["surface_val"] = val
            if "lote" in txt or "terreno" in txt:
                res["surface_label"] = "lote"
            elif "cub" in txt or "const" in txt:
                res["surface_label"] = "construida"
                res["area_construida"] = val
            elif "tot" in txt:
                res["surface_label"] = "total"
                res["area_construida"] = res["area_construida"] or val
            else:
                res["surface_label"] = "?"
        elif "baño" in txt:
            res["banos"] = _to_int(txt)
        elif "piso" in txt or "nivel" in txt or "planta" in txt:
            res["pisos"] = _to_int(txt)
        # "rec." (recámaras) y "estac." no los usa el modelo -> se ignoran
    return res


def extract_navent_listings(html: str, base_url: str,
                            operacion: str = "venta") -> List[Dict]:
    """Extrae anuncios de una página de resultados Navent (inmuebles24/vivanuncios)."""
    soup = BeautifulSoup(html, "lxml")
    cards = soup.select('div[data-qa="posting PROPERTY"]')
    jsonld = _navent_jsonld_listings(soup)
    aligned = len(jsonld) == len(cards) and len(cards) > 0

    out: List[Dict] = []
    for i, c in enumerate(cards):
        a = c.select_one("a[href]")
        href = a.get("href") if a else (
            c.get("data-to-posting") if c.has_attr("data-to-posting") else None)
        if not href:
            continue
        url = urljoin(base_url, href.split("?")[0])  # sin query -> dedup estable

        def _txt(sel):
            el = c.select_one(sel)
            return el.get_text(" ", strip=True) if el else None

        precio = _to_float(_txt('[data-qa="POSTING_CARD_PRICE"]'))
        loc = _txt('[data-qa="POSTING_CARD_LOCATION"]')
        desc = _txt('[data-qa="POSTING_CARD_DESCRIPTION"]')
        feat_el = c.select_one('[data-qa="POSTING_CARD_FEATURES"]')
        f = _parse_navent_features(feat_el)

        j = jsonld[i] if aligned else {}
        tipo = (j.get("tipo")
                or _tipo_from_text((desc or "") + " " + href))
        # colonia: card LOCATION; si falta, address.name del JSON-LD (paso 4).
        colonia = _navent_colonia(loc) or _colonia_from_addr_name(j.get("address_name"))

        # Asignar la superficie etiquetada según el tipo (ver NOTA arriba).
        area_construida = f["area_construida"]
        area_lote = f["area_lote"]
        if f["surface_val"] is not None and area_construida is None and area_lote is None:
            if f["surface_label"] == "lote":
                if tipo == "departamento":
                    area_construida = f["surface_val"]  # depto: la superficie es construida
                else:
                    area_lote = f["surface_val"]
            else:  # "?", "total", etc. -> tratar como construida
                area_construida = f["surface_val"]

        out.append({
            "precio": precio,
            "area_construida": area_construida,
            "edad_anios": None,          # no está en el card
            "pisos": f["pisos"],
            "banos": f["banos"],
            "area_lote": area_lote,
            "colonia": colonia,
            "zona": "Aguascalientes",
            "tipo": tipo,
            "operacion": operacion,
            "descripcion_corta": ((desc or loc or "")[:300] or None),
            "url": url,
        })
    return out


def parse_navent_detail_areas(html: str):
    """
    De una página de DETALLE Navent (inmuebles24) extrae (area_construida, area_lote).

    El listado solo expone 'm² lote'; el detalle sí separa la construida:
        '680 m² lote'  -> area_lote
        '430 m² constr.' (o 'm² cubierta') -> area_construida
    Devuelve (None, None) si no encuentra los campos.
    """
    text = re.sub(r"\s+", " ", BeautifulSoup(html, "lxml").get_text(" "))

    def grab(*patrones):
        for p in patrones:
            m = re.search(p, text, re.IGNORECASE)
            if m:
                return _to_float(m.group(1))
        return None

    construida = grab(r"(\d[\d.,]*)\s*m²\s*constr",
                      r"(\d[\d.,]*)\s*m²\s*cubiert",
                      r"(\d[\d.,]*)\s*m²\s*de\s*construc")
    lote = grab(r"(\d[\d.,]*)\s*m²\s*lote",
                r"(\d[\d.,]*)\s*m²\s*(?:de\s*)?terreno")
    return construida, lote
