"""
bridge_capture.py — Captura el HTML de una URL vía chrome_bridge y lo guarda.

Úsalo con el servidor corriendo (`python chrome_bridge.py`) y la extensión
cargada/activa en Chrome. Sirve para inspeccionar la estructura real de un portal
y afinar su parse_cards().

Uso:
    python bridge_capture.py <url> [archivo_salida.html]

Ejemplos:
    python bridge_capture.py https://www.inmuebles24.com/inmuebles-en-venta-en-aguascalientes.html
    python bridge_capture.py https://propiedades.com/aguascalientes/venta prop.html
"""
import sys

import chrome_bridge as cb


def main():
    if len(sys.argv) < 2:
        print(__doc__)
        raise SystemExit(1)
    url = sys.argv[1]
    out = sys.argv[2] if len(sys.argv) > 2 else "captura.html"

    if not cb.is_available():
        raise SystemExit(
            "❌ Chrome bridge no disponible.\n"
            "   1) Corre en otra terminal:  python chrome_bridge.py\n"
            "   2) Carga la extensión en chrome://extensions (Load unpacked -> carpeta extension/)\n"
            "   3) Verifica /health -> extension_conectada: true"
        )
    h = cb.health()
    if not h.get("extension_conectada"):
        print("⚠️  El servidor responde pero la extensión no está haciendo polling.")
        print("   Carga/activa la extensión y reintenta. Continúo de todos modos...")

    print("Capturando %s (puede tardar si hay challenge de Cloudflare)..." % url)
    html = cb.fetch(url, timeout=60)
    with open(out, "w", encoding="utf-8") as f:
        f.write(html)

    print("\n✅ Guardado %d caracteres en %s" % (len(html), out))
    print("\n--- primeros 200 caracteres ---")
    print(html[:200])
    print("\n--- señales rápidas ---")
    low = html.lower()
    print("  JSON-LD presente:", "application/ld+json" in low)
    print("  __NEXT_DATA__ presente:", "__next_data__" in low)
    print("  parece challenge Cloudflare:", any(s in low for s in
          ["just a moment", "attention required", "challenge-platform"]))


if __name__ == "__main__":
    main()
