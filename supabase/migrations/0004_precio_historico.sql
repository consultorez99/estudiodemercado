-- 0004_precio_historico.sql — Historial de precio por anuncio.
--
-- El ingest hace UPSERT por `hash_dedupe`, así que cuando un anuncio baja de
-- $4.7M a $4.3M el precio viejo se sobrescribe y el ajuste se pierde. Es la
-- señal más valiosa que da un portal: descuento sobre precio de lista, tiempo
-- hasta el primer ajuste, y un índice de precios que no dependa de que alguien
-- archive estudios a mano.
--
-- Se implementa con TRIGGER y no en el código del endpoint a propósito: así
-- queda capturado venga la escritura de donde venga (el scraper semanal, la
-- importación manual, o una corrección hecha a mano en el panel de Supabase).
--
-- Solo se escribe una fila cuando el precio CAMBIA. Un scraping semanal sobre
-- inventario estable no genera filas: la tabla crece con los ajustes reales,
-- no con las corridas.

create table if not exists public.precio_historico (
  id           bigint generated always as identity primary key,
  tabla        text        not null check (tabla in ('anuncios','rentas')),
  hash_dedupe  text        not null,
  precio       numeric     not null check (precio > 0),
  precio_previo numeric    check (precio_previo is null or precio_previo > 0),
  observado_en timestamptz not null default now()
);

-- La consulta natural es "dame la serie de este anuncio en orden".
create index if not exists precio_historico_anuncio_idx
  on public.precio_historico (tabla, hash_dedupe, observado_en);
-- Y "qué se movió en la última semana".
create index if not exists precio_historico_fecha_idx
  on public.precio_historico (observado_en desc);

-- ── Captura del alta y de cada cambio ────────────────────────────────────────
create or replace function public.registrar_precio() returns trigger
language plpgsql as $$
declare
  v_precio       numeric;
  v_precio_previo numeric;
  v_tabla        text := tg_table_name;
begin
  -- anuncios usa `precio`; rentas usa `renta_mensual`.
  if v_tabla = 'rentas' then
    v_precio := new.renta_mensual;
    v_precio_previo := case when tg_op = 'UPDATE' then old.renta_mensual end;
  else
    v_precio := new.precio;
    v_precio_previo := case when tg_op = 'UPDATE' then old.precio end;
  end if;

  -- En UPDATE solo interesa el cambio real de precio; el resto de campos se
  -- reescribe en cada corrida y generaría una fila por semana sin información.
  if tg_op = 'UPDATE' and v_precio_previo is not distinct from v_precio then
    return new;
  end if;

  -- Se sella con la fecha del LOTE (fecha_captura), no con now(). Son casi lo
  -- mismo en la corrida semanal, pero no en un backfill o en una reimportación
  -- de datos viejos: ahí now() aplastaría todo el historial contra el instante
  -- de la escritura y la serie perdería su dimensión temporal, que es justo lo
  -- único que hace útil a esta tabla.
  insert into public.precio_historico (tabla, hash_dedupe, precio, precio_previo, observado_en)
  values (v_tabla, new.hash_dedupe, v_precio, v_precio_previo, coalesce(new.fecha_captura, now()));

  return new;
end;
$$;

drop trigger if exists anuncios_precio_historico on public.anuncios;
create trigger anuncios_precio_historico after insert or update on public.anuncios
  for each row execute function public.registrar_precio();

drop trigger if exists rentas_precio_historico on public.rentas;
create trigger rentas_precio_historico after insert or update on public.rentas
  for each row execute function public.registrar_precio();

-- Semilla: el precio actual de lo que ya existe, para que la serie de cada
-- anuncio arranque en algún punto en vez de quedar vacía hasta su primer ajuste.
insert into public.precio_historico (tabla, hash_dedupe, precio, observado_en)
select 'anuncios', hash_dedupe, precio, coalesce(fecha_primera_vista, created_at)
from public.anuncios a
where not exists (
  select 1 from public.precio_historico h
  where h.tabla = 'anuncios' and h.hash_dedupe = a.hash_dedupe
);

insert into public.precio_historico (tabla, hash_dedupe, precio, observado_en)
select 'rentas', hash_dedupe, renta_mensual, coalesce(fecha_primera_vista, created_at)
from public.rentas r
where not exists (
  select 1 from public.precio_historico h
  where h.tabla = 'rentas' and h.hash_dedupe = r.hash_dedupe
);

-- ── RLS: misma regla que el resto (lectura pública, escritura por trigger) ────
alter table public.precio_historico enable row level security;

create policy precio_historico_read_public on public.precio_historico
  for select to anon, authenticated using (true);

-- El trigger corre con los privilegios del que escribe en anuncios/rentas
-- (service_role), que ignora RLS. No hace falta policy de escritura para anon.

comment on table public.precio_historico is
  'Una fila por alta y por cada CAMBIO de precio. Alimenta descuento sobre precio de lista y el índice de precios sin depender de estudios archivados a mano.';
