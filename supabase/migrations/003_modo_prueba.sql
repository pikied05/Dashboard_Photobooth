-- 003: modo prueba (la cabina no imprime)
-- Correr en Supabase > SQL Editor ANTES de abrir la versión nueva de Unity
-- (Unity pide esta columna; si no existe, la config del panel dejaría de bajar).
alter table public.cabinas
  add column if not exists modo_prueba boolean not null default false;

comment on column public.cabinas.modo_prueba is
  'true = la cabina no manda nada a la impresora (para pruebas). Se cambia desde el dashboard.';
