-- 0002_rls.sql — Row Level Security.
--
-- Regla: LECTURA pública con la anon key (para que la app y, luego, Radar lean
-- directo con supabase-js). ESCRITURA solo con service_role (la usa el endpoint
-- /ingest/v1 del servidor Express) o con un usuario autenticado.
--
-- Nota: el rol `service_role` IGNORA RLS por diseño, así que el ingest del
-- scraper (que corre server-side con la service_role key) puede escribir sin
-- necesitar una policy explícita. Aquí solo abrimos la LECTURA a anon y la
-- ESCRITURA a usuarios autenticados (por si la app usa Supabase Auth más
-- adelante). El anon NUNCA puede escribir.

alter table public.anuncios        enable row level security;
alter table public.rentas          enable row level security;
alter table public.estudios        enable row level security;
alter table public.modelo_hedonico enable row level security;

-- ── Lectura pública (anon + authenticated) ────────────────────────────────────
create policy anuncios_read_public on public.anuncios
  for select to anon, authenticated using (true);

create policy rentas_read_public on public.rentas
  for select to anon, authenticated using (true);

create policy estudios_read_public on public.estudios
  for select to anon, authenticated using (true);

create policy modelo_read_public on public.modelo_hedonico
  for select to anon, authenticated using (true);

-- ── Escritura para usuarios AUTENTICADOS (service_role ya ignora RLS) ─────────
create policy anuncios_write_auth on public.anuncios
  for all to authenticated using (true) with check (true);

create policy rentas_write_auth on public.rentas
  for all to authenticated using (true) with check (true);

create policy estudios_write_auth on public.estudios
  for all to authenticated using (true) with check (true);

create policy modelo_write_auth on public.modelo_hedonico
  for all to authenticated using (true) with check (true);
