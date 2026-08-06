"""
base_scraper.py — Infraestructura común para todos los scrapers de portales.

Provee:
  * Sesión HTTP con User-Agent rotativo (lista de 5) y headers de navegador.
  * Reintentos con backoff exponencial ante 429/403 (3 intentos por defecto).
  * Delays aleatorios configurables entre requests (default 2–4 s).
  * Logging de cada request (éxito / fallo / skip-duplicado) a logs/scraping.log.
  * Deduplicación por hash_dedup = MD5(url_fuente) contra la tabla `listings`.
  * Bucle de paginación genérico que delega en métodos que cada portal sobreescribe.
  * Utilidades de parseo de números/precios en formato mexicano.

Cada scraper concreto hereda de `BaseScraper` y debe implementar como mínimo:
    - page_url(page: int) -> str
    - parse_cards(html: str, page_url: str) -> List[dict]

Compatible con Python 3.9+. Solo usa requests + BeautifulSoup + stdlib.
"""

import hashlib
import logging
import os
import random
import re
import sqlite3
import time
from datetime import datetime, timezone
from typing import Dict, List, Optional

import requests

from texto_utils import sanear_texto

# ── Rutas base ────────────────────────────────────────────────────────────────
BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DEFAULT_DB = os.path.join(BASE_DIR, "listings_ags.db")
LOG_DIR = os.path.join(BASE_DIR, "logs")
LOG_FILE = os.path.join(LOG_DIR, "scraping.log")

# ── User-Agents realistas (rotación) ──────────────────────────────────────────
USER_AGENTS = [
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/123.0.0.0 Safari/537.36",
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:125.0) Gecko/20100101 Firefox/125.0",
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 "
    "(KHTML, like Gecko) Version/17.4 Safari/605.1.15",
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
]


# ── Logging compartido ────────────────────────────────────────────────────────
def _build_logger() -> logging.Logger:
    os.makedirs(LOG_DIR, exist_ok=True)
    logger = logging.getLogger("scraper_ags")
    if not logger.handlers:  # evitar handlers duplicados si se importa varias veces
        logger.setLevel(logging.INFO)
        fmt = logging.Formatter("%(asctime)s | %(levelname)-7s | %(message)s")
        fh = logging.FileHandler(LOG_FILE, encoding="utf-8")
        fh.setFormatter(fmt)
        logger.addHandler(fh)
        ch = logging.StreamHandler()
        ch.setFormatter(fmt)
        logger.addHandler(ch)
    return logger


LOGGER = _build_logger()


class BlockedError(Exception):
    """El portal respondió con un bloqueo persistente (403/429 tras reintentos)."""


class BaseScraper:
    # Cada subclase define estos:
    fuente: str = "base"          # etiqueta para la columna `fuente`
    base_url: str = ""            # dominio del portal

    def __init__(
        self,
        db_path: str = DEFAULT_DB,
        limite: int = 500,
        delay_range=(2.0, 4.0),
        max_pages: int = 200,
        max_reintentos: int = 3,
        timeout: int = 25,
    ):
        self.db_path = db_path
        self.limite = limite
        self.delay_range = delay_range
        self.max_pages = max_pages
        self.max_reintentos = max_reintentos
        self.timeout = timeout

        self.session = requests.Session()
        self.conn = sqlite3.connect(db_path)

        # Contadores del run.
        self.n_nuevos = 0
        self.n_skips = 0       # duplicados
        self.n_errores = 0

    # ── Hooks que cada portal SOBREESCRIBE ────────────────────────────────────
    def page_url(self, page: int) -> str:
        """Devuelve la URL de la página `page` (1-indexada) de resultados."""
        raise NotImplementedError

    def parse_cards(self, html: str, page_url: str) -> List[Dict]:
        """
        Recibe el HTML de una página de resultados y devuelve una lista de dicts,
        uno por anuncio, con las llaves que se puedan extraer:
            precio, area_construida, edad_anios, pisos, banos, area_lote,
            colonia, zona, tipo, operacion, descripcion_corta, url
        Los campos no encontrados se omiten o van en None (NUNCA debe lanzar).
        `url` es obligatorio (se usa para el hash de deduplicación).
        """
        raise NotImplementedError

    def extra_headers(self) -> Dict[str, str]:
        """Headers adicionales específicos del portal (Referer, etc.)."""
        return {}

    # ── Red: fetch con rotación de UA + backoff exponencial ───────────────────
    def _headers(self) -> Dict[str, str]:
        h = {
            "User-Agent": random.choice(USER_AGENTS),
            "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,"
                      "image/avif,image/webp,*/*;q=0.8",
            "Accept-Language": "es-MX,es;q=0.9,en;q=0.8",
            "Accept-Encoding": "gzip, deflate, br",
            "Connection": "keep-alive",
            "Upgrade-Insecure-Requests": "1",
            "Sec-Fetch-Dest": "document",
            "Sec-Fetch-Mode": "navigate",
            "Sec-Fetch-Site": "none",
            "Cache-Control": "max-age=0",
        }
        h.update(self.extra_headers())
        return h

    def fetch(self, url: str) -> Optional[str]:
        """
        Descarga `url` con reintentos. Devuelve el HTML (str) si 2xx,
        None si falla de forma recuperable, o lanza BlockedError si el portal
        bloquea de forma persistente (403/429 tras agotar reintentos).
        """
        backoff = 2.0
        for intento in range(1, self.max_reintentos + 1):
            try:
                resp = self.session.get(url, headers=self._headers(), timeout=self.timeout)
                status = resp.status_code

                if status == 200:
                    # Forzar UTF-8: varios portales MX declaran mal el charset y
                    # requests adivina latin-1 (m² -> 'mÂ²'). apparent_encoding usa chardet.
                    if not resp.encoding or resp.encoding.lower() in ("iso-8859-1", "latin-1"):
                        resp.encoding = resp.apparent_encoding or "utf-8"
                    LOGGER.info("[%s] OK %s (%d bytes) %s",
                                self.fuente, status, len(resp.content), url)
                    return resp.text

                if status in (429, 403):
                    LOGGER.warning("[%s] BLOQUEO %s (intento %d/%d) %s",
                                   self.fuente, status, intento, self.max_reintentos, url)
                    if intento < self.max_reintentos:
                        sleep_s = backoff + random.uniform(0, 1.5)
                        time.sleep(sleep_s)
                        backoff *= 2  # exponencial
                        continue
                    raise BlockedError(
                        "%s bloqueó con HTTP %d tras %d intentos en %s"
                        % (self.fuente, status, self.max_reintentos, url)
                    )

                # Otros códigos: 404, 5xx, etc.
                LOGGER.warning("[%s] FALLO HTTP %s %s", self.fuente, status, url)
                if 500 <= status < 600 and intento < self.max_reintentos:
                    time.sleep(backoff + random.uniform(0, 1.0))
                    backoff *= 2
                    continue
                return None

            except requests.RequestException as e:
                LOGGER.warning("[%s] EXCEPCION (intento %d/%d) %s -> %s",
                               self.fuente, intento, self.max_reintentos, url, e)
                if intento < self.max_reintentos:
                    time.sleep(backoff + random.uniform(0, 1.0))
                    backoff *= 2
                    continue
                return None
        return None

    def _sleep(self) -> None:
        time.sleep(random.uniform(*self.delay_range))

    # ── Deduplicación + persistencia ──────────────────────────────────────────
    @staticmethod
    def make_hash(url: str) -> str:
        return hashlib.md5(url.strip().encode("utf-8")).hexdigest()

    def exists(self, hash_dedup: str) -> bool:
        cur = self.conn.execute(
            "SELECT 1 FROM listings WHERE hash_dedup = ? LIMIT 1", (hash_dedup,)
        )
        return cur.fetchone() is not None

    def save_listing(self, rec: Dict) -> str:
        """
        Inserta un registro. Devuelve 'new', 'dup' o 'error'.
        Usa INSERT OR IGNORE sobre hash_dedup UNIQUE => skip silencioso de duplicados.
        """
        url = (rec.get("url") or "").strip()
        if not url:
            LOGGER.warning("[%s] SKIP sin URL: %s", self.fuente, rec)
            self.n_errores += 1
            return "error"

        hash_dedup = self.make_hash(url)
        if self.exists(hash_dedup):
            LOGGER.info("[%s] SKIP-DUP %s", self.fuente, url)
            self.n_skips += 1
            return "dup"

        now = datetime.now(timezone.utc).astimezone()
        # Saneo defensivo de codificación en el punto de persistencia: todo campo de
        # texto libre pasa por reparar_mojibake antes de tocar la DB, así ningún
        # portal introduce "Jes√∫s Mar√≠a" en el origen (ver texto_utils.py).
        row = {
            "precio": rec.get("precio"),
            "area_construida": rec.get("area_construida"),
            "edad_anios": rec.get("edad_anios"),
            "pisos": rec.get("pisos"),
            "banos": rec.get("banos"),
            "area_lote": rec.get("area_lote"),
            "colonia": sanear_texto(rec.get("colonia")),
            "zona": sanear_texto(rec.get("zona")),
            "tipo": rec.get("tipo"),
            "operacion": rec.get("operacion"),
            "descripcion_corta": sanear_texto(rec.get("descripcion_corta")),
            "url_fuente": url,
            "fuente": self.fuente,
            "anio_scraping": now.year,
            "fecha_scraping": now.isoformat(timespec="seconds"),
            "hash_dedup": hash_dedup,
        }
        try:
            self.conn.execute(
                """INSERT OR IGNORE INTO listings
                   (precio, area_construida, edad_anios, pisos, banos, area_lote,
                    colonia, zona, tipo, operacion, descripcion_corta, url_fuente,
                    fuente, anio_scraping, fecha_scraping, hash_dedup)
                   VALUES
                   (:precio, :area_construida, :edad_anios, :pisos, :banos, :area_lote,
                    :colonia, :zona, :tipo, :operacion, :descripcion_corta, :url_fuente,
                    :fuente, :anio_scraping, :fecha_scraping, :hash_dedup)""",
                row,
            )
            self.conn.commit()
            self.n_nuevos += 1
            LOGGER.info("[%s] NUEVO %s | precio=%s area=%s colonia=%s",
                        self.fuente, url, row["precio"], row["area_construida"], row["colonia"])
            return "new"
        except sqlite3.Error as e:
            LOGGER.error("[%s] ERROR DB %s -> %s", self.fuente, url, e)
            self.n_errores += 1
            return "error"

    # ── Bucle principal de paginación ─────────────────────────────────────────
    def run(self) -> Dict[str, int]:
        """
        Recorre páginas hasta alcanzar `limite` anuncios nuevos+vistos, agotar
        páginas (0 cards), o llegar a `max_pages`. Devuelve los contadores.
        """
        LOGGER.info("=== INICIO scraper '%s' (limite=%d, max_pages=%d) ===",
                    self.fuente, self.limite, self.max_pages)
        vistos = 0  # anuncios procesados (nuevos + dups), tope contra `limite`
        try:
            for page in range(1, self.max_pages + 1):
                url = self.page_url(page)
                try:
                    html = self.fetch(url)
                except BlockedError as e:
                    LOGGER.error("[%s] %s — abortando portal.", self.fuente, e)
                    self.n_errores += 1
                    break

                if not html:
                    LOGGER.info("[%s] Página %d sin HTML; fin de paginación.", self.fuente, page)
                    break

                try:
                    cards = self.parse_cards(html, url)
                except Exception as e:  # un portal nunca debe tumbar el run
                    LOGGER.error("[%s] parse_cards falló en pág %d: %s", self.fuente, page, e)
                    self.n_errores += 1
                    cards = []

                if not cards:
                    LOGGER.info("[%s] Página %d sin anuncios; fin de paginación.", self.fuente, page)
                    break

                LOGGER.info("[%s] Página %d: %d anuncios.", self.fuente, page, len(cards))
                for rec in cards:
                    self.save_listing(rec)
                    vistos += 1
                    if vistos >= self.limite:
                        LOGGER.info("[%s] Límite de %d alcanzado.", self.fuente, self.limite)
                        break

                if vistos >= self.limite:
                    break
                self._sleep()
        finally:
            self.conn.close()

        resumen = {"nuevos": self.n_nuevos, "skips": self.n_skips, "errores": self.n_errores}
        LOGGER.info("=== FIN scraper '%s' -> %s ===", self.fuente, resumen)
        return resumen

    # ── Utilidades de parseo (formato mexicano) ───────────────────────────────
    @staticmethod
    def clean_text(s: Optional[str]) -> Optional[str]:
        if s is None:
            return None
        s = re.sub(r"\s+", " ", s).strip()
        return s or None

    @staticmethod
    def parse_money(s: Optional[str]) -> Optional[float]:
        """'$1,250,000 MN' / '1.250.000' / 'MXN 980000' -> 1250000.0 (None si no hay dígitos)."""
        if not s:
            return None
        txt = s.replace("\xa0", " ")
        # Quitar todo menos dígitos, comas y puntos.
        m = re.findall(r"[\d.,]+", txt)
        if not m:
            return None
        num = max(m, key=len)  # el bloque numérico más largo
        # Normalizar separadores de miles. En MX la coma suele ser miles.
        num = num.replace(",", "")
        # Si quedan varios puntos, tratarlos como miles.
        if num.count(".") > 1:
            num = num.replace(".", "")
        try:
            return float(num)
        except ValueError:
            return None

    @staticmethod
    def parse_int(s: Optional[str]) -> Optional[int]:
        if not s:
            return None
        m = re.search(r"\d+", s.replace(",", ""))
        return int(m.group()) if m else None

    @staticmethod
    def parse_float(s: Optional[str]) -> Optional[float]:
        """Extrae el primer número decimal de un texto ('120.5 m²' -> 120.5)."""
        if not s:
            return None
        m = re.search(r"\d+(?:[.,]\d+)?", s)
        if not m:
            return None
        try:
            return float(m.group().replace(",", "."))
        except ValueError:
            return None


class BlockedPortalScraper(BaseScraper):
    """
    Base para portales que bloquean el scraping directo con requests
    (Cloudflare 403, JS challenge, o firewall a IPs de datacenter).

    No falla en silencio: documenta la EVIDENCIA del bloqueo y, salvo que se
    pase probe=True, NO golpea el servidor (devuelve un resumen 'blocked').
    Cuando el bloqueo se resuelva (proxy residencial, cookies de una sesión real,
    o capturando vía la extensión de Chrome del proyecto), basta implementar
    page_url() + parse_cards() y poner BLOCKED = False para activarlo.
    """
    BLOCKED = True
    EVIDENCIA = "bloqueo no documentado"
    VIA_SUGERIDA = "usar la extensión de Chrome del proyecto o un proxy residencial"

    def run(self) -> Dict[str, int]:
        if self.BLOCKED:
            LOGGER.warning(
                "[%s] PORTAL BLOQUEADO — no se realizan requests. Evidencia: %s",
                self.fuente, self.EVIDENCIA,
            )
            LOGGER.warning("[%s] Vía sugerida para obtener datos: %s",
                           self.fuente, self.VIA_SUGERIDA)
            try:
                self.conn.close()
            except Exception:
                pass
            return {"nuevos": 0, "skips": 0, "errores": 0, "blocked": True}
        # Si alguien desactiva BLOCKED tras implementar el parser, corre normal.
        return super().run()
