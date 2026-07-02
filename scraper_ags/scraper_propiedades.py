"""
scraper_propiedades.py — Scraper de propiedades.com para Aguascalientes.

⚠️ ESTADO (verificado 2026-06): 🔴 BLOQUEADO. Incompatible con el bridge actual.

Evidencia:
  * Directo (requests): la conexión se cuelga y termina en ReadTimeout desde IP
    de datacenter (tarpit/firewall). No regresa headers ni body.
  * Vía chrome_bridge: la captura devolvió solo ~3,077 caracteres de HTML (no la
    página real del portal). El portal no renderiza su contenido de forma usable
    a través del flujo de tab del bridge actual (probablemente detección extra o
    render que no completa en la tab en background).

Por eso este scraper se deja en BLOCKED = True: el bridge actual NO es suficiente
para propiedades.com. Reactivarlo requeriría otra estrategia de captura (sesión
con interacción manual, espera/scroll dedicado, o proxy residencial) y, una vez
que se obtenga HTML real, implementar parse_cards() con sus selectores.

Patrón de URL conocido:
    Página 1:  /aguascalientes/venta
    Página N:  /aguascalientes/venta?pagina=N   (a confirmar cuando responda)
"""

from typing import Dict, List

from base_scraper import BlockedPortalScraper


class PropiedadesScraper(BlockedPortalScraper):
    fuente = "propiedades_com"
    base_url = "https://propiedades.com"
    BLOCKED = True
    EVIDENCIA = ("incompatible con el bridge: la captura vía extensión devolvió "
                 "solo ~3,077 chars (no el portal real); directo da ReadTimeout")
    VIA_SUGERIDA = ("estrategia de captura distinta (sesión con interacción manual / "
                    "espera dedicada) o proxy residencial; aún sin HTML real usable")

    def __init__(self, operacion: str = "venta", **kwargs):
        super().__init__(**kwargs)
        self.operacion = operacion
        self._op = "venta" if operacion == "venta" else "renta"

    def page_url(self, page: int) -> str:
        base = "%s/aguascalientes/%s" % (self.base_url, self._op)
        return base if page == 1 else "%s?pagina=%d" % (base, page)

    def parse_cards(self, html: str, page_url: str) -> List[Dict]:
        raise NotImplementedError(
            "propiedades.com sigue sin HTML real usable (bridge devuelve ~3KB)."
        )


if __name__ == "__main__":
    PropiedadesScraper().run()
