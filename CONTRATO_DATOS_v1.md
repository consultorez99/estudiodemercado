# Contrato de datos — Ingest v1

Contrato **versionado** del inventario inmobiliario hacia Supabase. Lo consume
`scraper_ags/export_para_app.py --post-ingest` (scraping semanal desatendido) y,
como respaldo, el "AI Importer" manual para casos sueltos.

- **Endpoints** (servidor Express, mismo servicio desplegado en Render):
  - `POST /ingest/v1/anuncios` — inventario de **venta** → tabla `anuncios`
  - `POST /ingest/v1/rentas` — inventario de **renta** → tabla `rentas`
  - `GET  /ingest/v1/health` — diagnóstico `{ ok, supabase, auth }`
- **Versionado**: la ruta lleva `/v1/`. Un cambio **incompatible** se publica como
  `/v2/` sin romper `/v1/`. Agregar campos **opcionales** NO rompe `/v1/`.
- **Auth**: header `Authorization: Bearer <INGEST_TOKEN>` (o `X-Ingest-Token`).
  Si el servidor no define `INGEST_TOKEN`, el endpoint queda abierto (solo dev).
- **Escritura a la DB**: el servidor usa la `SUPABASE_SERVICE_ROLE_KEY` (server-side,
  nunca en el navegador). La `anon key` solo da **lectura** (RLS).
- `Content-Type: application/json`. Límite de body 4 MB (~miles de anuncios/lote).

## Variables de entorno

| Dónde | Variable | Para qué |
|---|---|---|
| Servidor (Render) | `SUPABASE_URL` | Proyecto Supabase |
| Servidor (Render) | `SUPABASE_SERVICE_ROLE_KEY` | Escritura a Supabase (bypassa RLS) |
| Servidor (Render) | `INGEST_TOKEN` | Autentica al scraper contra el endpoint |
| Scraper (launchd) | `INGEST_URL` | Base del endpoint, ej. `https://<app>.onrender.com` |
| Scraper (launchd) | `INGEST_TOKEN` | El mismo token del servidor |

## Payload — `POST /ingest/v1/anuncios`

```jsonc
{
  "modo": "snapshot",          // opcional; "snapshot" (default) | "append"
  "anuncios": [                 // requerido, >= 1
    {
      "fuente": "inmuebles24",           // requerido — portal de origen
      "url": "https://www.inmuebles24.com/propiedades/ejemplo-123.html", // requerido
      "hash_dedupe": "9f2c…",            // opcional — si falta, = md5(url) en el servidor
      "precio": 4650000,                 // requerido — MXN, > 0
      "tipo": "casa",                    // opcional — casa|departamento|terreno|…
      "area_m2": 315,                    // opcional — construidos, >= 0 o null
      "area_lote_m2": 480,               // opcional — lote, >= 0 o null
      "recamaras": 3,                    // opcional — entero o null
      "banos": 4,                        // opcional — admite 2.5 o null
      "cajones": 2,                      // opcional — entero o null
      "colonia_canonica": "Centro SCT",  // opcional — salida de normalizar_colonia (Fase A)
      "colonia_confiable": true,         // opcional — true = match exacto/fuzzy del catálogo
      "zona": "Aguascalientes",          // opcional
      "lat": null, "lng": null,          // opcional — geom se genera de lat/lng (Radar)
      "etapa_proyecto": null,            // opcional — preventa|nuevo|usado o null
      "amenidades": [],                  // opcional — array de strings (default [])
      "descripcion": null,               // opcional
      "fecha_publicacion": null          // opcional — ISO 8601 o null
    }
  ]
}
```

`POST /ingest/v1/rentas` es idéntico salvo que cada item lleva **`renta_mensual`**
(MXN/mes, > 0) en lugar de `precio`, y `operacion` implícita = `renta`.

### Campos: tipos y obligatoriedad

| Campo | Tipo | Requerido | Nota |
|---|---|---|---|
| `fuente` | string | sí | |
| `url` | string | sí | |
| `precio` / `renta_mensual` | number > 0 | sí | según endpoint |
| `hash_dedupe` | string | no | llave de UPSERT; default `md5(url)` |
| `tipo`, `zona`, `descripcion`, `colonia_canonica` | string \| null | no | |
| `area_m2`, `area_lote_m2`, `banos`, `lat`, `lng` | number \| null | no | |
| `recamaras`, `cajones` | int \| null | no | |
| `colonia_confiable` | bool \| null | no | |
| `etapa_proyecto` | `preventa`\|`nuevo`\|`usado` \| null | no | |
| `amenidades` | string[] | no | default `[]` |
| `fecha_publicacion` | string (ISO) \| null | no | |

## Comportamiento

- **UPSERT** por `hash_dedupe` (índice único). Reinsertar el mismo anuncio
  actualiza precio/campos y refresca `fecha_captura`; no duplica.
- **Ingest diferencial** (`modo: "snapshot"`, default): por cada `fuente` presente
  en el lote, los anuncios de esa fuente que **ya no vinieron** se marcan
  `activo = false` (no se borran). Las fuentes **ausentes** del lote no se tocan.
  Ideal para el scraping completo semanal.
- **`modo: "append"`**: solo hace UPSERT, sin desactivar nada. Para la importación
  manual de casos sueltos (lote parcial) que no debe apagar el resto del inventario.

## Respuesta

```json
{
  "ok": true,
  "tabla": "anuncios",
  "modo": "snapshot",
  "lote": "2026-07-22T18:03:11.482Z",
  "upserted": 512,
  "deactivated": 7,
  "por_fuente": { "inmuebles24": 5, "lamudi": 2 }
}
```

Errores: `400` payload inválido (incluye `detalles` de zod), `401` token inválido,
`500` Supabase no configurado o error de escritura.

## Ejemplo

```bash
curl -X POST "$INGEST_URL/ingest/v1/anuncios" \
  -H "Authorization: Bearer $INGEST_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"modo":"snapshot","anuncios":[
        {"fuente":"inmuebles24","url":"https://x/y-1","precio":4650000,
         "tipo":"casa","area_m2":315,"banos":4,
         "colonia_canonica":"Centro SCT","colonia_confiable":true,"zona":"Aguascalientes"}
      ]}'
```
