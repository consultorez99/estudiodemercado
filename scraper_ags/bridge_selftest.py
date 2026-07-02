"""
bridge_selftest.py — Valida el PROTOCOLO del puente sin necesitar Chrome.

Levanta un hilo que imita a la extensión: hace long-poll a /pending, "abre" la
URL (con requests, porque httpbin no está bloqueado) y devuelve el HTML por
/response. Mientras, el hilo principal usa chrome_bridge.fetch() como lo haría
un scraper. Sirve para probar la plomería; el bypass real de Cloudflare lo hace
la extensión dentro del navegador del usuario.

Requiere que el servidor esté corriendo:  python chrome_bridge.py
"""
import json
import threading
import time
from urllib import request as urlrequest

import requests

import chrome_bridge as cb

STOP = threading.Event()


def fake_extension():
    """Imita el background.js: long-poll /pending -> fetch -> POST /response."""
    while not STOP.is_set():
        try:
            r = urlrequest.urlopen(cb.BASE_URL + "/pending?wait=5", timeout=8)
            job = json.loads(r.read().decode("utf-8"))
        except Exception:
            time.sleep(0.5)
            continue
        if job.get("status") == "empty" or not job.get("url"):
            continue
        rid, url = job["request_id"], job["url"]
        try:
            html = requests.get(url, timeout=15).text
            payload = {"request_id": rid, "html": html}
        except Exception as e:
            payload = {"request_id": rid, "error": str(e)}
        data = json.dumps(payload).encode("utf-8")
        req = urlrequest.Request(cb.BASE_URL + "/response", data=data,
                                 headers={"Content-Type": "application/json"}, method="POST")
        urlrequest.urlopen(req, timeout=10)


def main():
    if not cb.is_available():
        raise SystemExit("❌ Servidor no disponible. Corre: python chrome_bridge.py")

    t = threading.Thread(target=fake_extension, daemon=True)
    t.start()
    try:
        print("Pidiendo https://httpbin.org/html vía el puente...")
        t0 = time.time()
        html = cb.fetch("https://httpbin.org/html", timeout=30)
        dt = time.time() - t0
        ok = "<h1>Herman Melville - Moby-Dick</h1>" in html
        print("  recibido %d chars en %.1fs" % (len(html), dt))
        print("  primeros 200 chars:")
        print("  " + repr(html[:200]))
        print("  contiene marcador esperado:", ok)
        print("\n✅ PROTOCOLO OK" if ok else "\n❌ HTML inesperado")
    finally:
        STOP.set()


if __name__ == "__main__":
    main()
