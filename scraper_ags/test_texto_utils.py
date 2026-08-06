"""
test_texto_utils.py — Tests de reparar_mojibake con casos reales de la base.

Corre sin dependencias:  python test_texto_utils.py
(También lo colecta pytest si está instalado.)
"""

from texto_utils import reparar_mojibake, sanear_texto


# ── Casos exigidos por el brief (mojibake Mac Roman de la base de la app) ──────
def test_jesus_maria_macroman():
    assert reparar_mojibake("Jes√∫s Mar√≠a") == "Jesús María"


def test_barbara_macroman():
    assert reparar_mojibake("B√°rbara") == "Bárbara"


def test_pocitos_no_se_altera():
    # Texto ya-correcto: NO debe cambiar.
    assert reparar_mojibake("Pocitos") == "Pocitos"


# ── Robustez extra ────────────────────────────────────────────────────────────
def test_texto_correcto_con_acentos_intacto():
    # Acentos legítimos no son señal de mojibake; se conservan.
    for ok in ("Jesús María", "Bárbara", "Rancho Santa Mónica",
               "Misión del Campanario", "Viña Antigua", "Vistas del Sáuz"):
        assert reparar_mojibake(ok) == ok, ok


def test_patron_latin1_clasico():
    # El otro patrón de doble codificación (bytes UTF-8 leídos como Latin-1/cp1252).
    assert reparar_mojibake("JesÃºs MarÃ­a") == "Jesús María"
    assert reparar_mojibake("BÃ¡rbara") == "Bárbara"


def test_enie_y_otros():
    assert reparar_mojibake("Espa√±a") == "España"       # mac-roman
    assert reparar_mojibake("EspaÃ±a") == "España"       # latin-1


def test_none_y_vacio():
    assert reparar_mojibake("") == ""
    assert reparar_mojibake(None) is None  # type: ignore[arg-type]


def test_sanear_texto_colapsa_espacios_y_repara():
    assert sanear_texto("  Jes√∫s   Mar√≠a  ") == "Jesús María"
    assert sanear_texto(None) is None
    assert sanear_texto("   ") is None


def _run():
    fns = [v for k, v in sorted(globals().items())
           if k.startswith("test_") and callable(v)]
    fallos = 0
    for fn in fns:
        try:
            fn()
            print("  ✓ %s" % fn.__name__)
        except AssertionError as e:
            fallos += 1
            print("  ✗ %s -> %s" % (fn.__name__, e))
    print("\n%d/%d tests OK" % (len(fns) - fallos, len(fns)))
    return fallos


if __name__ == "__main__":
    import sys
    sys.exit(1 if _run() else 0)
