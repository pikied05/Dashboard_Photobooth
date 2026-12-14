-- ============================================================================
-- Eight Frames · migración 002
-- Precios editables, textura de marcos, crear admins y vista de cabina.
-- Córrela una vez en Supabase → SQL Editor. Se puede volver a correr sin problema.
-- ============================================================================

-- 0) Quién es admin. (security definer evita que la política de perfiles se llame a sí misma.)
create or replace function public.es_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.perfiles
    where user_id = auth.uid() and rol = 'admin'
  );
$$;
grant execute on function public.es_admin() to authenticated;

-- 1) Columnas nuevas
alter table public.frames   add column if not exists textura_path text;   -- textura del marco (bucket "frames")
alter table public.perfiles add column if not exists email text;          -- para listar admins por correo

-- 2) perfiles: cada quien lee el suyo, el admin lee todos y crea nuevos admins
alter table public.perfiles enable row level security;

drop policy if exists "perfiles_leer"          on public.perfiles;
drop policy if exists "perfiles_admin_inserta" on public.perfiles;

create policy "perfiles_leer" on public.perfiles
  for select to authenticated
  using (user_id = auth.uid() or public.es_admin());

create policy "perfiles_admin_inserta" on public.perfiles
  for insert to authenticated
  with check (public.es_admin());

-- 3) paquetes (precios): todos leen, solo admin cambia
alter table public.paquetes enable row level security;

drop policy if exists "paquetes_leer"        on public.paquetes;
drop policy if exists "paquetes_admin_edita" on public.paquetes;

create policy "paquetes_leer" on public.paquetes
  for select to authenticated using (true);

create policy "paquetes_admin_edita" on public.paquetes
  for update to authenticated
  using (public.es_admin()) with check (public.es_admin());

-- 4) frames (marcos): todos leen, solo admin sube o edita
alter table public.frames enable row level security;

drop policy if exists "frames_leer"          on public.frames;
drop policy if exists "frames_admin_inserta" on public.frames;
drop policy if exists "frames_admin_edita"   on public.frames;

create policy "frames_leer" on public.frames
  for select to authenticated using (true);

create policy "frames_admin_inserta" on public.frames
  for insert to authenticated with check (public.es_admin());

create policy "frames_admin_edita" on public.frames
  for update to authenticated
  using (public.es_admin()) with check (public.es_admin());

-- 5) Storage: solo admin sube o borra archivos del bucket "frames" (la lectura ya es pública)
drop policy if exists "frames_storage_admin_sube"  on storage.objects;
drop policy if exists "frames_storage_admin_borra" on storage.objects;

create policy "frames_storage_admin_sube" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'frames' and public.es_admin());

create policy "frames_storage_admin_borra" on storage.objects
  for delete to authenticated
  using (bucket_id = 'frames' and public.es_admin());

-- ============================================================================
-- 6) REVISA (importante): las políticas se suman. Si ya existía alguna que deja a
--    CUALQUIER usuario subir marcos o editar precios, la cabina todavía podría.
--    Corre esto y borra (drop policy) las que sean más amplias que las de arriba:
--
--    select schemaname, tablename, policyname, cmd, roles, qual, with_check
--    from pg_policies
--    where tablename in ('frames','paquetes','perfiles')
--       or (schemaname = 'storage' and tablename = 'objects')
--    order by tablename, cmd;
--
-- 7) Tu usuario debe tener rol 'admin' (y la cabina 'cabina'):
--
--    select user_id, email, rol, cabina_id from public.perfiles;
--    update public.perfiles set rol = 'admin'  where user_id = '<id de tu usuario>';
--    update public.perfiles set rol = 'cabina' where user_id = '<id del usuario de la cabina>';
--
-- 8) Para crear admins desde el panel, en Supabase → Authentication → Providers → Email
--    deja activado "Allow new users to sign up". Si "Confirm email" está activo, el nuevo
--    admin debe abrir un correo de confirmación antes de entrar.
-- ============================================================================
