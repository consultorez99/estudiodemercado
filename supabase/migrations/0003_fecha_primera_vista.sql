-- 0003_fecha_primera_vista.sql — Antigüedad real del anuncio.
--
-- `fecha_captura` ya guarda la ÚLTIMA vez que el ingest vio el anuncio (se
-- reescribe en cada UPSERT y es lo que sostiene el ingest diferencial). Falta
-- la PRIMERA: sin ella no se pueden calcular días en mercado, y la app venía
-- usando un entero que la IA infería del texto y que quedaba congelado para
-- siempre (un anuncio importado con 40 días seguía diciendo 40 medio año
-- después).
--
-- El dato existe desde junio de 2026 en el SQLite del scraper: `fecha_scraping`
-- se escribe con INSERT OR IGNORE sobre hash_dedup UNIQUE, así que NUNCA se
-- actualiza — es exactamente la primera corrida que vio el anuncio.
--
-- Aditivo y opcional: no rompe el contrato /ingest/v1 (ver CONTRATO_DATOS_v1.md).

alter table public.anuncios add column if not exists fecha_primera_vista timestamptz;
alter table public.rentas   add column if not exists fecha_primera_vista timestamptz;

-- Para las filas que ya existían, lo más antiguo que sabemos es cuándo las
-- capturamos por primera vez; created_at es la mejor aproximación disponible.
update public.anuncios set fecha_primera_vista = created_at where fecha_primera_vista is null;
update public.rentas   set fecha_primera_vista = created_at where fecha_primera_vista is null;

comment on column public.anuncios.fecha_primera_vista is
  'Primera corrida que vio el anuncio. Da un LÍMITE INFERIOR de los días en mercado: el anuncio pudo estar publicado antes de que empezáramos a observar.';
comment on column public.rentas.fecha_primera_vista is
  'Primera corrida que vio el anuncio (ver anuncios.fecha_primera_vista).';

-- El inventario se consulta casi siempre filtrando por activo y ordenando por
-- antigüedad; este índice cubre el caso.
create index if not exists anuncios_primera_vista_idx
  on public.anuncios (fecha_primera_vista) where activo;

-- ── Blindaje: la primera vista NUNCA retrocede ni se borra ───────────────────
-- El UPSERT del ingest reescribe la fila completa, así que un lote que no traiga
-- este campo lo dejaría en NULL — y con él se perdería la antigüedad acumulada
-- del anuncio. Pasa de verdad: la importación manual (modo 'append') arma items
-- sin `fecha_primera_vista`, y basta un lote así para borrar meses de historia.
--
-- Se resuelve en la base y no en el endpoint para que valga para cualquier
-- escritura (scraper, importación manual, corrección a mano en el panel).
-- Regla: se conserva la fecha MÁS ANTIGUA conocida.
create or replace function public.preservar_primera_vista() returns trigger
language plpgsql as $$
begin
  new.fecha_primera_vista := least(
    coalesce(new.fecha_primera_vista, old.fecha_primera_vista),
    coalesce(old.fecha_primera_vista, new.fecha_primera_vista)
  );
  return new;
end;
$$;

drop trigger if exists anuncios_preservar_primera_vista on public.anuncios;
create trigger anuncios_preservar_primera_vista before update on public.anuncios
  for each row execute function public.preservar_primera_vista();

drop trigger if exists rentas_preservar_primera_vista on public.rentas;
create trigger rentas_preservar_primera_vista before update on public.rentas
  for each row execute function public.preservar_primera_vista();
