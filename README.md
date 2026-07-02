# Estudio de Mercado Inmobiliario — Aguascalientes

Herramienta de análisis de mercado inmobiliario (Archivist AI): dashboard de
comparables, mapa, análisis de rendimiento, cap rate por zona, valuación
hedónica (OLS por colonia) y captura de anuncios con IA.

El proyecto tiene tres piezas:

| Pieza | Qué hace |
|---|---|
| **SPA React** (`src/`) | Dashboard, inventario, mapa, yield, cap rate, valuación hedónica, archive de estudios |
| **Servidor Express** (`server/`) | `/api/analyze` (Gemini estructura texto crudo), `/api/ingest` + inbox (capturas de la extensión). La key de Gemini vive solo aquí |
| **Pipeline de scraping** (`scraper_ags/`) | Scrapers de Inmuebles24/Lamudi/Vivanuncios → SQLite → CSVs para el modelo y la app. Ver su [README](scraper_ags/README.md) |

También hay una extensión Chrome MV3 (`extension/`) que captura anuncios del
portal que estés viendo y los manda al inbox del servidor.

## Desarrollo local

**Prerequisitos:** Node.js 18+

```bash
npm install
npm run dev     # Vite en :3000 + Express en :3001 (Vite proxya /api)
```

Variables en `.env.local` (ver [.env.example](.env.example)):

- `GEMINI_API_KEY` — para `/api/analyze` y el rawText de `/api/ingest`.
- `API_TOKEN` — opcional en local. Si está definido, todo `/api` exige el
  header `X-Api-Token` (la app tiene un campo en AI Importer y la extensión
  en su popup).

## Tests y checks

```bash
npm test        # Vitest: modelo hedónico, migración de datos, parseo del server
npm run lint    # tsc --noEmit
```

## Producción (Firebase App Hosting / Cloud Run)

```bash
npm run build && npm start
```

Un solo servicio: Express sirve la SPA desde `dist/` y las rutas `/api`.
Secretos en Google Secret Manager:

```bash
firebase apphosting:secrets:set GEMINI_API_KEY
firebase apphosting:secrets:set API_TOKEN
```

`apphosting.yaml` fija `maxInstances: 1` porque el inbox de capturas vive en
el filesystem local de la instancia.

## Datos

- La regla del esquema: **los datos guardan números** (`price`, `sqm`); el
  formato se aplica solo al renderizar ([src/types.ts](src/types.ts),
  [src/utils/format.ts](src/utils/format.ts)).
- **Estudios (Archive):** persisten en **Firestore** (colección `studies`,
  base `(default)` en `us-central1`) vía los endpoints `/api/studies` del
  servidor ([server/studies.ts](server/studies.ts)). El cliente nunca toca
  Firestore directo — las reglas de la base están cerradas y el servidor usa
  el Admin SDK. En dev local sin credenciales se usa `data/studies.json`
  (forzable con `STUDIES_BACKEND=firestore|file`). Al abrir el Archive, el
  historial que viviera en localStorage se migra al servidor una sola vez.
- **Mesa de trabajo activa** (inventario en edición): localStorage es la
  copia inmediata (la app no se bloquea por red) y se sincroniza en
  background con `/api/workset/:key` ([server/workset.ts](server/workset.ts))
  — al arrancar gana la copia más reciente (last-write-wins por timestamp) y
  cada edición hace push con debounce, así el mismo borrador continúa en
  otro dispositivo. [src/store.ts](src/store.ts) también migra
  automáticamente datos con el esquema legacy (strings formateados).
- La metodología del modelo hedónico está en `docs/` y en los comentarios de
  [src/utils/hedonic.ts](src/utils/hedonic.ts).
