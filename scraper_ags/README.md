# scraper_ags — Pipeline de scraping inmobiliario (Aguascalientes)

Recolecta listings inmobiliarios de Aguascalientes, los guarda en SQLite y los
prepara para calibrar el modelo hedónico (OLS + Random Forest) y alimentar la app.

Flujo: **scrape → marcar calidad → exportar → modelo/app**.

## Instalación

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
```

> Probado en Python 3.9.6 (compatible con 3.10+). Dependencias: `requests`,
> `beautifulsoup4`, `lxml`, `curl_cffi`. Para el notebook del modelo además:
> `pandas`, `numpy`, `scikit-learn`, `matplotlib`, `nbformat`, `nbconvert`.

## Flujo completo

```bash
python init_db.py                              # 1. crea listings_ags.db (idempotente)
python main.py --portales inmuebles24,lamudi,vivanuncios --limite 200   # 2. scrape
python marcar_colonia_confiable.py             # 3. marca colonias reales vs. fallback
python export_con_flag.py --solo-confiables    # 4. -> listings_modelo.csv (para el modelo)
python export_para_app.py                      # 4b. -> listings_para_app.csv (para la app)
python build_notebook.py                       # 5. genera el notebook del modelo
```

La corrida semanal (`run_semanal.sh`) hace los pasos 2-4 sola — ver `AUTOMATIZACION.md`.
Logs de cada request en `logs/scraping.log`.

## Estado de los portales

| Portal | Estado | Cómo |
|---|---|---|
| **lamudi** | 🟢 Funciona | HTML estático por `requests`; paginación completa |
| **inmuebles24** | 🟢 Funciona (headless) | `curl_cffi` impersona Chrome → pasa Cloudflare; parser Navent + detalle. Bridge = fallback |
| **vivanuncios** | 🟢 Funciona (solo pág. 1) | `curl_cffi` pasa Cloudflare; geo corregido (`l10000`/`aguascalientes-ags`). Pagina por JS → ~30/corrida |
| **propiedades** | 🔴 Bloqueado | Challenge JS que `curl_cffi` no resuelve; `BLOCKED = True` |

### Estrategia anti-bot
- **lamudi:** `requests` directo (no tiene Cloudflare).
- **inmuebles24 / vivanuncios:** `curl_cffi` imitando el fingerprint TLS/JA3 de Chrome
  sortea el 403 de Cloudflare desde IP de datacenter (headless, sin navegador). Si
  algún día Cloudflare endurece, cae automáticamente al **chrome_bridge** (navegador real).
- **propiedades:** requiere ejecutar JS (challenge); ni `requests` ni `curl_cffi` pasan.
  Quedaría para el bridge o una estrategia con navegador.

## Variables extraídas

Por listing: `precio`, `area_construida`, `area_lote`, `banos`, `colonia`, `zona`,
`tipo`, `operacion`, `descripcion_corta`, `url`, `fuente`, `fecha_scraping`.

- **`area_construida` real** (inmuebles24/vivanuncios): el listado solo muestra "m² lote";
  la construida se saca **entrando a cada detalle** (`m² constr.`), por eso el scraper
  enriquece cada anuncio nuevo.
- No disponibles en el scraping (quedan NULL): `edad_anios`, `pisos`.
- `colonia_confiable` (1/0): marca colonias reales vs. fallbacks de geocoding
  (ej. "Centro SCT Aguascalientes"), vía `marcar_colonia_confiable.py`.

## Archivos

```
init_db.py                 crea/valida el schema de listings_ags.db
base_scraper.py            BaseScraper (backoff+dedup+paginación) y BlockedPortalScraper
portal_parse.py            parsers: cards Navent, JSON-LD, áreas de detalle, colonia
chrome_bridge.py           puente :9999 + CurlThenBridgeMixin (curl_cffi->bridge) + BridgeFetchMixin
scraper_lamudi.py          requests directo
scraper_inmuebles24.py     curl_cffi + fallback bridge + enriquecimiento de detalle
scraper_vivanuncios.py     curl_cffi + geo AGS + solo pág.1 + detalle
scraper_propiedades.py     BLOCKED=True (challenge JS)
main.py                    orquestador secuencial + resumen
marcar_colonia_confiable.py  agrega/actualiza la columna colonia_confiable
export_con_flag.py         -> listings_modelo.csv (con colonia_confiable, --solo-confiables)
export_para_app.py         -> listings_para_app.csv (schema TrainingRow de la app)
export_para_modelo.py      -> listings_limpio.csv (export base original)
build_notebook.py          genera Prediccion_Vivienda_ML.ipynb
normalizador_colonia.py    normaliza la colonia cruda contra colonias_canonicas.json
geocodificar_colonias.py   -> src/utils/colonias_centroides.json (centroides DENUE/INEGI)
geojson_a_shapefile.py     GeoJSON exportado por la app -> shapefile (.shp) en ZIP
extension/                 extensión Chrome MV3 del puente (fallback)
bridge_capture.py          captura HTML de una URL vía el puente
bridge_selftest.py         prueba el protocolo del puente sin Chrome
run_semanal.sh + *.plist   automatización semanal (ver AUTOMATIZACION.md)
```

## Chrome bridge (fallback opcional)

Ya **no es necesario** para el uso normal: inmuebles24/vivanuncios corren headless
con `curl_cffi`. El puente (servidor local + extensión MV3 que ruta por tu navegador
real, IP residencial) sirve como:
- **fallback** si `curl_cffi` vuelve a ser bloqueado por Cloudflare, y
- vía para intentar **propiedades.com** (challenge JS que un navegador real ejecuta).

Puesta en marcha (una vez):
```bash
python chrome_bridge.py                 # servidor en localhost:9999
# chrome://extensions -> Modo desarrollador -> Cargar descomprimida -> extension/
curl -s localhost:9999/health           # -> "extension_conectada": true
```
Si el puente no está y `curl_cffi` es bloqueado, ese portal se omite con aviso (no rompe el run).

## Modelo y app

- **Modelo:** `build_notebook.py` genera `Prediccion_Vivienda_ML.ipynb`, que calibra
  OLS / Random Forest / MLP sobre `listings_modelo.csv` y exporta `coeficientes_ags_real.json`.
  (Con n chico las métricas son orientativas; el MnAPE out-of-sample del RF es el número real.)
- **App:** el componente `HedonicValuation` de la app TS calibra en el navegador desde
  un CSV. `export_para_app.py` genera `listings_para_app.csv` con el schema exacto que
  importa (pega el **texto crudo**, no celdas de Excel). Ver detalle en el historial del proyecto.

## Exportación geoespacial (SIG)

Los anuncios **no traen coordenadas** y la base no tiene código postal, así que lo único
ubicable con dato real es la **colonia**. El pipeline es:

```bash
npm run mapeo:zonas                            # 1. lista de zonas canónicas (raíz del repo)
python geocodificar_colonias.py --descargar    # 2. centroides desde el DENUE (INEGI, 6.8 MB)
# 3. en la app: "Exportar GeoJSON (zonas)" -> Estudio_Mercado_Ags_zonas_AAAA-MM-DD.geojson
python geojson_a_shapefile.py <ese .geojson>   # 4. opcional: .shp en ZIP (requiere pyshp)
```

El centroide de cada colonia es la **mediana** de las coordenadas de los establecimientos
del DENUE en ese asentamiento: un punto real dentro de la colonia, no el centroide del
polígono catastral (ese dato no es público a nivel colonia) y **no** la ubicación del
inmueble. Cada punto exportado declara `precision_geo`, `metodo_geo`, `fuente_geo` y con
cuántos establecimientos se calculó.

El catálogo trae **los 1,558 asentamientos del DENUE en el estado**, no solo las colonias ya
vistas: así una colonia que aparezca por primera vez en un workset futuro ya tiene centroide
sin volver a correr el pipeline. De las 218 zonas conocidas resuelve 162 (74%, el 83% de los
anuncios); sobre el workset semilla eso da 89% de los anuncios ubicados.

Las zonas sin centroide **no se exportan con coordenadas aproximadas** — quedan fuera del
archivo y se listan en `metadata.zonas_sin_centroide` (y en un CSV dentro del ZIP del
shapefile). Para arreglar una a mano, agrégala a `centroides` en
`src/utils/colonias_centroides.json` con `"fuente": "manual"`: el script nunca sobrescribe
esas entradas.

El catálogo pesa ~650 KB, así que `src/utils/geo.ts` lo carga con `import()` dinámico: queda
en su propio chunk y solo se descarga al exportar.

## Automatización

Corrida semanal (lunes 8am) vía `launchd` + espera de red + `chrome_bridge` keepalive.
Todo documentado en **`AUTOMATIZACION.md`**.
