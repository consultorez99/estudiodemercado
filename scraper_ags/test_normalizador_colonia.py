"""
test_normalizador_colonia.py — Tests de normalizar_colonia con los ejemplos del brief.

Corre sin dependencias:  python test_normalizador_colonia.py
(También lo colecta pytest si está instalado.)
"""

from normalizador_colonia import normalizar_colonia, reporte_normalizacion


def _n(texto):
    return normalizar_colonia(texto)


# ── Direcciones crudas / títulos: Otras + confiable=False ─────────────────────
def test_direccion_con_no_calle():
    r = _n("Av del Valle No.1238")
    assert r["colonia"] == "Otras (sin normalizar)"
    assert r["confiable"] is False
    assert r["metodo"] == "direccion_cruda"


def test_direccion_con_numero_suelto():
    r = _n("República de Panamá 118")
    assert r["colonia"] == "Otras (sin normalizar)"
    assert r["confiable"] is False
    assert r["metodo"] == "direccion_cruda"


def test_retorno_con_numero():
    r = _n("Retorno Amparo Tristán Medrano 214")
    assert r["colonia"] == "Otras (sin normalizar)"
    assert r["confiable"] is False
    assert r["metodo"] == "direccion_cruda"


def test_titulo_de_anuncio():
    r = _n("TROJES DEL NORTE POR ARROYO EL MOLINO 4 RECÁMARAS CON BAÑO CASA UNA")
    assert r["colonia"] == "Otras (sin normalizar)"
    assert r["confiable"] is False
    assert r["metodo"] in ("titulo_anuncio", "direccion_cruda")


# ── Match exacto (case/acento-insensible, quita prefijos) ─────────────────────
def test_exacto_simple():
    r = _n("Pocitos")
    assert r["colonia"] == "Pocitos"
    assert r["confiable"] is True
    assert r["metodo"] == "exacto"


def test_exacto_quita_prefijo_fraccionamiento():
    r = _n("Fraccionamiento Rancho Santa Mónica")
    assert r["colonia"] == "Rancho Santa Mónica"
    assert r["confiable"] is True
    assert r["metodo"] == "exacto"


def test_exacto_quita_prefijo_condominio_residencial():
    r = _n("Condominio Residencial las Plazas")
    assert r["colonia"] == "Residencial Las Plazas"
    assert r["confiable"] is True


def test_exacto_sin_acentos_en_entrada():
    # Entrada sin acentos debe matchear el canónico con acentos.
    r = _n("jesus maria centro")
    assert r["colonia"] == "Jesús María Centro"
    assert r["confiable"] is True


def test_exacto_con_sufijo_ciudad():
    # "Centro SCT Aguascalientes" -> quita sufijo ciudad -> "Centro SCT".
    r = _n("Centro SCT Aguascalientes")
    assert r["colonia"] == "Centro SCT"
    assert r["confiable"] is True


def test_exacto_con_ordinal_no_se_confunde_con_direccion():
    # El "1" de "1a Sección" NO debe marcarla como dirección (exacto va primero).
    r = _n("Villas de La Cantera 1a Sección")
    assert r["colonia"] == "Villas de La Cantera 1a Sección"
    assert r["confiable"] is True
    assert r["metodo"] == "exacto"


def test_exacto_mojibake_entrada():
    # Mojibake en la entrada se repara antes de matchear.
    r = _n("Jes√∫s Mar√≠a Centro")
    assert r["colonia"] == "Jesús María Centro"
    assert r["confiable"] is True


# ── Fuzzy (typos/variantes) ───────────────────────────────────────────────────
def test_fuzzy_typo():
    r = _n("Rancho Santa Monika")  # typo -> fuzzy
    assert r["colonia"] == "Rancho Santa Mónica"
    assert r["confiable"] is True
    assert r["metodo"] == "fuzzy"


# ── Fallbacks de ciudad / vacíos ──────────────────────────────────────────────
def test_fallback_ciudad():
    r = _n("Ciudad de Aguascalientes")
    assert r["colonia"] == "Otras (sin normalizar)"
    assert r["confiable"] is False
    assert r["metodo"] == "fallback_ciudad"


def test_residencial_bare_es_vacio():
    r = _n("Residencial")  # solo el descriptor -> sin nombre
    assert r["colonia"] == "Otras (sin normalizar)"
    assert r["confiable"] is False


def test_none_y_vacio():
    for x in (None, "", "   "):
        r = _n(x)
        assert r["colonia"] == "Otras (sin normalizar)"
        assert r["confiable"] is False
        assert r["metodo"] == "vacio"


def test_sin_match_desconocida():
    r = _n("Colonia Que No Existe Xyz")
    assert r["colonia"] == "Otras (sin normalizar)"
    assert r["confiable"] is False
    assert r["metodo"] == "sin_match"


# ── Reporte ───────────────────────────────────────────────────────────────────
def test_reporte_no_lanza():
    txt = reporte_normalizacion(
        ["Pocitos", "Av del Valle No.1238", "Ciudad de Aguascalientes",
         "Rancho Santa Monika", None])
    assert "REPORTE DE NORMALIZACIÓN" in txt
    assert "Confiables:" in txt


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
        except Exception as e:  # noqa: BLE001
            fallos += 1
            print("  ✗ %s -> ERROR %s: %s" % (fn.__name__, type(e).__name__, e))
    print("\n%d/%d tests OK" % (len(fns) - fallos, len(fns)))
    return fallos


if __name__ == "__main__":
    import sys
    sys.exit(1 if _run() else 0)
