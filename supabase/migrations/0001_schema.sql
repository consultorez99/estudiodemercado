-- 0001_schema.sql — Fuente de verdad del INVENTARIO en Supabase (Postgres).
--
-- Fase B (aditiva): Supabase cubre SOLO lo nuevo — inventario deduplicado y
-- espacial (anuncios/rentas), el modelo hedónico calibrado, y estudios (listo
-- para cuando se migren desde Firestore). Los estudios/worksets siguen en
-- Firestore por ahora; este esquema no los toca.
--
-- PostGIS queda habilitado y `geom` generado desde lat/lng para que Radar
-- Inmobiliario lea de la misma base después (sin trabajo extra de esquema).

-- ── Extensiones ───────────────────────────────────────────────────────────────
create extension if not exists postgis;      -- geografía/geometría para Radar
create extension if not exists pgcrypto;      -- gen_random_uuid()

-- ── anuncios: inventario de VENTA (fuente de verdad, deduplicado) ─────────────
create table if not exists public.anuncios (
  id                bigint generated always as identity primary key,
  fuente            text        not null,               -- 'inmuebles24' | 'lamudi' | 'ai_importer' | ...
  url               text        not null,
  precio            numeric     not null check (precio > 0),   -- MXN
  operacion         text        not null default 'venta' check (operacion = 'venta'),
  tipo              text,                                 -- 'casa' | 'departamento' | 'terreno' | ...
  area_m2           numeric     check (area_m2 is null or area_m2 >= 0),   -- construidos
  area_lote_m2      numeric     check (area_lote_m2 is null or area_lote_m2 >= 0),
  recamaras         integer     check (recamaras is null or recamaras >= 0),
  banos             numeric     check (banos is null or banos >= 0),        -- admite 2.5
  cajones           integer     check (cajones is null or cajones >= 0),
  colonia_canonica  text,                                 -- salida de normalizar_colonia (Fase A)
  colonia_confiable boolean,                              -- true = match exacto/fuzzy del catálogo
  zona              text,
  lat               double precision,
  lng               double precision,
  -- geom generado de lat/lng (ST_MakePoint es lng,lat). NULL si falta cualquiera.
  geom              geography(Point, 4326) generated always as (
                      case when lat is not null and lng is not null
                           then st_setsrid(st_makepoint(lng, lat), 4326)::geography
                      end
                    ) stored,
  etapa_proyecto    text        check (etapa_proyecto is null
                                       or etapa_proyecto in ('preventa','nuevo','usado')),
  amenidades        jsonb       not null default '[]'::jsonb,
  descripcion       text,
  fecha_publicacion timestamptz,
  fecha_captura     timestamptz not null default now(),
  activo            boolean     not null default true,    -- false = ya no aparece en la fuente (ingest diferencial)
  hash_dedupe       text        not null,                 -- MD5(url) u otro estable; llave de UPSERT
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);

-- Índice único para el UPSERT por hash_dedupe (ingest diferencial).
create unique index if not exists anuncios_hash_dedupe_key on public.anuncios (hash_dedupe);
-- Índice espacial para Radar.
create index if not exists anuncios_geom_gist on public.anuncios using gist (geom);
-- Consultas típicas: por fuente (diferencial), por colonia, solo activos.
create index if not exists anuncios_fuente_idx  on public.anuncios (fuente);
create index if not exists anuncios_colonia_idx on public.anuncios (colonia_canonica);
create index if not exists anuncios_activo_idx  on public.anuncios (activo) where activo;

-- ── rentas: almacén separado (como ya asume la UI) ────────────────────────────
create table if not exists public.rentas (
  id                bigint generated always as identity primary key,
  fuente            text        not null,
  url               text        not null,
  renta_mensual     numeric     not null check (renta_mensual > 0),   -- MXN/mes
  operacion         text        not null default 'renta' check (operacion = 'renta'),
  tipo              text,
  area_m2           numeric     check (area_m2 is null or area_m2 >= 0),
  area_lote_m2      numeric     check (area_lote_m2 is null or area_lote_m2 >= 0),
  recamaras         integer     check (recamaras is null or recamaras >= 0),
  banos             numeric     check (banos is null or banos >= 0),
  cajones           integer     check (cajones is null or cajones >= 0),
  colonia_canonica  text,
  colonia_confiable boolean,
  zona              text,
  lat               double precision,
  lng               double precision,
  geom              geography(Point, 4326) generated always as (
                      case when lat is not null and lng is not null
                           then st_setsrid(st_makepoint(lng, lat), 4326)::geography
                      end
                    ) stored,
  amenidades        jsonb       not null default '[]'::jsonb,
  descripcion       text,
  fecha_publicacion timestamptz,
  fecha_captura     timestamptz not null default now(),
  activo            boolean     not null default true,
  hash_dedupe       text        not null,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);

create unique index if not exists rentas_hash_dedupe_key on public.rentas (hash_dedupe);
create index if not exists rentas_geom_gist on public.rentas using gist (geom);
create index if not exists rentas_fuente_idx on public.rentas (fuente);

-- ── estudios: historia para Market Trends (acumula plusvalía) ─────────────────
create table if not exists public.estudios (
  id         uuid        primary key default gen_random_uuid(),
  nombre     text        not null,
  fecha      timestamptz not null default now(),
  snapshot   jsonb       not null,     -- estado completo del estudio archivado
  metricas   jsonb       not null default '{}'::jsonb,   -- {avg_ticket, precio_m2, n}
  created_at timestamptz not null default now()
);
create index if not exists estudios_fecha_idx on public.estudios (fecha desc);

-- ── modelo_hedonico: coeficientes calibrados + calidad ────────────────────────
create table if not exists public.modelo_hedonico (
  id           bigint generated always as identity primary key,
  version      text        not null,
  coeficientes jsonb       not null,
  calidad      jsonb       not null default '{}'::jsonb,   -- {r2, mnape, n}
  calibrado_en timestamptz not null default now()
);
create index if not exists modelo_hedonico_calibrado_idx on public.modelo_hedonico (calibrado_en desc);

-- ── Mantener updated_at al día en anuncios/rentas ─────────────────────────────
create or replace function public.touch_updated_at() returns trigger
language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists anuncios_touch on public.anuncios;
create trigger anuncios_touch before update on public.anuncios
  for each row execute function public.touch_updated_at();

drop trigger if exists rentas_touch on public.rentas;
create trigger rentas_touch before update on public.rentas
  for each row execute function public.touch_updated_at();
