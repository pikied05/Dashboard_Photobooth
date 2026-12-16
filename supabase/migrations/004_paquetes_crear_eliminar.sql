-- 004: el admin puede crear y eliminar paquetes (ya podía editarlos)
drop policy if exists "paquetes_admin_inserta" on public.paquetes;
drop policy if exists "paquetes_admin_borra"   on public.paquetes;

create policy "paquetes_admin_inserta" on public.paquetes
  for insert to authenticated with check (public.es_admin());

create policy "paquetes_admin_borra" on public.paquetes
  for delete to authenticated using (public.es_admin());
