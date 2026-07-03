"""
chrome_bridge.py — Puente local entre los scrapers y el navegador Chrome del usuario.

Problema: inmuebles24 / vivanuncios / propiedades bloquean requests que salen de
una IP de datacenter (Cloudflare 403, "Just a moment...", o tarpit). Solución:
en vez de `requests.get(url)`, los scrapers bloqueados llaman `chrome_bridge.fetch(url)`,
que ruteia la petición a través de una extensión de Chrome corriendo en el navegador
del propio usuario (su IP residencial, sus cookies, su fingerprint real, JS ejecutado).

ARQUITECTURA
    scraper  --fetch(url)-->  [servidor local :9999]  <--polling--  extensión Chrome
                                                       --HTML-->

    1. fetch(url): POST /request  -> encola {url, request_id}
    2. extensión:  GET  /pending  -> recibe la URL pendiente (long-poll)
    3. extensión abre la URL en una tab, espera render+JS, extrae outerHTML
    4. extensión:  POST /response -> entrega {request_id, html}
    5. fetch(url): GET  /result   -> recupera el HTML y lo devuelve como string

DOS MODOS EN EL MISMO ARCHIVO
    * `python chrome_bridge.py`  -> arranca el SERVIDOR (lo dejas corriendo).
    * `import chrome_bridge; chrome_bridge.fetch(url)`  -> CLIENTE (desde un scraper).

Solo stdlib (http.server, urllib, threading). Compatible con Python 3.9+.

Endpoints HTTP
    POST /request   {"url","request_id"?}      -> {"request_id","status":"queued"}
    GET  /pending   ?wait=<seg>                -> {"request_id","url"} | {"status":"empty"}
    POST /response  {"request_id","html"|"error"} -> {"status":"ok"}
    GET  /result    ?request_id=&wait=<seg>     -> {"html"} | {"error"} | {"status":"pending"}
    GET  /health                                -> {"status":"ok", ...}
"""

import json
import os
import threading
import time
import uuid
from collections import OrderedDict
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib import request as urlrequest
from urllib.parse import urlparse, parse_qs

HOST = "127.0.0.1"
PORT = int(os.environ.get("CHROME_BRIDGE_PORT", "9999"))
BASE_URL = "http://%s:%d" % (HOST, PORT)

DEFAULT_TIMEOUT = 30          # seg que fetch() espera el HTML de la extensión
SERVER_LONGPOLL_MAX = 25      # tope que el servidor retiene /pending y /result
RESULT_TTL = 120             # seg antes de descartar un result no recogido


# ── Excepciones públicas ──────────────────────────────────────────────────────
class ChromeBridgeError(Exception):
    """Error genérico del puente."""


class ChromeBridgeNotAvailable(ChromeBridgeError):
    """El servidor del puente no responde (no está corriendo o Chrome desconectado)."""


class ChromeBridgeTimeout(ChromeBridgeError):
    """La extensión no entregó el HTML dentro del tiempo límite."""


# ══════════════════════════════════════════════════════════════════════════════
#  LADO SERVIDOR
# ══════════════════════════════════════════════════════════════════════════════
class _State:
    def __init__(self):
        self.cond = threading.Condition()
        self.pending = OrderedDict()   # request_id -> {"url", "ts"}
        self.inflight = {}             # request_id -> url (tomado por la extensión)
        self.results = {}              # request_id -> {"html"} | {"error"}
        self.results_ts = {}           # request_id -> ts (para GC)
        self.last_poll = 0.0           # última vez que la extensión hizo /pending


_state = _State()


def _gc_loop():
    """Descarta results viejos no recogidos para no crecer sin límite."""
    while True:
        time.sleep(30)
        now = time.time()
        with _state.cond:
            viejos = [rid for rid, ts in _state.results_ts.items() if now - ts > RESULT_TTL]
            for rid in viejos:
                _state.results.pop(rid, None)
                _state.results_ts.pop(rid, None)


class _Handler(BaseHTTPRequestHandler):
    server_version = "ChromeBridge/1.0"

    # Silenciar el log ruidoso por defecto de BaseHTTPRequestHandler.
    def log_message(self, fmt, *args):
        return

    # ── helpers ──
    def _send(self, code, obj):
        body = json.dumps(obj).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Access-Control-Allow-Origin", "*")
        self.end_headers()
        try:
            self.wfile.write(body)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def _read_json(self):
        try:
            length = int(self.headers.get("Content-Length", 0) or 0)
        except ValueError:
            length = 0
        raw = self.rfile.read(length) if length else b""
        if not raw:
            return {}
        try:
            return json.loads(raw.decode("utf-8"))
        except (ValueError, UnicodeDecodeError):
            return {}

    # CORS preflight (la extensión hace fetch con Content-Type JSON).
    def do_OPTIONS(self):
        self.send_response(204)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.end_headers()

    # ── GET ──
    def do_GET(self):
        parsed = urlparse(self.path)
        path, qs = parsed.path, parse_qs(parsed.query)
        if path == "/health":
            with _state.cond:
                last_poll = _state.last_poll
                pend = len(_state.pending)
            ext_seen = (time.time() - last_poll) < 10 if last_poll else False
            return self._send(200, {
                "status": "ok",
                "extension_conectada": ext_seen,
                "pendientes": pend,
            })
        if path == "/pending":
            return self._handle_pending(qs)
        if path == "/result":
            return self._handle_result(qs)
        return self._send(404, {"error": "ruta no encontrada"})

    # ── POST ──
    def do_POST(self):
        path = urlparse(self.path).path
        if path == "/request":
            return self._handle_request()
        if path == "/response":
            return self._handle_response()
        return self._send(404, {"error": "ruta no encontrada"})

    # ── lógica de endpoints ──
    def _handle_request(self):
        data = self._read_json()
        url = (data.get("url") or "").strip()
        if not url:
            return self._send(400, {"error": "falta 'url'"})
        rid = data.get("request_id") or str(uuid.uuid4())
        with _state.cond:
            _state.pending[rid] = {"url": url, "ts": time.time()}
            _state.cond.notify_all()
        self._send(200, {"request_id": rid, "status": "queued"})

    def _handle_pending(self, qs):
        try:
            wait = float(qs.get("wait", ["0"])[0] or 0)
        except ValueError:
            wait = 0.0
        deadline = time.time() + min(wait, SERVER_LONGPOLL_MAX)
        with _state.cond:
            _state.last_poll = time.time()
            while True:
                if _state.pending:
                    rid, info = _state.pending.popitem(last=False)  # el más antiguo
                    _state.inflight[rid] = info["url"]
                    return self._send(200, {"request_id": rid, "url": info["url"]})
                remaining = deadline - time.time()
                if remaining <= 0:
                    return self._send(200, {"status": "empty"})
                _state.cond.wait(timeout=remaining)

    def _handle_response(self):
        data = self._read_json()
        rid = data.get("request_id")
        if not rid:
            return self._send(400, {"error": "falta 'request_id'"})
        with _state.cond:
            err = data.get("error")
            if err:
                _state.results[rid] = {"error": err}
            else:
                _state.results[rid] = {"html": data.get("html", "")}
            _state.results_ts[rid] = time.time()
            _state.inflight.pop(rid, None)
            _state.cond.notify_all()
        self._send(200, {"status": "ok"})

    def _handle_result(self, qs):
        rid = (qs.get("request_id", [None])[0])
        if not rid:
            return self._send(400, {"error": "falta 'request_id'"})
        try:
            wait = float(qs.get("wait", ["0"])[0] or 0)
        except ValueError:
            wait = 0.0
        deadline = time.time() + min(wait, SERVER_LONGPOLL_MAX)
        with _state.cond:
            while True:
                if rid in _state.results:
                    res = _state.results.pop(rid)
                    _state.results_ts.pop(rid, None)
                    return self._send(200, res)
                remaining = deadline - time.time()
                if remaining <= 0:
                    return self._send(200, {"status": "pending"})
                _state.cond.wait(timeout=remaining)


def run_server():
    threading.Thread(target=_gc_loop, daemon=True).start()
    httpd = ThreadingHTTPServer((HOST, PORT), _Handler)
    print("Chrome bridge escuchando en %s" % BASE_URL)
    print("Carga la extensión en chrome://extensions y déjala activa.")
    print("Ctrl+C para detener.")
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\nDeteniendo chrome bridge...")
        httpd.shutdown()


# ══════════════════════════════════════════════════════════════════════════════
#  LADO CLIENTE  (lo usan los scrapers)
# ══════════════════════════════════════════════════════════════════════════════
def _get(path, timeout=5):
    req = urlrequest.Request(BASE_URL + path, method="GET")
    with urlrequest.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read().decode("utf-8"))


def _post(path, payload, timeout=5):
    data = json.dumps(payload).encode("utf-8")
    req = urlrequest.Request(BASE_URL + path, data=data,
                             headers={"Content-Type": "application/json"}, method="POST")
    with urlrequest.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read().decode("utf-8"))


def is_available():
    """True si el servidor del puente responde /health."""
    try:
        return _get("/health", timeout=3).get("status") == "ok"
    except Exception:
        return False


def health():
    """Devuelve el dict de /health o lanza ChromeBridgeNotAvailable."""
    try:
        return _get("/health", timeout=3)
    except Exception as e:
        raise ChromeBridgeNotAvailable(
            "Chrome bridge no disponible. Abre Chrome con la extensión activa y corre: "
            "python chrome_bridge.py"
        ) from e


def fetch(url, timeout=DEFAULT_TIMEOUT):
    """
    Pide a la extensión de Chrome que abra `url` y devuelve su HTML renderizado.

    Lanza:
        ChromeBridgeNotAvailable — el servidor no responde (no corre / Chrome off).
        ChromeBridgeTimeout      — la extensión no entregó HTML en `timeout` seg.
        ChromeBridgeError        — la extensión reportó otro error.
    """
    if not is_available():
        raise ChromeBridgeNotAvailable(
            "Chrome bridge no disponible. Abre Chrome con la extensión activa y corre: "
            "python chrome_bridge.py"
        )

    rid = str(uuid.uuid4())
    _post("/request", {"url": url, "request_id": rid})

    deadline = time.time() + timeout
    while time.time() < deadline:
        remaining = deadline - time.time()
        wait_s = max(1, min(10, int(remaining)))
        try:
            res = _get("/result?request_id=%s&wait=%d" % (rid, wait_s),
                       timeout=wait_s + 5)
        except Exception as e:
            raise ChromeBridgeNotAvailable(
                "Se perdió la conexión con el chrome bridge: %s" % e
            ) from e
        if "html" in res:
            return res["html"]
        if "error" in res:
            if str(res["error"]).lower() == "timeout":
                raise ChromeBridgeTimeout(
                    "La extensión reportó timeout cargando %s" % url)
            raise ChromeBridgeError("Error de la extensión: %s" % res["error"])
        # status == "pending" -> seguir esperando
    raise ChromeBridgeTimeout(
        "chrome_bridge.fetch agotó %ss esperando %s. ¿La extensión está activa "
        "y conectada? (revisa /health -> extension_conectada)" % (timeout, url))


# ══════════════════════════════════════════════════════════════════════════════
#  MIXIN PARA SCRAPERS BLOQUEADOS
# ══════════════════════════════════════════════════════════════════════════════
class BridgeFetchMixin:
    """
    Mezcla para scrapers que deben rutear por Chrome en lugar de requests.
    Sobreescribe fetch() para usar el puente y verifica disponibilidad antes de correr.

    Uso:  class XScraper(BridgeFetchMixin, BlockedPortalScraper): ...
    El MRO hace que self.fetch() resuelva a esta versión.
    """
    bridge_timeout = 45

    def fetch(self, url):
        # Devuelve HTML o None (None corta la paginación en BaseScraper.run).
        try:
            return fetch(url, timeout=self.bridge_timeout)
        except ChromeBridgeTimeout as e:
            # Un timeout puntual no debe matar el portal; se trata como "sin HTML".
            from base_scraper import LOGGER
            LOGGER.warning("[%s] bridge timeout: %s", getattr(self, "fuente", "?"), e)
            return None

    def run(self):
        from base_scraper import LOGGER
        if not is_available():
            LOGGER.error(
                "[%s] Chrome bridge no disponible. Corre `python chrome_bridge.py` "
                "y carga la extensión. Portal omitido.", getattr(self, "fuente", "?"))
            try:
                self.conn.close()
            except Exception:
                pass
            return {"nuevos": 0, "skips": 0, "errores": 0,
                    "blocked": True, "reason": "bridge no disponible"}
        return super().run()


class CurlThenBridgeMixin:
    """
    fetch() para portales Navent detrás de Cloudflare:
      1) curl_cffi impersonando el fingerprint TLS de Chrome (headless, sin navegador).
      2) chrome_bridge (navegador real) como FALLBACK si curl_cffi es bloqueado
         y el puente está disponible.

    Uso:  class XScraper(CurlThenBridgeMixin, BlockedPortalScraper): ...
    """
    bridge_timeout = 45
    curl_impersonate = "chrome"

    def fetch(self, url):
        html = self._fetch_curl(url)
        if html:
            return html
        from base_scraper import LOGGER
        fuente = getattr(self, "fuente", "?")
        if is_available():
            LOGGER.warning("[%s] curl_cffi no pasó; fallback al bridge: %s", fuente, url)
            try:
                return fetch(url, timeout=self.bridge_timeout)
            except ChromeBridgeError as e:
                LOGGER.error("[%s] fallback bridge falló: %s", fuente, e)
                return None
        LOGGER.error("[%s] curl_cffi bloqueado y bridge no disponible: %s", fuente, url)
        return None

    def _fetch_curl(self, url):
        from base_scraper import LOGGER
        fuente = getattr(self, "fuente", "?")
        try:
            from curl_cffi import requests as creq
        except ImportError:
            LOGGER.warning("[%s] curl_cffi no instalado; saltando al bridge.", fuente)
            return None
        try:
            r = creq.get(url, impersonate=self.curl_impersonate,
                         timeout=getattr(self, "timeout", 25))
        except Exception as e:  # errores de red/curl no deben tumbar el run
            LOGGER.warning("[%s] curl_cffi excepción %s -> %s", fuente, url, e)
            return None
        # curl_cffi hereda el mismo default de requests: si el servidor no declara
        # charset, adivina latin-1 y acentos/ñ salen corruptos (ver base_scraper.py).
        # Estos portales sirven UTF-8 real; forzarlo evita colonias como
        # "Concepciv=n" en vez de "Concepción" en el CSV exportado.
        if not r.encoding or r.encoding.lower() in ("iso-8859-1", "latin-1"):
            r.encoding = getattr(r, "apparent_encoding", None) or "utf-8"
        if r.status_code == 200 and self._curl_content_ok(r.text):
            LOGGER.info("[%s] curl_cffi OK 200 (%d bytes) %s", fuente, len(r.text), url)
            return r.text
        LOGGER.warning("[%s] curl_cffi status=%s len=%d (no válido) %s",
                       fuente, r.status_code, len(r.text), url)
        return None

    @staticmethod
    def _curl_content_ok(html: str) -> bool:
        """Distingue la página real (~600KB+) del interstitial de Cloudflare (~2KB)."""
        cabeza = html[:3000].lower()
        if any(s in cabeza for s in
               ("attention required", "challenge validation", "just a moment")):
            return False
        return len(html) > 50000


if __name__ == "__main__":
    run_server()
