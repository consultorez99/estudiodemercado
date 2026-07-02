"""
scraper_lamudi.py — Scraper de lamudi.com.mx para Aguascalientes.

Estado (verificado 2026-06): ✅ FUNCIONA con requests + BeautifulSoup.
La página de resultados es HTML estático con cards `[data-test="normal-listing"]`
(30 por página). Pagina con `?page=N`.

Cada card expone:
    .snippet__content__price            -> precio ("$ 14,500,000 MXN")
    [data-test=area-value]              -> área construida ("928 m²")
    [data-test=bedrooms-value]          -> recámaras (no lo usa el modelo, informativo)
    [data-test=full-bathrooms-value]    -> baños
    [data-test=snippet-content-location]-> "Colonia, Municipio, Estado"
    h2/.snippet title                   -> título -> tipo (casa/depto/terreno) + operación
    a[href]                             -> URL de detalle

Campos que Lamudi NO da en el listado (quedan NULL): edad_anios, pisos, area_lote.
Se podrían obtener entrando a cada detalle, pero eso multiplica requests; se deja
para una fase posterior.
"""

import re
from typing import Dict, List, Optional
from urllib.parse import urljoin

from bs4 import BeautifulSoup

from base_scraper import BaseScraper


class LamudiScraper(BaseScraper):
    fuente = "lamudi"
    base_url = "https://www.lamudi.com.mx"

    def __init__(self, operacion: str = "venta", **kwargs):
        super().__init__(**kwargs)
        self.operacion = operacion
        # for-sale = venta, for-rent = renta
        self._path = "for-sale" if operacion == "venta" else "for-rent"

    def extra_headers(self) -> Dict[str, str]:
        return {"Referer": "%s/" % self.base_url}

    def page_url(self, page: int) -> str:
        base = "%s/aguascalientes/%s/" % (self.base_url, self._path)
        return base if page == 1 else "%s?page=%d" % (base, page)

    # ── Extracción por card ───────────────────────────────────────────────────
    def parse_cards(self, html: str, page_url: str) -> List[Dict]:
        soup = BeautifulSoup(html, "lxml")
        cards = soup.select('[data-test="normal-listing"]')
        out: List[Dict] = []
        for c in cards:
            rec = self._parse_one(c)
            if rec and rec.get("url"):
                out.append(rec)
        return out

    def _parse_one(self, c) -> Optional[Dict]:
        # URL (a veces relativa). data-alternateid sirve de respaldo de identidad.
        href = None
        a = c.select_one("a[href]")
        if a and a.get("href"):
            href = urljoin(self.base_url, a["href"])
        if not href:
            return None

        price_el = c.select_one(".snippet__content__price") or c.select_one('[class*="price"]')
        precio = self.parse_money(price_el.get_text(" ", strip=True)) if price_el else None

        area_el = c.select_one('[data-test="area-value"]')
        area_construida = self.parse_float(area_el.get_text(" ", strip=True)) if area_el else None

        ban_el = c.select_one('[data-test="full-bathrooms-value"]')
        banos = self.parse_int(ban_el.get_text(" ", strip=True)) if ban_el else None

        loc_el = c.select_one('[data-test="snippet-content-location"]')
        colonia, zona = self._split_location(loc_el.get_text(" ", strip=True) if loc_el else None)

        title_el = c.select_one("h2") or c.select_one('[class*="title"]')
        titulo = self.clean_text(title_el.get_text(" ", strip=True)) if title_el else None
        tipo = self._infer_tipo(titulo)

        return {
            "precio": precio,
            "area_construida": area_construida,
            "edad_anios": None,      # no disponible en listado
            "pisos": None,           # no disponible en listado
            "banos": banos,
            "area_lote": None,       # no disponible en listado
            "colonia": colonia,
            "zona": zona,
            "tipo": tipo,
            "operacion": self.operacion,
            "descripcion_corta": titulo,
            "url": href,
        }

    @staticmethod
    def _split_location(loc: Optional[str]):
        """'Ciudad Industrial, Aguascalientes, Aguascalientes' -> (colonia, municipio)."""
        if not loc:
            return None, None
        partes = [p.strip() for p in loc.split(",") if p.strip()]
        if not partes:
            return None, None
        colonia = partes[0]
        zona = partes[1] if len(partes) > 1 else None
        return colonia, zona

    @staticmethod
    def _infer_tipo(titulo: Optional[str]) -> Optional[str]:
        if not titulo:
            return None
        t = titulo.lower()
        if "departamento" in t or "depto" in t or "loft" in t:
            return "departamento"
        if "terreno" in t or "lote" in t:
            return "terreno"
        if "casa" in t:
            return "casa"
        return None  # local comercial, oficina, etc. -> fuera del modelo, queda NULL


if __name__ == "__main__":
    # Prueba directa: corre el scraper con un límite chico.
    LamudiScraper(limite=40).run()
