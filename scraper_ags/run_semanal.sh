#!/usr/bin/env bash
#
# run_semanal.sh — Corrida semanal del pipeline de scraping AGS.
#   1) activa el venv
#   2) scrapea inmuebles24 + lamudi (límite 200/portal)
#   3) exporta el CSV del modelo (solo colonias confiables)
#   4) imprime fecha + total en DB + total exportados válidos
#   5) hace append del resumen a logs/historial.log
#
# ⚠️ inmuebles24 requiere el chrome_bridge + la extensión de Chrome activos en una
#    sesión gráfica (no funciona en un cron "headless"). Si no están, inmuebles24
#    se omite solo (0 nuevos) y lamudi sigue funcionando por requests directo.

set -uo pipefail

# Directorio de este script = raíz del pipeline (rutas absolutas para cron).
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$DIR" || exit 1

mkdir -p "$DIR/logs"
LOG="$DIR/logs/historial.log"
DB="$DIR/listings_ags.db"
CSV="$DIR/listings_modelo.csv"
PY="$DIR/.venv/bin/python"

# 1) Activar el venv.
# shellcheck disable=SC1091
source "$DIR/.venv/bin/activate"

FECHA="$(date '+%Y-%m-%d %H:%M:%S')"
echo "===== run_semanal.sh  $FECHA ====="

# 1.5) Esperar a que la red/DNS estén listos. La Mac puede despertar para el job
#      antes de que el WiFi levante -> sin esto, lamudi falla con error de DNS.
espera_red() {
    local intentos=30 i=1
    while [ "$i" -le "$intentos" ]; do
        if curl -sSf --max-time 8 -o /dev/null https://www.google.com 2>/dev/null; then
            echo "Red lista (intento $i)."
            return 0
        fi
        echo "Red no lista (intento $i/$intentos); esperando 10s..."
        sleep 10
        i=$((i + 1))
    done
    echo "⚠️  Red no disponible tras $intentos intentos; se intenta de todos modos."
    return 1
}
espera_red

# 2) Scraping (secuencial).
python main.py --portales inmuebles24,lamudi,vivanuncios --limite 200

# 3) Marcar colonia_confiable en las filas nuevas (las default a 1 sin verificar).
python marcar_colonia_confiable.py

# 4) Exportar CSV del modelo (solo colonias confiables).
python export_con_flag.py --solo-confiables

# 4) Resumen: total en DB y total exportados válidos.
TOTAL_DB="$("$PY" -c "import sqlite3; print(sqlite3.connect('$DB').execute('SELECT COUNT(*) FROM listings').fetchone()[0])" 2>/dev/null || echo 'ERR')"
if [ -f "$CSV" ]; then
    VALIDOS=$(( $(wc -l < "$CSV") - 1 ))   # filas del CSV menos el header
else
    VALIDOS=0
fi

RESUMEN="[$FECHA] total_db=$TOTAL_DB  validos_exportados=$VALIDOS"

echo ""
echo "----- RESUMEN -----"
echo "Fecha:               $FECHA"
echo "Total en DB:         $TOTAL_DB"
echo "Exportados válidos:  $VALIDOS"

# 5) Append (no sobreescribe) al historial.
echo "$RESUMEN" >> "$LOG"
echo "(resumen agregado a $LOG)"
