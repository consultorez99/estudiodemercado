# Automatización del scraper — checklist y referencia

Corrida semanal del pipeline (scrape → flags de calidad → export) todos los
**lunes a las 8:00 am** vía `launchd`.

## Piezas

| Archivo | Qué hace |
|---|---|
| `run_semanal.sh` | espera red → `main.py` (inmuebles24+lamudi, límite 200) → `marcar_colonia_confiable.py` → `export_con_flag.py --solo-confiables` → resumen a `logs/historial.log` |
| `com.archivist.runsemanal.plist` | LaunchAgent: dispara `run_semanal.sh` los lunes 8am |
| `com.archivist.chromebridge.plist` | LaunchAgent: mantiene vivo `chrome_bridge.py` (servidor `:9999`) |

## Instalación (una vez)

```bash
# 1) Agente semanal (lunes 8am)
cp com.archivist.runsemanal.plist ~/Library/LaunchAgents/
launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.archivist.runsemanal.plist

# 2) Agente del puente (servidor :9999 siempre vivo)
cp com.archivist.chromebridge.plist ~/Library/LaunchAgents/
launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.archivist.chromebridge.plist

# 3) Verificar que ambos están cargados
launchctl list | grep archivist
```

macOS extra (una vez):
- **Full Disk Access** para que los jobs accedan a archivos: Ajustes → Privacidad y seguridad → Acceso total al disco → agrega `/usr/sbin/cron` y tu terminal.
- **Despertar la Mac** para el job: `sudo pmset repeat wake M 07:55:00`

## Qué corre solo y qué NO

- ✅ **Calendario lunes 8am** — automático.
- ✅ **Espera de red** — el script aguarda a que el WiFi/DNS levanten antes de scrapear (evita el fallo de DNS al despertar).
- ✅ **lamudi** — automático (requests directo).
- ✅ **inmuebles24** — automático **headless** vía `curl_cffi` (impersona el fingerprint TLS de Chrome; pasa el Cloudflare 403 sin navegador). **Ya NO necesita Chrome abierto.**
- ✅ **Servidor del puente `:9999`** — automático (agente chromebridge); ahora es solo **fallback** de inmuebles24 por si Cloudflare endurece.

### El puente (Chrome + extensión) es ahora OPCIONAL
inmuebles24 corre solo con curl_cffi. El puente solo hace falta si:
- curl_cffi vuelve a ser bloqueado por Cloudflare (fallback automático), o
- quieres intentar **propiedades.com** (challenge JS que curl no resuelve) o **vivanuncios**.

Si dejas Chrome abierto con la extensión, el fallback existe; si no, inmuebles24 igual corre por curl_cffi.

## Verificar que corrió

```bash
launchctl list | grep archivist        # PID/estado; status 0 = último run OK
cat logs/historial.log                  # una línea por corrida: fecha, total_db, válidos
```

Logs detallados:
- `logs/historial.log` — resumen por corrida (append).
- `logs/launchd.out.log` / `logs/launchd.err.log` — salida completa del job semanal.
- `logs/bridge.out.log` / `logs/bridge.err.log` — servidor del puente.
- `logs/scraping.log` — cada request del scraper.

## Comandos útiles

```bash
# Disparar la corrida YA sin esperar al lunes (abre pestañas si Chrome+bridge están arriba)
launchctl kickstart -k gui/$(id -u)/com.archivist.runsemanal

# ¿El puente responde?
curl -s localhost:9999/health          # "extension_conectada": true si Chrome+extensión están listos

# Correr el pipeline manualmente
./run_semanal.sh
```

## Desinstalar / pausar

```bash
launchctl bootout gui/$(id -u)/com.archivist.runsemanal
launchctl bootout gui/$(id -u)/com.archivist.chromebridge
rm ~/Library/LaunchAgents/com.archivist.runsemanal.plist
rm ~/Library/LaunchAgents/com.archivist.chromebridge.plist
```

## Troubleshooting (fallos ya vistos)

| Síntoma en el log | Causa | Fix |
|---|---|---|
| `[inmuebles24] curl_cffi status=403 ... ` repetido | Cloudflare volvió a bloquear curl_cffi | Cae al puente automáticamente si Chrome+extensión están arriba; si no, se omite ese portal esa corrida |
| `[lamudi] ... Failed to resolve 'www.lamudi.com.mx'` | La Mac despertó antes que el WiFi | Ya cubierto por la espera de red en `run_semanal.sh` |
| `validos_exportados` bajó sin cambiar `total_db` | `marcar_colonia_confiable.py` marcó más colonias fallback como `0` | Normal (higiene de datos); esas filas se excluyen del export |
