-- 006: fondo del mini strip por marco (el admin lo sube junto con el marco)
-- Correr en Supabase > SQL Editor ANTES de abrir la versión nueva de Unity.
alter table public.frames
  add column if not exists fondo_mini_path text;

comment on column public.frames.fondo_mini_path is
  'Ruta (bucket frames) de la imagen de fondo del lado del mini strip para este marco. Vacío = blanco.';
