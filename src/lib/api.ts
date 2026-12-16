import { createClient } from "@supabase/supabase-js";
import { supabase } from "../../utils/supabase/client";
import { projectId, publicAnonKey } from "../../utils/supabase/info";

// Todo va directo a Supabase con la sesión del usuario (sin Edge Function).
// Las políticas RLS de cada tabla deciden qué puede leer o escribir.

const BUCKET_FRAMES = "frames";

type Respuesta = { data: any; error: { message: string } | null };

function ok(res: Respuesta) {
  if (res.error) throw new Error(res.error.message);
  return res.data;
}

function urlFrame(path: string | null): string | null {
  if (!path) return null;
  return supabase.storage.from(BUCKET_FRAMES).getPublicUrl(path).data.publicUrl;
}

function slug(texto: string): string {
  return (
    texto
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "") || "marco"
  );
}

// frames (tabla de Unity) → forma que usa el dashboard
function frameAMarco(f: any, usos = 0) {
  return { ...f, usos, imagen_url: urlFrame(f.archivo_path), textura_url: urlFrame(f.textura_path) };
}

// sesiones (tabla de Unity) → forma que usa el panel de pagos
function sesionAPago(s: any) {
  return {
    id: s.id,
    ref: String(s.id).slice(0, 6).toUpperCase(),
    invitado: s.paquete_id ?? "Sesión",
    email: [s.frame_id, s.filtro].filter(Boolean).join(" · "),
    fotos: s.num_fotos ?? 0,
    monto: s.monto ?? 0,
    estado: s.pagada ? "Pagado" : "Pendiente",
    fecha: s.creada_en ? new Date(s.creada_en).toLocaleDateString("es-MX") : "",
  };
}

export const api = {
  eventos: {
    list: async () =>
      ok(await supabase.from("eventos").select("*").order("fecha", { ascending: true })),
    create: async (data: any) =>
      ok(await supabase.from("eventos").insert(data).select().single()),
    update: async (id: number, data: any) =>
      ok(await supabase.from("eventos").update(data).eq("id", id).select().single()),
    delete: async (id: number) => {
      ok(await supabase.from("eventos").delete().eq("id", id));
      return { ok: true };
    },
  },

  // "Marcos" del dashboard = tabla frames
  marcos: {
    list: async () => {
      const frames: any[] = ok(
        await supabase.from("frames").select("*").order("orden", { ascending: true })
      );
      return Promise.all(
        frames.map(async (f) => {
          const { count } = await supabase
            .from("sesiones")
            .select("id", { count: "exact", head: true })
            .eq("frame_id", f.id);
          return frameAMarco(f, count ?? 0);
        })
      );
    },

    create: async (d: {
      id: string;
      nombre: string;
      archivo_path?: string;
      textura_path?: string;
      ancho_px?: number;
      alto_px?: number;
      fotos_compatibles?: number[];
      slots?: any[];
      activo?: boolean;
    }) => {
      const { data: ultimo } = await supabase
        .from("frames")
        .select("orden")
        .order("orden", { ascending: false })
        .limit(1);
      const orden = (ultimo?.[0]?.orden ?? 0) + 1;

      const fila = ok(
        await supabase
          .from("frames")
          .insert({
            id: `${slug(d.nombre)}_${Date.now().toString(36)}`,
            nombre: d.nombre,
            archivo_path: d.archivo_path ?? null,
            // solo se manda si hay textura (así funciona aunque la columna aún no exista)
            ...(d.textura_path ? { textura_path: d.textura_path } : {}),
            ancho_px: d.ancho_px ?? null,
            alto_px: d.alto_px ?? null,
            fotos_compatibles: d.fotos_compatibles ?? [2, 3, 4],
            slots: d.slots ?? [],
            activo: d.activo ?? true,
            orden,
          })
          .select()
          .single()
      );
      return frameAMarco(fila, 0);
    },

    update: async (id: string, data: { activo?: boolean; nombre?: string; fotos_compatibles?: number[] }) => {
      const cambios: any = { actualizado_en: new Date().toISOString() };
      if (typeof data.activo === "boolean") cambios.activo = data.activo;
      if (data.nombre) cambios.nombre = data.nombre;
      if (data.fotos_compatibles?.length) cambios.fotos_compatibles = data.fotos_compatibles;
      ok(await supabase.from("frames").update(cambios).eq("id", id).select().single());
      return { ok: true };
    },

    // Pone o reemplaza la textura de un marco ya subido
    setTextura: async (id: string, textura_path: string) => {
      const fila = ok(
        await supabase
          .from("frames")
          .update({ textura_path, actualizado_en: new Date().toISOString() })
          .eq("id", id)
          .select()
          .single()
      );
      return fila;
    },
  },

  // Precios: la cabina los lee de la tabla paquetes
  paquetes: {
    list: async () =>
      ok(await supabase.from("paquetes").select("*").order("orden", { ascending: true })),
    crear: async (d: { nombre: string; num_fotos: number; incluye_mini_strip: boolean; precio: number; orden: number }) =>
      ok(await supabase.from("paquetes").insert({ id: crypto.randomUUID(), activo: true, ...d }).select().single()),
    setActivo: async (id: string, activo: boolean) => {
      ok(await supabase.from("paquetes").update({ activo }).eq("id", id).select().single());
      return { ok: true };
    },
    eliminar: async (id: string) => {
      const filas: any[] = ok(await supabase.from("paquetes").delete().eq("id", id).select("id"));
      if (!filas.length) throw new Error("No se eliminó (¿permisos?)");
      return { ok: true };
    },
    setPrecio: async (id: string, precio: number) => {
      ok(await supabase.from("paquetes").update({ precio }).eq("id", id).select().single());
      return { ok: true };
    },
  },

  // Quién soy: rol (admin / cabina) y a qué cabina pertenezco
  perfil: {
    mio: async (): Promise<{ rol: string; cabina_id: string | null; email: string | null }> => {
      const { data: u } = await supabase.auth.getUser();
      const id = u.user?.id;
      if (!id) throw new Error("Sin sesión");
      const fila = ok(
        await supabase.from("perfiles").select("rol, cabina_id").eq("user_id", id).maybeSingle()
      );
      return { rol: fila?.rol ?? "cabina", cabina_id: fila?.cabina_id ?? null, email: u.user?.email ?? null };
    },
  },

  // Administradores del panel
  admins: {
    list: async () =>
      ok(await supabase.from("perfiles").select("user_id, email, rol, cabina_id").eq("rol", "admin")),

    // Crea la cuenta con un cliente aparte (para no cerrar TU sesión) y le da el rol admin.
    crear: async (email: string, password: string, cabina_id: string | null) => {
      const aislado = createClient(`https://${projectId}.supabase.co`, publicAnonKey, {
        auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      });
      const { data, error } = await aislado.auth.signUp({ email, password });
      if (error) throw new Error(error.message);
      const nuevo = data.user;
      if (!nuevo || (nuevo.identities && nuevo.identities.length === 0))
        throw new Error("Ese correo ya tiene una cuenta.");
      ok(await supabase.from("perfiles").insert({ user_id: nuevo.id, email, rol: "admin", cabina_id }));
      return { id: nuevo.id, requiereConfirmar: !data.session };
    },
  },

  // "Pagos" del dashboard = tabla sesiones (las crea la cabina)
  pagos: {
    list: async () => {
      const filas: any[] = ok(
        await supabase
          .from("sesiones")
          .select("*")
          .order("creada_en", { ascending: false })
          .limit(1000)
      );
      return filas.map(sesionAPago);
    },
    update: async (id: string, data: { estado: string }) => {
      ok(
        await supabase
          .from("sesiones")
          .update({ pagada: data.estado === "Pagado" })
          .eq("id", id)
          .select()
          .single()
      );
      return { ok: true };
    },
  },

  // Modo evento = la cabina no cobra (cabinas.modo_cobro_activo = false)
  cabinas: {
    modo: async (): Promise<"cabina" | "evento"> => {
      const filas: any[] = ok(await supabase.from("cabinas").select("id, modo_cobro_activo"));
      if (!filas.length) return "cabina";
      return filas.every((c) => c.modo_cobro_activo) ? "cabina" : "evento";
    },
    // Fondo del mini strip (cabinas.fondo_mini_path)
    fondoMini: async (): Promise<string | null> => {
      const filas: any[] = ok(await supabase.from("cabinas").select("id, fondo_mini_path"));
      return filas.find((c) => c.fondo_mini_path)?.fondo_mini_path ?? null;
    },
    setFondoMini: async (ruta: string | null) => {
      const filas: any[] = ok(
        await supabase.from("cabinas").update({ fondo_mini_path: ruta }).neq("id", "").select("id")
      );
      if (!filas.length) throw new Error("No se actualizó ninguna cabina (¿permisos?)");
    },
    // Modo prueba = la cabina NO imprime (cabinas.modo_prueba = true)
    prueba: async (): Promise<boolean> => {
      const filas: any[] = ok(await supabase.from("cabinas").select("id, modo_prueba"));
      return filas.some((c) => c.modo_prueba);
    },
    setPrueba: async (activo: boolean) => {
      const filas: any[] = ok(
        await supabase.from("cabinas").update({ modo_prueba: activo }).neq("id", "").select("id")
      );
      if (!filas.length) throw new Error("No se actualizó ninguna cabina (¿permisos?)");
    },
    setModo: async (modo: "cabina" | "evento") => {
      const filas: any[] = ok(
        await supabase
          .from("cabinas")
          .update({ modo_cobro_activo: modo === "cabina" })
          .neq("id", "")
          .select("id")
      );
      if (!filas.length) throw new Error("No se actualizó ninguna cabina (¿permisos?)");
    },
  },
};