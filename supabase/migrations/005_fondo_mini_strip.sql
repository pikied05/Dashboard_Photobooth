-- 005: fondo del mini strip (imagen que va detrás del mini strip en la hoja)
-- Correr en Supabase > SQL Editor ANTES de abrir la versión nueva de Unity.
alter table public.cabinas
  add column if not exists fondo_mini_path text;

comment on column public.cabinas.fondo_mini_path is
  'Ruta (bucket frames) de la imagen de fondo del lado del mini strip. Vacío = fondo blanco. Se sube desde el dashboard.';
