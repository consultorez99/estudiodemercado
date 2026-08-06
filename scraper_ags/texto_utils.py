"""
texto_utils.py — Saneamiento de texto en el ORIGEN (scraper), antes de que los
datos lleguen a la app de estudio de mercado.

Problema que resuelve
---------------------
En la base de la app "Jesús María" aparecía como "Jes√∫s Mar√≠a" y "Bárbara" como
"B√°rbara": doble codificación. Los bytes UTF-8 correctos (ej. ú = 0xC3 0xBA) se
re-interpretan con OTRO codec de un solo byte y se vuelven a guardar, produciendo
mojibake.

OJO — el patrón real observado es **Mac Roman**, no Latin-1:
    "ú".encode("utf-8")               -> b"\\xc3\\xba"
    b"\\xc3\\xba".decode("mac-roman")  -> "√∫"     (lo que se ve en la app)
    b"\\xc3\\xba".decode("latin-1")    -> "Ãº"     (el patrón "clásico")

Por eso `reparar_mojibake` prueba varios codecs (cp1252, mac-roman, latin-1) y se
queda con la reconstrucción que ELIMINE señales de mojibake. Revertir "√∫" con
latin-1 (`.encode("latin-1")`) lanzaría UnicodeEncodeError porque '√' (U+221A) no
existe en Latin-1; el try/except lo captura y no toca el texto. Mac Roman sí lo
revierte. La función cubre ambos patrones para no depender del origen del mojibake.

Diseño defensivo
----------------
* Idempotente: texto ya correcto ("Pocitos", "Jesús María") se devuelve intacto.
* Nunca lanza: si ninguna reconstrucción mejora, devuelve el original sin tocar.
* Se aplica a TODO campo de texto libre en el punto de extracción/persistencia
  (ver base_scraper.save_listing) y como último saneo en export_para_app.py.

Solo stdlib. Compatible con Python 3.9+.
"""

from typing import Optional

# Caracteres que casi nunca aparecen en texto español legítimo de Aguascalientes
# pero SÍ son la firma de una doble codificación:
#   'Ã' (0xC3) -> byte líder de todo acento UTF-8 re-decodificado como Latin-1/cp1252.
#   '√' (U+221A) -> el mismo 0xC3 re-decodificado como Mac Roman.
#   'Â' (0xC2) -> byte líder de NBSP, ©, °, etc. mal decodificados (Latin-1/cp1252).
# Basta UNA de estas señales para intentar reparar; su AUSENCIA => no se toca nada.
_SENALES_MOJIBAKE = ("Ã", "Â", "√", "â€", " Â", "�")

# Codecs candidatos para revertir la doble codificación, en orden de preferencia.
# cp1252 primero (superset de latin-1, el mojibake más común en Windows/Excel);
# mac-roman para el patrón "√∫"/"√≠" observado en la base de la app.
_CODECS_REVERSA = ("cp1252", "mac-roman", "latin-1")


def _tiene_senal_mojibake(texto: str) -> bool:
    return any(sig in texto for sig in _SENALES_MOJIBAKE)


def _score_mojibake(texto: str) -> int:
    """Cuenta señales de mojibake. Menor = texto más limpio."""
    return sum(texto.count(sig) for sig in _SENALES_MOJIBAKE)


def reparar_mojibake(texto: str) -> str:
    """
    Detecta y revierte doble codificación UTF-8 (mac-roman o latin-1/cp1252).

    Estrategia: solo intenta reparar si el texto muestra señales de mojibake; prueba
    cada codec candidato (`texto.encode(codec).decode('utf-8')` en try/except) y se
    queda con la reconstrucción que MENOS señales de mojibake deje. Si ninguna
    mejora, devuelve el original SIN alterar.

    Ejemplos:
        reparar_mojibake("Jes√∫s Mar√≠a") -> "Jesús María"   (mac-roman)
        reparar_mojibake("B√°rbara")      -> "Bárbara"        (mac-roman)
        reparar_mojibake("JesÃºs")        -> "Jesús"          (latin-1/cp1252)
        reparar_mojibake("Pocitos")       -> "Pocitos"        (intacto)
    """
    if not texto or not isinstance(texto, str):
        return texto
    if not _tiene_senal_mojibake(texto):
        return texto

    mejor = texto
    mejor_score = _score_mojibake(texto)
    for codec in _CODECS_REVERSA:
        try:
            candidato = texto.encode(codec).decode("utf-8")
        except (UnicodeEncodeError, UnicodeDecodeError):
            # p.ej. '√' no es codificable en latin-1 -> se ignora ese codec.
            continue
        score = _score_mojibake(candidato)
        if score < mejor_score:
            mejor, mejor_score = candidato, score
    return mejor


def sanear_texto(texto: Optional[str]) -> Optional[str]:
    """
    Saneo defensivo de un campo de texto libre: repara mojibake y colapsa espacios.
    Passthrough de None. Pensado para el punto de extracción (colonia, zona,
    descripción). No altera el contenido semántico, solo la codificación/espacios.
    """
    if texto is None:
        return None
    reparado = reparar_mojibake(texto)
    # Colapsar espacios/saltos sin tocar acentos ya corregidos.
    return " ".join(reparado.split()) or None
