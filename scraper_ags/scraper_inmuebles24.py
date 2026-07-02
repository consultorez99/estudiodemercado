"""
scraper_inmuebles24.py — Scraper de inmuebles24.com para Aguascalientes.

ESTADO (2026-07): ✅ FUNCIONA de forma AUTOMÁTICA (headless), sin navegador.

Bypass de Cloudflare por fingerprint TLS:
  inmuebles24 bloquea a `requests` (fingerprint TLS no-navegador) con 403. Pero
  `curl_cffi` impersonando el fingerprint TLS/JA3 de Chrome pasa el 403 y devuelve
  la página real de resultados (verificado: 200 + 30 cards Navent parseables).
  Esto elimina la dependencia del Chrome bridge para inmuebles24.

Estrategia de fetch (en orden):
  1) curl_cffi con impersonate="chrome"  -> principal, headless, corre en el launchd.
  2) chrome_bridge (navegador real)      -> fallback SI curl_cffi es bloqueado y el
                                            puente está disponible. Es más robusto
                                            (sesión real) pero requiere Chrome abierto.

DATOS:
  * Listado: cards `div[data-qa="posting PROPERTY"]` (precio/ubicación/baños + UNA
    superficie "m² lote"). Para casas eso es el terreno, no la construida.
  * Detalle: separa "430 m² constr." y "680 m² lote". Por eso, para una
    `area_construida` real, se entra a cada anuncio nuevo (enrich_detail=True).

Patrón de URL del listado:
    Página 1:  /inmuebles-en-venta-en-aguascalientes.html
    Página N:  /inmuebles-en-venta-en-aguascalientes-pagina-N.html
"""

from typing import Dict, List

from base_scraper import BlockedPortalScraper, LOGGER
from chrome_bridge import CurlThenBridgeMixin
from portal_parse import extract_navent_listings, parse_navent_detail_areas


class Inmuebles24Scraper(CurlThenBridgeMixin, BlockedPortalScraper):
    fuente = "inmuebles24"
    base_url = "https://www.inmuebles24.com"
    BLOCKED = False           # se obtiene vía curl_cffi (no requiere el puente)

    def __init__(self, operacion: str = "venta", enrich_detail: bool = True, **kwargs):
        super().__init__(**kwargs)
        self.operacion = operacion
        self._op = "venta" if operacion == "venta" else "renta"
        # Si True, entra a cada anuncio nuevo para leer la superficie construida real.
        self.enrich_detail = enrich_detail

    def page_url(self, page: int) -> str:
        slug = "inmuebles-en-%s-en-aguascalientes" % self._op
        if page == 1:
            return "%s/%s.html" % (self.base_url, slug)
        return "%s/%s-pagina-%d.html" % (self.base_url, slug, page)

    # Fetch (curl_cffi -> bridge fallback) lo aporta CurlThenBridgeMixin.

    # ── Parseo + enriquecimiento de detalle ───────────────────────────────────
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
            LOGGER.info("[inmuebles24] detalle %s -> constr=%s lote=%s",
                        it["url"].rsplit("-", 1)[-1], construida, lote)
            self._sleep()  # respetar ritmo entre requests de detalle


if __name__ == "__main__":
    Inmuebles24Scraper().run()
