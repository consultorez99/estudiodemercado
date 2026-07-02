"""
scraper_vivanuncios.py — Scraper de vivanuncios.com.mx para Aguascalientes.

ESTADO (2026-07): ✅ FUNCIONA (headless), con dos matices.

1) Anti-bot: igual que inmuebles24 (misma plataforma Navent), `curl_cffi`
   impersonando Chrome pasa el Cloudflare. Bridge queda como fallback.

2) GEOLOCALIZACIÓN: vivanuncios muestra resultados según una ubicación "pegada",
   no según la ciudad de la URL. El código `l10104` que se usaba era **Palenque,
   Chiapas**. El correcto para la CIUDAD de Aguascalientes es `l10000` con slug
   `aguascalientes-ags`:
       /s-venta-inmuebles/aguascalientes-ags/v1c1097l10000p1   -> Aguascalientes ✓

3) PAGINACIÓN: vivanuncios pagina por JavaScript/API interna; la URL con `pN`
   NO avanza (p2 == p1). Por eso vía curl_cffi solo se obtiene la **página 1**
   (~30 anuncios/corrida). Para cobertura total haría falta el navegador (JS) o
   reversear su API. Con dedup, cada corrida suma los anuncios nuevos de esa página.
"""

from typing import Dict, List

from base_scraper import BlockedPortalScraper, LOGGER
from chrome_bridge import CurlThenBridgeMixin
from portal_parse import extract_navent_listings, parse_navent_detail_areas


class VivanunciosScraper(CurlThenBridgeMixin, BlockedPortalScraper):
    fuente = "vivanuncios"
    base_url = "https://www.vivanuncios.com.mx"
    BLOCKED = False

    def __init__(self, operacion: str = "venta", enrich_detail: bool = True, **kwargs):
        super().__init__(**kwargs)
        self.operacion = operacion
        self._op = "venta" if operacion == "venta" else "renta"
        self.enrich_detail = enrich_detail
        # La paginación por URL no funciona (es JS); solo la página 1 es utilizable.
        self.max_pages = 1

    def page_url(self, page: int) -> str:
        # l10000 + slug 'aguascalientes-ags' = ciudad de Aguascalientes (NO Chiapas).
        return "%s/s-%s-inmuebles/aguascalientes-ags/v1c1097l10000p%d" % (
            self.base_url, self._op, page)

    def parse_cards(self, html: str, page_url: str) -> List[Dict]:
        items = [it for it in extract_navent_listings(html, self.base_url, self.operacion)
                 if it.get("url")]
        if self.enrich_detail:
            self._enrich_from_detail(items)
        return items

    def _enrich_from_detail(self, items: List[Dict]) -> None:
        """Para cada anuncio NUEVO, abre su detalle y corrige area_construida/area_lote."""
        for it in items:
            if self.exists(self.make_hash(it["url"])):
                continue  # ya en la DB -> no gastar un request de detalle
            detail_html = self.fetch(it["url"])  # curl_cffi (o bridge fallback)
            if not detail_html:
                continue
            construida, lote = parse_navent_detail_areas(detail_html)
            if construida is not None:
                it["area_construida"] = construida
            if lote is not None:
                it["area_lote"] = lote
            LOGGER.info("[vivanuncios] detalle %s -> constr=%s lote=%s",
                        it["url"].rsplit("/", 1)[-1], construida, lote)
            self._sleep()  # respetar ritmo entre requests de detalle


if __name__ == "__main__":
    VivanunciosScraper().run()
