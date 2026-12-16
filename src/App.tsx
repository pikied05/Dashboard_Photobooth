import { useState, useEffect, useCallback, useRef, type ChangeEvent } from "react";
import { api } from "./lib/api";
import { supabase } from "../utils/supabase/client";
import type { Session } from "@supabase/supabase-js";
import { leerHuecosDePNG, type Hueco } from "./lib/detectarHuecos";

const BUCKET_FRAMES = "frames";

// Sube el PNG al bucket "frames" y devuelve su ruta (se guarda en frames.archivo_path)
async function subirImagenMarco(file: File): Promise<string> {
  const extension = file.name.split(".").pop();
  const rutaArchivo = `${Date.now()}-${Math.random().toString(36).slice(2)}.${extension}`;

  const { error } = await supabase.storage.from(BUCKET_FRAMES).upload(rutaArchivo, file, {
    cacheControl: "3600",
    upsert: false,
    contentType: file.type,
  });
  if (error) throw error;

  return rutaArchivo;
}

// Quita el archivo si algo falla después de subirlo (para no dejar PNG huérfanos)
async function borrarArchivoMarco(ruta: string) {
  try { await supabase.storage.from(BUCKET_FRAMES).remove([ruta]); } catch { /* mejor esfuerzo */ }
}

// URL pública del PNG para mostrarlo en el panel
function urlMarco(ruta?: string | null): string | null {
  if (!ruta) return null;
  return supabase.storage.from(BUCKET_FRAMES).getPublicUrl(ruta).data.publicUrl;
}

// frames.id es texto (ej. "floral-a3f9"): lo generamos aquí
function nuevoIdMarco(nombre: string): string {
  const base = nombre.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 30) || "marco";
  return `${base}-${Math.random().toString(36).slice(2, 6)}`;
}

export interface MetaMarco {
  fotos: number;        // para cuántas fotos es el marco (2, 3 o 4)
  ancho_px: number;     // tamaño real del PNG
  alto_px: number;
  slots: Hueco[];       // huecos donde va cada foto (px del PNG) → los usa la cabina para componer
}

const NAV_ITEMS = [
  { id: "resumen", label: "Resumen" },
  { id: "marcos", label: "Marcos" },
  { id: "fotobooth", label: "Fotobooth" },
  { id: "pagos", label: "Pagos" },
  { id: "eventos", label: "Eventos" },
];

// Solo para administradores
const NAV_ADMIN = [
  { id: "precios", label: "Paquetes" },
  { id: "admins", label: "Admins" },
];

const TIPOS_TEXTURA = ["image/png", "image/jpeg", "image/webp"];

const MESES = ["Ene", "Feb", "Mar", "Abr", "May", "Jun", "Jul", "Ago", "Sep", "Oct", "Nov", "Dic"];

function formatFecha(iso: string) {
  const [, m, d] = iso.split("-");
  return `${parseInt(d)} ${MESES[parseInt(m) - 1]}`;
}
function diaSemana(iso: string) {
  const dias = ["Dom", "Lun", "Mar", "Mié", "Jue", "Vie", "Sáb"];
  return dias[new Date(iso + "T12:00:00").getDay()];
}

function Dashboard({ onSalir }: { onSalir: () => void }) {
  const [navActivo, setNavActivo] = useState("resumen");
  const [boothActivo, setBoothActivo] = useState(true);
  const [modo, setModo] = useState<"cabina" | "evento">("cabina");
  const [guardandoModo, setGuardandoModo] = useState(false);
  const [prueba, setPrueba] = useState(false);
  const [guardandoPrueba, setGuardandoPrueba] = useState(false);
  const [marcos, setMarcos] = useState<any[]>([]);
  const [pagos, setPagos] = useState<any[]>([]);
  const [eventos, setEventos] = useState<any[]>([]);
  const [cargando, setCargando] = useState(true);
  const [arrastreEncima, setArrastreEncima] = useState(false);
  const [paquetes, setPaquetes] = useState<any[]>([]);
  const [perfil, setPerfil] = useState<{ rol: string; cabina_id: string | null; email: string | null }>({ rol: "cabina", cabina_id: null, email: null });
  const esAdmin = perfil.rol === "admin";
  const navItems = esAdmin ? [...NAV_ITEMS, ...NAV_ADMIN] : NAV_ITEMS;

  const cargarDatos = useCallback(async () => {
    // cada tabla carga por separado: si una falla (p. ej. permisos), las demás siguen
    const [m, p, e, modoGuardado, perf, paq, pru] = await Promise.allSettled([
      api.marcos.list(), api.pagos.list(), api.eventos.list(), api.cabinas.modo(), api.perfil.mio(), api.paquetes.list(), api.cabinas.prueba(),
    ]);
    if (pru.status === "fulfilled") setPrueba(pru.value); else console.error("Error cargando modo prueba (¿falta la columna modo_prueba? corre la migración 003):", pru.reason);
    if (perf.status === "fulfilled") setPerfil(perf.value); else console.error("Error cargando el perfil (se trata como cabina):", perf.reason);
    if (paq.status === "fulfilled") setPaquetes(paq.value); else console.error("Error cargando paquetes:", paq.reason);
    if (m.status === "fulfilled") setMarcos(m.value); else console.error("Error cargando marcos (frames):", m.reason);
    if (p.status === "fulfilled") setPagos(p.value); else console.error("Error cargando pagos (sesiones):", p.reason);
    if (e.status === "fulfilled") setEventos(e.value); else console.error("Error cargando eventos:", e.reason);
    if (modoGuardado.status === "fulfilled") setModo(modoGuardado.value); else console.error("Error cargando el modo (cabinas):", modoGuardado.reason);
    setCargando(false);
  }, []);

  useEffect(() => { cargarDatos(); }, [cargarDatos]);

  const toggleMarco = async (id: string, activo: boolean) => {
    setMarcos((prev) => prev.map((m) => m.id === id ? { ...m, activo: !activo } : m));
    try {
      await api.marcos.update(id, { activo: !activo });
    } catch (err) {
      console.error("Error actualizando el marco:", err);
      setMarcos((prev) => prev.map((m) => m.id === id ? { ...m, activo } : m));
    }
  };

  const cambiarModo = async (nuevo: "cabina" | "evento") => {
    if (nuevo === modo || guardandoModo) return;
    const anterior = modo;
    setModo(nuevo);
    setGuardandoModo(true);
    try {
      await api.cabinas.setModo(nuevo);
    } catch (err) {
      console.error("Error guardando el modo:", err);
      setModo(anterior);
      alert("No se pudo cambiar el modo. Revisa tu conexión e inténtalo de nuevo.");
    }
    setGuardandoModo(false);
  };

  const cambiarPrueba = async () => {
    if (guardandoPrueba) return;
    const anterior = prueba;
    setPrueba(!anterior);
    setGuardandoPrueba(true);
    try {
      await api.cabinas.setPrueba(!anterior);
    } catch (err) {
      console.error("Error guardando el modo prueba:", err);
      setPrueba(anterior);
      alert("No se pudo cambiar el modo prueba. Revisa tu conexión e inténtalo de nuevo.");
    }
    setGuardandoPrueba(false);
  };

  const totalIngresos = pagos.filter((p) => p.estado === "Pagado").reduce((s, p) => s + Number(p.monto), 0);
  const totalFotos = pagos.reduce((s, p) => s + Number(p.fotos), 0);
  const marcosActivos = marcos.filter((m) => m.activo).length;

  if (cargando) {
    return (
      <div className="flex h-full bg-[#e9e5dc] items-center justify-center">
        <p className="text-[10px] uppercase tracking-[0.2em] text-[#0d0d0d]/40">Cargando...</p>
      </div>
    );
  }

  return (
    <div className="flex h-full bg-[#e9e5dc] text-[#0d0d0d] overflow-hidden" style={{ fontFamily: "'Inter', sans-serif" }}>
      {/* Sidebar */}
      <aside className="w-56 flex-none flex flex-col border-r border-[#0d0d0d]/10 py-8 px-6">
        <div className="mb-12">
          <p className="text-xs uppercase tracking-[0.2em] text-[#0d0d0d]/40 mb-1">Photo Booth</p>
          <p className="text-lg font-light tracking-wide">{esAdmin ? "Admin" : "Cabina"}</p>
        </div>
        <nav className="flex-1 space-y-1">
          {navItems.map(({ id, label }) => (
            <button key={id} onClick={() => setNavActivo(id)}
              className={`w-full text-left px-0 py-2.5 text-sm transition-all duration-150 border-b border-transparent ${navActivo === id ? "text-[#0d0d0d] font-medium border-b-[#0d0d0d]" : "text-[#0d0d0d]/40 hover:text-[#0d0d0d]/70 font-light"}`}>
              {label}
            </button>
          ))}
        </nav>
        <div className="mt-auto">
          <div className="mb-4">
            <p className="text-[9px] uppercase tracking-[0.2em] text-[#0d0d0d]/30 mb-2">Modo</p>
            <div className="flex rounded-full bg-[#0d0d0d]/10 p-0.5">
              {(["cabina", "evento"] as const).map((m) => (
                <button key={m} onClick={() => cambiarModo(m)} disabled={guardandoModo}
                  className={`flex-1 py-2 rounded-full text-[10px] uppercase tracking-[0.15em] font-medium transition-all duration-200 disabled:opacity-60 ${modo === m ? "bg-[#0d0d0d] text-[#e9e5dc]" : "text-[#0d0d0d]/50 hover:text-[#0d0d0d]/80"}`}>
                  {m === "cabina" ? "Cabina" : "Evento"}
                </button>
              ))}
            </div>
          </div>
          <button onClick={cambiarPrueba} disabled={guardandoPrueba}
            title="Con el modo prueba encendido la cabina no manda nada a la impresora"
            className={`w-full mb-3 flex items-center gap-2.5 px-4 py-3 rounded-full text-xs uppercase tracking-[0.15em] font-medium transition-all duration-300 disabled:opacity-60 ${prueba ? "bg-[#0d0d0d] text-[#e9e5dc]" : "bg-[#0d0d0d]/10 text-[#0d0d0d]/50"}`}>
            <span className={`w-1.5 h-1.5 rounded-full flex-none ${prueba ? "bg-[#e9e5dc]" : "bg-[#0d0d0d]/30"}`} />
            {prueba ? "Modo prueba: sin imprimir" : "Impresión normal"}
          </button>
          <button onClick={() => setBoothActivo((v) => !v)}
            className={`w-full flex items-center gap-2.5 px-4 py-3 rounded-full text-xs uppercase tracking-[0.15em] font-medium transition-all duration-300 ${boothActivo ? "bg-[#0d0d0d] text-[#e9e5dc]" : "bg-[#0d0d0d]/10 text-[#0d0d0d]/50"}`}>
            <span className={`w-1.5 h-1.5 rounded-full flex-none ${boothActivo ? "bg-[#e9e5dc]" : "bg-[#0d0d0d]/30"}`} />
            {boothActivo ? "Booth activo" : "Booth inactivo"}
          </button>
          <button onClick={onSalir}
            className="w-full mt-4 text-left text-[10px] uppercase tracking-[0.2em] text-[#0d0d0d]/30 hover:text-[#0d0d0d]/70 transition-colors">
            Cerrar sesión
          </button>
        </div>
      </aside>

      {/* Main */}
      <main className="flex-1 overflow-y-auto">
        {prueba && (
          <div className="mx-12 mt-8 px-4 py-2.5 bg-[#0d0d0d] text-[#e9e5dc] text-[10px] uppercase tracking-[0.2em] flex items-center justify-between">
            <span>Modo prueba activo · la cabina no imprime</span>
            <button onClick={cambiarPrueba} className="underline underline-offset-4 hover:opacity-70">
              Volver a imprimir
            </button>
          </div>
        )}
        {modo === "evento" && (
          <div className="mx-12 mt-8 px-4 py-2.5 bg-[#0d0d0d] text-[#e9e5dc] text-[10px] uppercase tracking-[0.2em] flex items-center justify-between">
            <span>Modo evento activo · la cabina no cobra</span>
            <button onClick={() => cambiarModo("cabina")} className="underline underline-offset-4 hover:opacity-70">
              Volver a cabina
            </button>
          </div>
        )}
        <header className="px-12 pt-10 pb-8 flex items-start justify-between">
          <h1 className="text-4xl text-[#0d0d0d]" style={{ fontFamily: "'Playfair Display', serif", fontStyle: "italic" }}>
            {navItems.find((n) => n.id === navActivo)?.label}
          </h1>
          <p className="text-[7rem] font-bold leading-none select-none text-[#0d0d0d]/[0.06]"
            style={{ fontFamily: "'Playfair Display', serif" }}>
            {String(Math.max(0, navItems.findIndex((n) => n.id === navActivo)) + 1).padStart(2, "0")}
          </p>
        </header>
        <div className="mx-12 border-t border-[#0d0d0d]/10 mb-10" />
        <div className="px-12 pb-12">
          {navActivo === "resumen" && <Resumen totalIngresos={totalIngresos} totalFotos={totalFotos} marcosActivos={marcosActivos} boothActivo={boothActivo} setBoothActivo={setBoothActivo} pagos={pagos} marcos={marcos} />}
          {navActivo === "marcos" && <Marcos marcos={marcos} toggleMarco={toggleMarco} arrastreEncima={arrastreEncima} setArrastreEncima={setArrastreEncima} esAdmin={esAdmin} onFondoMini={async (id: string, file: File | null) => {
            const anterior = marcos.find((x) => x.id === id)?.fondo_mini_path;
            const ruta = file ? await subirImagenMarco(file) : null;
            try {
              const fila = await api.marcos.setFondoMini(id, ruta);
              setMarcos((prev) => prev.map((x) => x.id === id ? { ...x, fondo_mini_path: fila.fondo_mini_path, fondo_mini_url: urlMarco(fila.fondo_mini_path) } : x));
              if (anterior) await borrarArchivoMarco(anterior);
            } catch (err) {
              if (ruta) await borrarArchivoMarco(ruta);
              throw err;
            }
          }} onTextura={async (id: string, file: File) => {
            const ruta = await subirImagenMarco(file);
            try {
              const anterior = marcos.find((x) => x.id === id)?.textura_path;
              const fila = await api.marcos.setTextura(id, ruta);
              setMarcos((prev) => prev.map((x) => x.id === id ? { ...x, textura_path: fila.textura_path, textura_url: urlMarco(fila.textura_path) } : x));
              if (anterior) await borrarArchivoMarco(anterior);
            } catch (err) {
              await borrarArchivoMarco(ruta);
              throw err;
            }
          }} onCrear={async (nombre: string, archivo: File, meta: MetaMarco, textura?: File | null, fondoMini?: File | null) => {
            const archivo_path = await subirImagenMarco(archivo);
            let textura_path: string | undefined;
            let fondo_mini_path: string | undefined;
            try {
              if (textura) textura_path = await subirImagenMarco(textura);
              if (fondoMini) fondo_mini_path = await subirImagenMarco(fondoMini);
              const m = await api.marcos.create({
                id: nuevoIdMarco(nombre),
                nombre,
                archivo_path,
                textura_path,
                fondo_mini_path,
                ancho_px: meta.ancho_px,
                alto_px: meta.alto_px,
                fotos_compatibles: [meta.fotos],
                slots: meta.slots,
                activo: true,
              });
              setMarcos((prev) => [...prev, m]);
            } catch (err) {
              await borrarArchivoMarco(archivo_path);   // no dejar el PNG sin registro
              if (textura_path) await borrarArchivoMarco(textura_path);
              if (fondo_mini_path) await borrarArchivoMarco(fondo_mini_path);
              throw err;
            }
          }} />}
          {navActivo === "precios" && esAdmin && <Precios paquetes={paquetes}
            onGuardar={async (id: string, precio: number) => { await api.paquetes.setPrecio(id, precio); setPaquetes((prev) => prev.map((p) => p.id === id ? { ...p, precio } : p)); }}
            onToggle={async (id: string, activo: boolean) => { await api.paquetes.setActivo(id, activo); setPaquetes((prev) => prev.map((p) => p.id === id ? { ...p, activo } : p)); }}
            onCrear={async (d: any) => { const nuevo = await api.paquetes.crear(d); setPaquetes((prev) => [...prev, nuevo]); }}
            onEliminar={async (id: string) => { await api.paquetes.eliminar(id); setPaquetes((prev) => prev.filter((p) => p.id !== id)); }} />}
          {navActivo === "admins" && esAdmin && <Admins miEmail={perfil.email} miCabinaId={perfil.cabina_id} />}
          {navActivo === "fotobooth" && <PanelFotobooth boothActivo={boothActivo} setBoothActivo={setBoothActivo} />}
          {navActivo === "pagos" && <Pagos pagos={pagos} totalIngresos={totalIngresos} eventos={eventos} onActualizar={async (id: string, estado: string) => { await api.pagos.update(id, { estado }); setPagos((prev) => prev.map((p) => p.id === id ? { ...p, estado } : p)); }} />}
          {navActivo === "eventos" && <PanelEventos eventos={eventos} onCrear={async (ev: any) => { const nuevo = await api.eventos.create(ev); setEventos((prev) => [...prev, nuevo]); }} onActualizar={async (id: number, data: any) => { const actualizado = await api.eventos.update(id, data); setEventos((prev) => prev.map((e) => e.id === id ? actualizado : e)); }} onEliminar={async (id: number) => { await api.eventos.delete(id); setEventos((prev) => prev.filter((e) => e.id !== id)); }} />}
        </div>
      </main>
    </div>
  );
}

/* ─── Resumen ─── */
function Resumen({ totalIngresos, totalFotos, marcosActivos, boothActivo, setBoothActivo, pagos, marcos }: any) {
  return (
    <div className="space-y-10">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-px bg-[#0d0d0d]/10">
        {[
          { etiqueta: "Ingresos Totales", valor: `$${totalIngresos.toLocaleString()}`, sub: "pagado" },
          { etiqueta: "Fotos Tomadas", valor: totalFotos.toString(), sub: "sesión actual" },
          { etiqueta: "Marcos Activos", valor: `${marcosActivos}/${marcos.length}`, sub: "habilitados" },
          { etiqueta: "Estado", valor: boothActivo ? "En línea" : "Apagado", sub: "fotobooth" },
        ].map((s, i) => (
          <div key={i} className="bg-[#e9e5dc] p-8">
            <p className="text-[10px] uppercase tracking-[0.2em] text-[#0d0d0d]/40 mb-4">{s.etiqueta}</p>
            <p className="text-5xl font-bold text-[#0d0d0d] leading-none mb-2" style={{ fontFamily: "'Playfair Display', serif" }}>{s.valor}</p>
            <p className="text-xs text-[#0d0d0d]/40 uppercase tracking-[0.15em]">{s.sub}</p>
          </div>
        ))}
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
        <div className="lg:col-span-2">
          <p className="text-[10px] uppercase tracking-[0.2em] text-[#0d0d0d]/40 mb-6">Transacciones Recientes</p>
          {pagos.length === 0 ? (
            <p className="text-sm font-light text-[#0d0d0d]/30">Sin transacciones registradas.</p>
          ) : (
            <div className="space-y-0">
              {pagos.slice(0, 5).map((p: any, i: number) => (
                <div key={p.id} className={`flex items-center justify-between py-4 ${i < 4 ? "border-b border-[#0d0d0d]/10" : ""}`}>
                  <div className="flex items-center gap-4">
                    <span className="text-xs font-mono text-[#0d0d0d]/30 w-20">TXN-{p.ref}</span>
                    <span className="text-sm font-light">{p.invitado}</span>
                  </div>
                  <div className="flex items-center gap-6">
                    <span className="text-sm font-medium">${p.monto}</span>
                    <InsigniaEstado estado={p.estado} />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
        <div>
          <p className="text-[10px] uppercase tracking-[0.2em] text-[#0d0d0d]/40 mb-6">Control del Booth</p>
          <div className={`p-8 transition-all duration-500 ${boothActivo ? "bg-[#0d0d0d]" : "bg-[#0d0d0d]/8"}`} style={{ aspectRatio: "3/4" }}>
            <div className="h-full flex flex-col justify-between">
              <p className={`text-[10px] uppercase tracking-[0.2em] ${boothActivo ? "text-white/40" : "text-[#0d0d0d]/30"}`}>Fotobooth</p>
              <p className={`text-5xl leading-tight ${boothActivo ? "text-white" : "text-[#0d0d0d]/30"}`}
                style={{ fontFamily: "'Playfair Display', serif", fontStyle: "italic" }}>
                {boothActivo ? "En\nVivo" : "En\nPausa"}
              </p>
              <button onClick={() => setBoothActivo((v: boolean) => !v)}
                className={`flex items-center justify-between text-xs uppercase tracking-[0.2em] font-medium transition-colors ${boothActivo ? "text-white/60 hover:text-white" : "text-[#0d0d0d]/40 hover:text-[#0d0d0d]"}`}>
                <span>{boothActivo ? "Desactivar" : "Activar"}</span>
                <span>→</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ─── Marcos ─── */
const MAX_MARCO_MB = 10;

function Marcos({ marcos, toggleMarco, arrastreEncima, setArrastreEncima, onCrear, onTextura, onFondoMini, esAdmin }: any) {
  const [nombreNuevo, setNombreNuevo] = useState("");
  const [archivo, setArchivo] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [fotosSel, setFotosSel] = useState<number | null>(null);
  const [analizando, setAnalizando] = useState(false);
  const [analisis, setAnalisis] = useState<{ ancho: number; alto: number; huecos: Hueco[] } | null>(null);
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  // Textura del marco (opcional): la cabina la usa en la miniatura de la pantalla de marcos
  const [textura, setTextura] = useState<File | null>(null);
  const [texturaPreview, setTexturaPreview] = useState<string | null>(null);
  const texturaRef = useRef<HTMLInputElement>(null);
  const texturaCardRef = useRef<HTMLInputElement>(null);
  const destinoTextura = useRef<string | null>(null);
  const [subiendoTextura, setSubiendoTextura] = useState<string | null>(null);

  // Fondo del mini strip (opcional): va detrás del mini strip en la hoja de los paquetes "+ Mini Strip"
  const [fondo, setFondo] = useState<File | null>(null);
  const [fondoPreview, setFondoPreview] = useState<string | null>(null);
  const fondoRef = useRef<HTMLInputElement>(null);
  const fondoCardRef = useRef<HTMLInputElement>(null);
  const destinoFondo = useRef<string | null>(null);
  const [subiendoFondo, setSubiendoFondo] = useState<string | null>(null);

  const mensajeFondo = (f: File): string | null => {
    if (!TIPOS_TEXTURA.includes(f.type)) return "El fondo debe ser PNG, JPG o WebP.";
    if (f.size > MAX_MARCO_MB * 1024 * 1024) return `El fondo pesa más de ${MAX_MARCO_MB}MB.`;
    return null;
  };

  const elegirFondo = (f: File | undefined | null) => {
    if (!f) return;
    const msg = mensajeFondo(f);
    if (msg) { setError(msg); return; }
    setError(null);
    setFondo(f);
    setFondoPreview(URL.createObjectURL(f));
  };

  const quitarFondo = () => {
    setFondo(null);
    setFondoPreview(null);
    if (fondoRef.current) fondoRef.current.value = "";
  };

  const alElegirFondoDeMarco = async (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = "";
    const id = destinoFondo.current;
    if (!f || !id) return;
    const msg = mensajeFondo(f);
    if (msg) { setError(msg); return; }
    setError(null);
    setSubiendoFondo(id);
    try { await onFondoMini(id, f); }
    catch (err) { console.error("Error subiendo el fondo del mini strip:", err); setError("No se pudo subir el fondo. Revisa tu conexión o tus permisos (corre la migración 006)."); }
    finally { setSubiendoFondo(null); }
  };

  const quitarFondoDeMarco = async (id: string) => {
    setError(null);
    setSubiendoFondo(id);
    try { await onFondoMini(id, null); }
    catch (err) { console.error("Error quitando el fondo:", err); setError("No se pudo quitar el fondo."); }
    finally { setSubiendoFondo(null); }
  };

  const mensajeTextura = (f: File): string | null => {
    if (!TIPOS_TEXTURA.includes(f.type)) return "La textura debe ser PNG, JPG o WebP.";
    if (f.size > MAX_MARCO_MB * 1024 * 1024) return `La textura pesa más de ${MAX_MARCO_MB}MB.`;
    return null;
  };

  const elegirTextura = (f: File | undefined | null) => {
    if (!f) return;
    const msg = mensajeTextura(f);
    if (msg) { setError(msg); return; }
    setError(null);
    setTextura(f);
    setTexturaPreview(URL.createObjectURL(f));
  };

  const quitarTextura = () => {
    setTextura(null);
    setTexturaPreview(null);
    if (texturaRef.current) texturaRef.current.value = "";
  };

  const alElegirTexturaDeMarco = async (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = "";
    const id = destinoTextura.current;
    if (!f || !id) return;
    const msg = mensajeTextura(f);
    if (msg) { setError(msg); return; }
    setError(null);
    setSubiendoTextura(id);
    try { await onTextura(id, f); }
    catch (err) { console.error("Error subiendo textura:", err); setError("No se pudo subir la textura. Intenta de nuevo."); }
    finally { setSubiendoTextura(null); }
  };

  const limpiarArchivo = () => {
    quitarTextura();
    quitarFondo();
    setArchivo(null);
    setPreviewUrl(null);
    setAnalisis(null);
    setFotosSel(null);
    if (inputRef.current) inputRef.current.value = "";
  };

  const validarYFijarArchivo = async (file: File | undefined | null) => {
    setError(null);
    if (!file) return;
    if (file.type !== "image/png") {
      setError("El marco debe ser un PNG con huecos transparentes (no JPG).");
      return;
    }
    if (file.size > MAX_MARCO_MB * 1024 * 1024) {
      setError(`El archivo pesa más de ${MAX_MARCO_MB}MB.`);
      return;
    }

    setAnalizando(true);
    try {
      const res = await leerHuecosDePNG(file);
      setArchivo(file);
      setPreviewUrl(URL.createObjectURL(file));
      setAnalisis(res);
      // Si la cantidad de huecos es 2, 3 o 4, se elige sola (se puede cambiar)
      setFotosSel([2, 3, 4].includes(res.huecos.length) ? res.huecos.length : null);
      if (res.huecos.length === 0) {
        setError("No encontré huecos transparentes. Exporta el PNG con las zonas de las fotos transparentes.");
      }
      if (!nombreNuevo.trim()) {
        setNombreNuevo(file.name.replace(/\.[^/.]+$/, ""));
      }
    } catch {
      setError("No se pudo leer la imagen.");
    } finally {
      setAnalizando(false);
    }
  };

  // El tipo elegido debe coincidir con los huecos del PNG; si no, la cabina no podría colocar las fotos.
  const huecosDetectados = analisis?.huecos.length ?? 0;
  const noCoincide = !!analisis && fotosSel !== null && huecosDetectados !== fotosSel;
  const puedeAgregar = !!archivo && !!analisis && fotosSel !== null && !noCoincide && !!nombreNuevo.trim() && !analizando;

  const handleCrear = async () => {
    if (!puedeAgregar || !archivo || !analisis || fotosSel === null) return;
    setGuardando(true);
    setError(null);
    try {
      await onCrear(nombreNuevo.trim(), archivo, {
        fotos: fotosSel,
        ancho_px: analisis.ancho,
        alto_px: analisis.alto,
        slots: analisis.huecos,
      }, textura, fondo);
      setNombreNuevo("");
      limpiarArchivo();
    } catch (err: any) {
      console.error("Error subiendo marco:", err);
      setError("No se pudo subir el marco. Intenta de nuevo.");
    } finally {
      setGuardando(false);
    }
  };

  return (
    <div className="space-y-10">
      {!esAdmin ? (
        <p className="text-[10px] uppercase tracking-[0.2em] text-[#0d0d0d]/40">
          Solo un administrador puede subir marcos. Aquí puedes verlos.
        </p>
      ) : (
      <div
        onDragOver={(e) => { e.preventDefault(); setArrastreEncima(true); }}
        onDragLeave={() => setArrastreEncima(false)}
        onDrop={(e) => {
          e.preventDefault();
          setArrastreEncima(false);
          validarYFijarArchivo(e.dataTransfer.files?.[0]);
        }}
        onClick={() => inputRef.current?.click()}
        className={`border transition-all duration-200 p-16 flex flex-col items-center gap-4 cursor-pointer ${arrastreEncima ? "border-[#0d0d0d] bg-[#0d0d0d]/5" : "border-[#0d0d0d]/20 hover:border-[#0d0d0d]/50"}`}>
        <input
          ref={inputRef}
          type="file"
          accept="image/png"
          className="hidden"
          onChange={(e) => validarYFijarArchivo(e.target.files?.[0])}
        />
        {previewUrl && analisis ? (
          <div className="relative inline-block bg-white" style={{ maxHeight: 220 }}>
            <img src={previewUrl} alt="Vista previa" className="block object-contain" style={{ maxHeight: 220 }} />
            <svg className="absolute inset-0 w-full h-full" viewBox={`0 0 ${analisis.ancho} ${analisis.alto}`} preserveAspectRatio="none">
              {analisis.huecos.map((h, i) => (
                <g key={i}>
                  <rect x={h.x} y={h.y} width={h.w} height={h.h} fill="rgba(13,13,13,0.12)" stroke="#0d0d0d" strokeWidth={Math.max(2, analisis.ancho / 300)} />
                  <text x={h.x + h.w / 2} y={h.y + h.h / 2} textAnchor="middle" dominantBaseline="central"
                    fontSize={Math.max(24, analisis.ancho / 10)} fill="#0d0d0d" fontWeight="bold">{i + 1}</text>
                </g>
              ))}
            </svg>
          </div>
        ) : (
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1" strokeLinecap="round" strokeLinejoin="round" className="text-[#0d0d0d]/40">
            <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" /><polyline points="17 8 12 3 7 8" /><line x1="12" y1="3" x2="12" y2="15" />
          </svg>
        )}
        <div className="text-center">
          <p className="text-sm font-light text-[#0d0d0d]/70">
            {archivo ? archivo.name : "Arrastra un marco aquí o haz clic para elegirlo"}
          </p>
          <p className="text-[10px] uppercase tracking-[0.15em] text-[#0d0d0d]/30 mt-1">PNG transparente recomendado · máx {MAX_MARCO_MB}MB</p>
        </div>
        {analizando && <p className="text-[10px] uppercase tracking-[0.15em] text-[#0d0d0d]/40">Analizando huecos…</p>}
        {analisis && !analizando && (
          <div className="flex flex-col items-center gap-2" onClick={(e) => e.stopPropagation()}>
            <p className="text-[10px] uppercase tracking-[0.15em] text-[#0d0d0d]/50">
              Huecos detectados: {huecosDetectados} · {analisis.ancho}×{analisis.alto}px
            </p>
            <p className="text-[9px] uppercase tracking-[0.2em] text-[#0d0d0d]/30 mt-1">Tipo de foto</p>
            <div className="flex gap-1">
              {[2, 3, 4].map((n) => (
                <button key={n} type="button" onClick={() => setFotosSel(n)}
                  className={`px-4 py-1.5 text-[10px] uppercase tracking-[0.15em] border transition-colors ${fotosSel === n ? "bg-[#0d0d0d] text-[#e9e5dc] border-[#0d0d0d]" : "border-[#0d0d0d]/20 text-[#0d0d0d]/50 hover:border-[#0d0d0d]/50"}`}>
                  {n} fotos
                </button>
              ))}
            </div>
            {noCoincide && (
              <p className="text-[10px] uppercase tracking-[0.15em] text-red-500 text-center max-w-md">
                Elegiste {fotosSel} fotos pero el PNG tiene {huecosDetectados} hueco{huecosDetectados === 1 ? "" : "s"}. Cambia la opción o corrige el PNG.
              </p>
            )}
            {!noCoincide && fotosSel === null && huecosDetectados > 0 && (
              <p className="text-[10px] uppercase tracking-[0.15em] text-[#0d0d0d]/40 text-center max-w-md">
                Detecté {huecosDetectados} huecos; los marcos admiten 2, 3 o 4 fotos.
              </p>
            )}
            <div className="flex flex-col items-center gap-2 mt-3 pt-3 border-t border-[#0d0d0d]/10 w-full max-w-md">
              <p className="text-[9px] uppercase tracking-[0.2em] text-[#0d0d0d]/30">Textura del marco (opcional)</p>
              <p className="text-[10px] font-light text-[#0d0d0d]/40 text-center">
                Imagen con el diseño o papel del marco. El software la usa en la miniatura de la pantalla de marcos, así se ve mejor que el PNG con huecos.
              </p>
              {textura ? (
                <div className="flex items-center gap-3">
                  {texturaPreview && <img src={texturaPreview} alt="Textura" className="w-10 h-10 object-cover border border-[#0d0d0d]/20" />}
                  <span className="text-[10px] font-light text-[#0d0d0d]/60 max-w-[200px] truncate">{textura.name}</span>
                  <button type="button" onClick={quitarTextura} className="text-[9px] uppercase tracking-[0.2em] text-[#0d0d0d]/30 hover:text-[#0d0d0d]/60">Quitar</button>
                </div>
              ) : (
                <button type="button" onClick={() => texturaRef.current?.click()}
                  className="px-4 py-1.5 text-[10px] uppercase tracking-[0.15em] border border-[#0d0d0d]/20 text-[#0d0d0d]/50 hover:border-[#0d0d0d]/50 transition-colors">
                  Elegir textura
                </button>
              )}
              <input ref={texturaRef} type="file" accept="image/png,image/jpeg,image/webp" className="hidden"
                onChange={(e) => elegirTextura(e.target.files?.[0])} />
            </div>
            <div className="flex flex-col items-center gap-2 mt-3 pt-3 border-t border-[#0d0d0d]/10 w-full max-w-md">
              <p className="text-[9px] uppercase tracking-[0.2em] text-[#0d0d0d]/30">Fondo del mini strip (opcional)</p>
              <p className="text-[10px] font-light text-[#0d0d0d]/40 text-center">
                En los paquetes con mini strip sale un solo mini strip y esta imagen queda detrás, en ese lado de la hoja (en lugar de blanco).
                Mide 600 × 1800 px; si es de otro tamaño se ajusta llenando el espacio.
              </p>
              {fondo ? (
                <div className="flex items-center gap-3">
                  {fondoPreview && <img src={fondoPreview} alt="Fondo" className="w-8 h-14 object-cover border border-[#0d0d0d]/20" />}
                  <span className="text-[10px] font-light text-[#0d0d0d]/60 max-w-[200px] truncate">{fondo.name}</span>
                  <button type="button" onClick={quitarFondo} className="text-[9px] uppercase tracking-[0.2em] text-[#0d0d0d]/30 hover:text-[#0d0d0d]/60">Quitar</button>
                </div>
              ) : (
                <button type="button" onClick={() => fondoRef.current?.click()}
                  className="px-4 py-1.5 text-[10px] uppercase tracking-[0.15em] border border-[#0d0d0d]/20 text-[#0d0d0d]/50 hover:border-[#0d0d0d]/50 transition-colors">
                  Elegir fondo
                </button>
              )}
              <input ref={fondoRef} type="file" accept="image/png,image/jpeg,image/webp" className="hidden"
                onChange={(e) => elegirFondo(e.target.files?.[0])} />
            </div>
            <button type="button" onClick={limpiarArchivo} className="text-[9px] uppercase tracking-[0.2em] text-[#0d0d0d]/30 hover:text-[#0d0d0d]/60 mt-1">
              Quitar archivo
            </button>
          </div>
        )}
        <div className="flex gap-2 mt-2" onClick={(e) => e.stopPropagation()}>
          <input value={nombreNuevo} onChange={(e) => setNombreNuevo(e.target.value)}
            placeholder="Nombre del marco"
            className="px-4 py-2 bg-transparent border border-[#0d0d0d]/20 text-sm font-light focus:outline-none focus:border-[#0d0d0d]/50 placeholder-[#0d0d0d]/30"
            onKeyDown={(e) => e.key === "Enter" && handleCrear()} />
          <button onClick={handleCrear} disabled={guardando || !puedeAgregar}
            className="px-6 py-2 bg-[#0d0d0d] text-[#e9e5dc] text-[10px] uppercase tracking-[0.2em] font-medium hover:bg-[#0d0d0d]/80 transition-colors disabled:opacity-40">
            {guardando ? "Subiendo..." : "Agregar"}
          </button>
        </div>
        {error && <p className="text-[10px] uppercase tracking-[0.15em] text-red-500">{error}</p>}
      </div>
      )}
      <input ref={texturaCardRef} type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={alElegirTexturaDeMarco} />
      <input ref={fondoCardRef} type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={alElegirFondoDeMarco} />
      <div>
        <div className="flex items-center justify-between mb-6">
          <p className="text-[10px] uppercase tracking-[0.2em] text-[#0d0d0d]/40">Marcos instalados ({marcos.length})</p>
          <p className="text-[10px] uppercase tracking-[0.15em] text-[#0d0d0d]/40">{marcos.filter((m: any) => m.activo).length} activos</p>
        </div>
        {marcos.length === 0 ? (
          <p className="text-sm font-light text-[#0d0d0d]/30">Sin marcos. Agrega uno arriba.</p>
        ) : (
          <div className="grid grid-cols-3 lg:grid-cols-6 gap-px bg-[#0d0d0d]/10">
            {marcos.map((marco: any) => (
              <div key={marco.id} className={`bg-[#e9e5dc] p-5 flex flex-col gap-4 transition-all duration-200 ${!marco.activo ? "opacity-35" : ""}`}>
                <div className="mx-auto bg-white p-1.5 shadow-sm flex items-center justify-center" style={{ width: 44, height: 64 }}>
                  {urlMarco(marco.archivo_path) ? (
                    <img src={urlMarco(marco.archivo_path)!} alt={marco.nombre} className="max-w-full max-h-full object-contain" />
                  ) : (
                    [...Array(3)].map((_, i) => <div key={i} className="bg-[#d8d4cc] mb-0.5 last:mb-0 w-full" style={{ height: 20 }} />)
                  )}
                </div>
                <div className="text-center">
                  <p className="text-[10px] font-light text-[#0d0d0d]/60 truncate">{marco.nombre}</p>
                  <p className={`text-[9px] uppercase tracking-[0.15em] mt-1.5 ${(marco.fotos_compatibles ?? []).length ? "text-[#0d0d0d]/40" : "text-red-500"}`}>
                    {(marco.fotos_compatibles ?? []).length ? `${(marco.fotos_compatibles as number[]).join(" · ")} fotos` : "Sin definir"}
                  </p>
                  <p className={`text-[8px] uppercase tracking-[0.12em] mt-1 ${marco.textura_path ? "text-[#0d0d0d]/40" : "text-[#0d0d0d]/25"}`}>
                    {subiendoTextura === marco.id ? "Subiendo…" : marco.textura_path ? "Con textura" : "Sin textura"}
                  </p>
                  {esAdmin && (
                    <button type="button" disabled={subiendoTextura === marco.id}
                      onClick={() => { destinoTextura.current = marco.id; texturaCardRef.current?.click(); }}
                      className="text-[8px] uppercase tracking-[0.15em] text-[#0d0d0d]/40 hover:text-[#0d0d0d]/80 underline underline-offset-2 mt-0.5 disabled:opacity-40">
                      {marco.textura_path ? "Cambiar textura" : "Subir textura"}
                    </button>
                  )}
                  <p className={`text-[8px] uppercase tracking-[0.12em] mt-1 ${marco.fondo_mini_path ? "text-[#0d0d0d]/40" : "text-[#0d0d0d]/25"}`}>
                    {subiendoFondo === marco.id ? "Subiendo…" : marco.fondo_mini_path ? "Con fondo mini strip" : "Sin fondo mini strip"}
                  </p>
                  {esAdmin && (
                    <div className="flex flex-col items-center">
                      <button type="button" disabled={subiendoFondo === marco.id}
                        onClick={() => { destinoFondo.current = marco.id; fondoCardRef.current?.click(); }}
                        className="text-[8px] uppercase tracking-[0.15em] text-[#0d0d0d]/40 hover:text-[#0d0d0d]/80 underline underline-offset-2 mt-0.5 disabled:opacity-40">
                        {marco.fondo_mini_path ? "Cambiar fondo" : "Subir fondo"}
                      </button>
                      {marco.fondo_mini_path && (
                        <button type="button" disabled={subiendoFondo === marco.id} onClick={() => quitarFondoDeMarco(marco.id)}
                          className="text-[8px] uppercase tracking-[0.15em] text-[#0d0d0d]/30 hover:text-red-500 mt-0.5 disabled:opacity-40">
                          Quitar fondo
                        </button>
                      )}
                    </div>
                  )}
                  {marco.archivo_path && (!marco.slots || marco.slots.length === 0) && (
                    <p className="text-[8px] uppercase tracking-[0.12em] text-red-500 mt-1" title="Sin huecos guardados: la cabina no puede usar este marco. Vuelve a subirlo.">Sin huecos</p>
                  )}
                </div>
                <button onClick={() => esAdmin && toggleMarco(marco.id, marco.activo)} disabled={!esAdmin}
                  className={`text-[9px] uppercase tracking-[0.2em] font-medium py-1.5 transition-colors disabled:cursor-default ${marco.activo ? "bg-[#0d0d0d] text-[#e9e5dc]" : "bg-[#0d0d0d]/10 text-[#0d0d0d]/40"}`}>
                  {marco.activo ? "Activo" : "Inactivo"}
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

/* ─── Panel Fotobooth ─── */
function PanelFotobooth({ boothActivo, setBoothActivo }: any) {
  const [cuenta, setCuenta] = useState(3);
  const [flash, setFlash] = useState(false);
  const [copias, setCopias] = useState(1);

  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-px bg-[#0d0d0d]/10 max-w-3xl">
      <div className={`lg:col-span-1 p-8 flex flex-col justify-between transition-all duration-500 cursor-pointer ${boothActivo ? "bg-[#0d0d0d]" : "bg-[#0d0d0d]/8"}`}
        style={{ minHeight: 360 }} onClick={() => setBoothActivo((v: boolean) => !v)}>
        <p className={`text-[10px] uppercase tracking-[0.2em] ${boothActivo ? "text-white/40" : "text-[#0d0d0d]/30"}`}>Estado</p>
        <div>
          <p className={`text-6xl leading-none mb-2 ${boothActivo ? "text-white" : "text-[#0d0d0d]/20"}`}
            style={{ fontFamily: "'Playfair Display', serif", fontStyle: "italic" }}>
            {boothActivo ? "On" : "Off"}
          </p>
          <p className={`text-xs font-light ${boothActivo ? "text-white/50" : "text-[#0d0d0d]/30"}`}>
            {boothActivo ? "Los invitados pueden tomar fotos" : "Toca para activar"}
          </p>
        </div>
        <span className={`text-lg ${boothActivo ? "text-white/40" : "text-[#0d0d0d]/20"}`}>→</span>
      </div>
      <div className="lg:col-span-2 bg-[#e9e5dc] p-8 space-y-8">
        <p className="text-[10px] uppercase tracking-[0.2em] text-[#0d0d0d]/40">Configuración</p>
        <div className="space-y-6">
          <div>
            <p className="text-sm font-light mb-3">Cuenta regresiva</p>
            <div className="flex gap-2">
              {[3, 5, 10].map((s) => (
                <button key={s} onClick={() => setCuenta(s)}
                  className={`px-5 py-2.5 text-sm font-light transition-colors ${cuenta === s ? "bg-[#0d0d0d] text-[#e9e5dc]" : "bg-[#0d0d0d]/8 text-[#0d0d0d]/60 hover:bg-[#0d0d0d]/15"}`}>
                  {s}s
                </button>
              ))}
            </div>
          </div>
          <div className="flex items-center justify-between py-4 border-t border-[#0d0d0d]/10">
            <div>
              <p className="text-sm font-light">Efecto flash</p>
              <p className="text-[10px] uppercase tracking-[0.15em] text-[#0d0d0d]/40 mt-0.5">Animación al capturar</p>
            </div>
            <button onClick={() => setFlash((v) => !v)}
              className={`w-12 h-6 rounded-full transition-colors duration-200 relative ${flash ? "bg-[#0d0d0d]" : "bg-[#0d0d0d]/15"}`}>
              <span className={`absolute top-1 w-4 h-4 rounded-full bg-[#e9e5dc] shadow transition-transform duration-200 ${flash ? "translate-x-7" : "translate-x-1"}`} />
            </button>
          </div>
          <div className="flex items-center justify-between py-4 border-t border-[#0d0d0d]/10">
            <div>
              <p className="text-sm font-light">Copias a imprimir</p>
              <p className="text-[10px] uppercase tracking-[0.15em] text-[#0d0d0d]/40 mt-0.5">Por sesión</p>
            </div>
            <div className="flex items-center gap-4">
              <button onClick={() => setCopias((v) => Math.max(1, v - 1))} className="w-8 h-8 flex items-center justify-center text-[#0d0d0d]/40 hover:text-[#0d0d0d] text-lg font-light">−</button>
              <span className="text-2xl font-bold w-6 text-center" style={{ fontFamily: "'Playfair Display', serif" }}>{copias}</span>
              <button onClick={() => setCopias((v) => Math.min(5, v + 1))} className="w-8 h-8 flex items-center justify-center text-[#0d0d0d]/40 hover:text-[#0d0d0d] text-lg font-light">+</button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ─── Pagos ─── */
function Pagos({ pagos, totalIngresos, eventos, onActualizar }: any) {
  const [filtro, setFiltro] = useState("Todos");
  const filtros = ["Todos", "Pagado", "Pendiente"];
  const filtrados = filtro === "Todos" ? pagos : pagos.filter((p: any) => p.estado === filtro);
  const pendientes = pagos.filter((p: any) => p.estado === "Pendiente").reduce((s: number, p: any) => s + Number(p.monto), 0);

  return (
    <div className="space-y-10">
      <div className="grid grid-cols-3 gap-px bg-[#0d0d0d]/10">
        {[
          { etiqueta: "Total Recaudado", valor: `$${totalIngresos.toLocaleString()}`, sub: "pagado" },
          { etiqueta: "Pendiente", valor: `$${pendientes}`, sub: "por cobrar" },
          { etiqueta: "Transacciones", valor: pagos.length.toString(), sub: "total" },
        ].map((s, i) => (
          <div key={i} className="bg-[#e9e5dc] p-8">
            <p className="text-[10px] uppercase tracking-[0.2em] text-[#0d0d0d]/40 mb-3">{s.etiqueta}</p>
            <p className="text-4xl font-bold leading-none mb-1" style={{ fontFamily: "'Playfair Display', serif" }}>{s.valor}</p>
            <p className="text-[10px] uppercase tracking-[0.15em] text-[#0d0d0d]/40">{s.sub}</p>
          </div>
        ))}
      </div>
      <div>
        <div className="flex items-center justify-between mb-6">
          <p className="text-[10px] uppercase tracking-[0.2em] text-[#0d0d0d]/40">Historial de Pagos</p>
          <div className="flex gap-1">
            {filtros.map((f) => (
              <button key={f} onClick={() => setFiltro(f)}
                className={`px-3 py-1.5 text-[10px] uppercase tracking-[0.15em] transition-colors ${filtro === f ? "bg-[#0d0d0d] text-[#e9e5dc]" : "text-[#0d0d0d]/40 hover:text-[#0d0d0d]"}`}>
                {f}
              </button>
            ))}
          </div>
        </div>
        <div className="border-t border-[#0d0d0d]/10">
          <div className="grid grid-cols-6 py-3 border-b border-[#0d0d0d]/10">
            {["ID", "Sesión", "Fotos", "Monto", "Fecha", "Estado"].map((h) => (
              <p key={h} className="text-[9px] uppercase tracking-[0.2em] text-[#0d0d0d]/30">{h}</p>
            ))}
          </div>
          {filtrados.length === 0 ? (
            <p className="py-8 text-sm font-light text-[#0d0d0d]/30">Sin resultados.</p>
          ) : (
            filtrados.map((p: any, i: number) => (
              <div key={p.id} className={`grid grid-cols-6 py-4 items-center border-b border-[#0d0d0d]/8 hover:bg-[#0d0d0d]/3 transition-colors ${i % 2 === 1 ? "bg-[#0d0d0d]/[0.015]" : ""}`}>
                <p className="text-[10px] font-mono text-[#0d0d0d]/30">TXN-{p.ref}</p>
                <div>
                  <p className="text-sm font-light">{p.invitado}</p>
                  <p className="text-[10px] text-[#0d0d0d]/30">{p.email}</p>
                </div>
                <p className="text-sm font-light tabular-nums">{p.fotos}</p>
                <p className="text-sm font-medium">${p.monto}</p>
                <p className="text-[10px] uppercase tracking-[0.1em] text-[#0d0d0d]/40">{p.fecha}</p>
                <select value={p.estado} onChange={(e) => onActualizar(p.id, e.target.value)}
                  className="bg-transparent text-[9px] uppercase tracking-[0.18em] font-medium focus:outline-none cursor-pointer text-[#0d0d0d]/60">
                  {["Pagado", "Pendiente"].map((o) => <option key={o} value={o}>{o}</option>)}
                </select>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}

/* ─── Panel Eventos ─── */
function PanelEventos({ eventos, onCrear, onActualizar, onEliminar }: any) {
  const [seleccionado, setSeleccionado] = useState<number | null>(eventos[0]?.id ?? null);
  const [mostrarForm, setMostrarForm] = useState(false);
  const [guardando, setGuardando] = useState(false);
  const [form, setForm] = useState({ nombre: "", lugar: "", fecha: "", hora: "", anfitrion: "", paquete: "Estándar · 3h", invitados: 100, notas: "" });

  const evento = eventos.find((e: any) => e.id === seleccionado);

  const handleCrear = async () => {
    if (!form.nombre || !form.fecha || !form.lugar) return;
    setGuardando(true);
    const nuevo = await onCrear({ ...form, activo: false, fotos: 0 });
    setSeleccionado(nuevo.id);
    setMostrarForm(false);
    setForm({ nombre: "", lugar: "", fecha: "", hora: "", anfitrion: "", paquete: "Estándar · 3h", invitados: 100, notas: "" });
    setGuardando(false);
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
      {/* Lista */}
      <div className="lg:col-span-1">
        <div className="flex items-center justify-between mb-5">
          <p className="text-[10px] uppercase tracking-[0.2em] text-[#0d0d0d]/40">Próximos Eventos</p>
          <button onClick={() => setMostrarForm((v) => !v)}
            className={`text-[10px] uppercase tracking-[0.15em] font-medium transition-colors ${mostrarForm ? "text-[#0d0d0d]/40" : "text-[#0d0d0d] underline underline-offset-2"}`}>
            {mostrarForm ? "Cancelar" : "+ Nuevo"}
          </button>
        </div>

        {/* Form nuevo evento */}
        {mostrarForm && (
          <div className="mb-4 bg-[#0d0d0d]/5 p-5 space-y-3">
            <p className="text-[10px] uppercase tracking-[0.2em] text-[#0d0d0d]/40 mb-4">Nuevo Evento</p>
            {[
              { key: "nombre", label: "Nombre", type: "text", placeholder: "Boda Martínez" },
              { key: "lugar", label: "Lugar", type: "text", placeholder: "Salón Royal, CDMX" },
              { key: "fecha", label: "Fecha", type: "date", placeholder: "" },
              { key: "hora", label: "Hora", type: "text", placeholder: "7:00 PM" },
              { key: "anfitrion", label: "Anfitrión", type: "text", placeholder: "Ana & Luis" },
            ].map(({ key, label, type, placeholder }) => (
              <div key={key}>
                <p className="text-[9px] uppercase tracking-[0.2em] text-[#0d0d0d]/30 mb-1">{label}</p>
                <input type={type} placeholder={placeholder} value={(form as any)[key]}
                  onChange={(e) => setForm((f) => ({ ...f, [key]: e.target.value }))}
                  className="w-full bg-transparent border-b border-[#0d0d0d]/20 text-sm font-light py-1.5 focus:outline-none focus:border-[#0d0d0d]/60 placeholder-[#0d0d0d]/20" />
              </div>
            ))}
            <div>
              <p className="text-[9px] uppercase tracking-[0.2em] text-[#0d0d0d]/30 mb-1">Paquete</p>
              <select value={form.paquete} onChange={(e) => setForm((f) => ({ ...f, paquete: e.target.value }))}
                className="w-full bg-transparent border-b border-[#0d0d0d]/20 text-sm font-light py-1.5 focus:outline-none">
                {["Básico · 2h", "Estándar · 3h", "Premium · 4h", "Empresarial · 2h"].map((o) => <option key={o}>{o}</option>)}
              </select>
            </div>
            <div>
              <p className="text-[9px] uppercase tracking-[0.2em] text-[#0d0d0d]/30 mb-1">Invitados</p>
              <input type="number" value={form.invitados}
                onChange={(e) => setForm((f) => ({ ...f, invitados: parseInt(e.target.value) || 0 }))}
                className="w-full bg-transparent border-b border-[#0d0d0d]/20 text-sm font-light py-1.5 focus:outline-none" />
            </div>
            <button onClick={handleCrear} disabled={guardando || !form.nombre || !form.fecha}
              className="w-full mt-2 py-2.5 bg-[#0d0d0d] text-[#e9e5dc] text-[10px] uppercase tracking-[0.2em] font-medium hover:bg-[#0d0d0d]/80 transition-colors disabled:opacity-40">
              {guardando ? "Guardando..." : "Crear Evento"}
            </button>
          </div>
        )}

        {/* Event list */}
        <div className="space-y-px">
          {eventos.length === 0 ? (
            <p className="text-sm font-light text-[#0d0d0d]/30">Sin eventos. Crea uno.</p>
          ) : (
            eventos.map((ev: any) => (
              <button key={ev.id} onClick={() => setSeleccionado(ev.id)}
                className={`w-full text-left flex items-stretch transition-all duration-150 ${seleccionado === ev.id ? "bg-[#0d0d0d]" : "bg-[#0d0d0d]/5 hover:bg-[#0d0d0d]/10"}`}>
                <div className={`flex flex-col items-center justify-center px-4 py-4 min-w-[56px] border-r ${seleccionado === ev.id ? "border-white/10" : "border-[#0d0d0d]/10"}`}>
                  <p className={`text-[9px] uppercase tracking-[0.15em] ${seleccionado === ev.id ? "text-white/40" : "text-[#0d0d0d]/30"}`}>{diaSemana(ev.fecha)}</p>
                  <p className={`text-xl font-bold leading-tight ${seleccionado === ev.id ? "text-white" : "text-[#0d0d0d]"}`} style={{ fontFamily: "'Playfair Display', serif" }}>
                    {ev.fecha.split("-")[2]}
                  </p>
                  <p className={`text-[9px] uppercase tracking-[0.1em] ${seleccionado === ev.id ? "text-white/40" : "text-[#0d0d0d]/30"}`}>
                    {MESES[parseInt(ev.fecha.split("-")[1]) - 1]}
                  </p>
                </div>
                <div className="flex-1 px-4 py-4">
                  <div className="flex items-start justify-between gap-2">
                    <p className={`text-sm font-medium leading-tight ${seleccionado === ev.id ? "text-white" : "text-[#0d0d0d]"}`}>{ev.nombre}</p>
                    {ev.activo && (
                      <span className={`text-[8px] uppercase tracking-[0.15em] px-1.5 py-0.5 flex-none ${seleccionado === ev.id ? "bg-white/10 text-white/60" : "bg-[#0d0d0d]/10 text-[#0d0d0d]/50"}`}>Activo</span>
                    )}
                  </div>
                  <p className={`text-[10px] mt-1 ${seleccionado === ev.id ? "text-white/40" : "text-[#0d0d0d]/40"}`}>
                    {ev.hora} · {ev.lugar?.split(",")[0]}
                  </p>
                </div>
              </button>
            ))
          )}
        </div>
      </div>

      {/* Detail */}
      {evento ? (
        <div className="lg:col-span-2 space-y-6">
          <div className={`p-10 transition-all duration-300 ${evento.activo ? "bg-[#0d0d0d]" : "bg-[#0d0d0d]/8"}`}>
            <div className="flex items-start justify-between mb-6">
              <p className={`text-[10px] uppercase tracking-[0.2em] ${evento.activo ? "text-white/30" : "text-[#0d0d0d]/30"}`}>
                {formatFecha(evento.fecha)} · {evento.hora}
              </p>
              <div className="flex items-center gap-3">
                <span className={`text-[9px] uppercase tracking-[0.18em] px-3 py-1.5 font-medium ${evento.activo ? "bg-white/10 text-white/70" : "bg-[#0d0d0d]/10 text-[#0d0d0d]/40"}`}>
                  {evento.activo ? "● En curso — sin cobro" : "○ Próximo — cobro activo"}
                </span>
                <button onClick={() => onActualizar(evento.id, { activo: !evento.activo })}
                  className={`text-[9px] uppercase tracking-[0.15em] px-3 py-1.5 font-medium transition-colors border ${evento.activo ? "border-white/20 text-white/50 hover:text-white/80" : "border-[#0d0d0d]/20 text-[#0d0d0d]/40 hover:text-[#0d0d0d]/70"}`}>
                  {evento.activo ? "Desactivar" : "Activar"}
                </button>
              </div>
            </div>
            <p className={`text-5xl leading-none mb-3 ${evento.activo ? "text-white" : "text-[#0d0d0d]"}`}
              style={{ fontFamily: "'Playfair Display', serif", fontStyle: "italic" }}>{evento.nombre}</p>
            <p className={`text-sm font-light ${evento.activo ? "text-white/40" : "text-[#0d0d0d]/40"}`}>{evento.lugar}</p>
            <div className={`mt-6 pt-6 border-t flex items-center gap-3 ${evento.activo ? "border-white/10" : "border-[#0d0d0d]/10"}`}>
              <div className={`w-1.5 h-1.5 rounded-full ${evento.activo ? "bg-white/30" : "bg-[#0d0d0d]/30"}`} />
              <p className={`text-xs font-light ${evento.activo ? "text-white/40" : "text-[#0d0d0d]/40"}`}>
                {evento.activo
                  ? "Evento activo — el cobro está suspendido mientras el booth esté en sesión"
                  : "Evento sin iniciar — el cobro está habilitado para este evento"}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-px bg-[#0d0d0d]/10">
            {[
              { etiqueta: "Anfitrión", valor: evento.anfitrion || "—" },
              { etiqueta: "Paquete", valor: evento.paquete || "—" },
              { etiqueta: "Invitados esperados", valor: `${evento.invitados || 0} personas` },
              { etiqueta: "Fotos tomadas", valor: evento.activo ? `${evento.fotos || 0}` : "—" },
            ].map((d, i) => (
              <div key={i} className="bg-[#e9e5dc] p-6">
                <p className="text-[9px] uppercase tracking-[0.2em] text-[#0d0d0d]/30 mb-1">{d.etiqueta}</p>
                <p className="text-sm font-light">{d.valor}</p>
              </div>
            ))}
          </div>

          <div>
            <p className="text-[10px] uppercase tracking-[0.2em] text-[#0d0d0d]/40 mb-3">Notas</p>
            <NotasEvento key={evento.id} inicial={evento.notas || ""} onGuardar={(notas: string) => onActualizar(evento.id, { notas })} />
          </div>

          <button onClick={() => { onEliminar(evento.id); setSeleccionado(null); }}
            className="text-[9px] uppercase tracking-[0.2em] text-[#0d0d0d]/25 hover:text-red-400 transition-colors">
            Eliminar evento
          </button>
        </div>
      ) : (
        <div className="lg:col-span-2 flex items-center justify-center">
          <p className="text-sm font-light text-[#0d0d0d]/30">Selecciona o crea un evento.</p>
        </div>
      )}
    </div>
  );
}

function NotasEvento({ inicial, onGuardar }: { inicial: string; onGuardar: (n: string) => void }) {
  const [notas, setNotas] = useState(inicial);
  const [guardando, setGuardando] = useState(false);
  return (
    <>
      <textarea value={notas} onChange={(e) => setNotas(e.target.value)}
        placeholder="Agrega notas para este evento..."
        className="w-full bg-transparent border border-[#0d0d0d]/15 text-sm font-light text-[#0d0d0d] p-5 resize-none h-24 focus:outline-none focus:border-[#0d0d0d]/40 placeholder-[#0d0d0d]/20" />
      <button onClick={async () => { setGuardando(true); await onGuardar(notas); setGuardando(false); }}
        className="mt-2 px-6 py-2.5 bg-[#0d0d0d] text-[#e9e5dc] text-[10px] uppercase tracking-[0.2em] font-medium hover:bg-[#0d0d0d]/80 transition-colors disabled:opacity-40">
        {guardando ? "Guardando..." : "Guardar notas"}
      </button>
    </>
  );
}

/* ─── Shared ─── */
function InsigniaEstado({ estado }: { estado: string }) {
  const estilos: Record<string, string> = {
    Pagado: "text-[#2a6b3a]",
    Pendiente: "text-[#7a5a1e]",
    Fallido: "text-[#8b2a2a]",
  };
  return <span className={`text-[9px] uppercase tracking-[0.18em] font-medium ${estilos[estado] || "text-[#0d0d0d]/40"}`}>{estado}</span>;
}

/* ─── Login ─── */
function Login({ avisoInicial = "" }: { avisoInicial?: string }) {
  const [correo, setCorreo] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState(avisoInicial);
  const [aviso, setAviso] = useState("");
  const [entrando, setEntrando] = useState(false);
  const [enviando, setEnviando] = useState(false);

  const entrar = async () => {
    if (!correo || !password) return;
    setEntrando(true);
    setError("");
    setAviso("");
    const { error } = await supabase.auth.signInWithPassword({ email: correo, password });
    if (error) setError("Correo o contraseña incorrectos.");
    setEntrando(false);
  };

  const recuperar = async () => {
    setError("");
    setAviso("");
    if (!correo) {
      setError("Escribe tu correo para enviarte el enlace.");
      return;
    }
    setEnviando(true);
    const { error } = await supabase.auth.resetPasswordForEmail(correo, {
      redirectTo: `${window.location.origin}${import.meta.env.BASE_URL}`,
    });
    setEnviando(false);
    if (error) setError("No se pudo enviar el enlace. Intenta de nuevo en unos minutos.");
    else setAviso("Si el correo existe, te enviamos un enlace para crear una contraseña nueva.");
  };

  return (
    <div className="flex min-h-screen bg-[#e9e5dc] text-[#0d0d0d] items-center justify-center px-6" style={{ fontFamily: "'Inter', sans-serif" }}>
      <div className="w-full max-w-xs">
        <p className="text-xs uppercase tracking-[0.2em] text-[#0d0d0d]/40 mb-1">Photo Booth</p>
        <h1 className="text-4xl mb-10" style={{ fontFamily: "'Playfair Display', serif", fontStyle: "italic" }}>Iniciar sesión</h1>
        <div className="space-y-6">
          <div>
            <p className="text-[9px] uppercase tracking-[0.2em] text-[#0d0d0d]/30 mb-1">Correo</p>
            <input type="email" value={correo} autoComplete="email"
              onChange={(e) => setCorreo(e.target.value)}
              className="w-full bg-transparent border-b border-[#0d0d0d]/20 text-sm font-light py-1.5 focus:outline-none focus:border-[#0d0d0d]/60" />
          </div>
          <div>
            <p className="text-[9px] uppercase tracking-[0.2em] text-[#0d0d0d]/30 mb-1">Contraseña</p>
            <input type="password" value={password} autoComplete="current-password"
              onChange={(e) => setPassword(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && entrar()}
              className="w-full bg-transparent border-b border-[#0d0d0d]/20 text-sm font-light py-1.5 focus:outline-none focus:border-[#0d0d0d]/60" />
          </div>
          {error && <p className="text-xs text-[#8b2a2a]">{error}</p>}
          {aviso && <p className="text-xs text-[#2a6b3a]">{aviso}</p>}
          <button onClick={entrar} disabled={entrando || !correo || !password}
            className="w-full py-2.5 bg-[#0d0d0d] text-[#e9e5dc] text-[10px] uppercase tracking-[0.2em] font-medium hover:bg-[#0d0d0d]/80 transition-colors disabled:opacity-40">
            {entrando ? "Entrando..." : "Entrar"}
          </button>
          <button onClick={recuperar} disabled={enviando}
            className="w-full text-left text-[10px] uppercase tracking-[0.2em] text-[#0d0d0d]/40 hover:text-[#0d0d0d]/70 transition-colors disabled:opacity-40">
            {enviando ? "Enviando enlace..." : "¿Olvidaste tu contraseña?"}
          </button>
        </div>
      </div>
    </div>
  );
}

/* ─── Contraseña nueva (después de abrir el enlace del correo) ─── */
function NuevaPassword({ onListo }: { onListo: () => void }) {
  const [password, setPassword] = useState("");
  const [confirmar, setConfirmar] = useState("");
  const [error, setError] = useState("");
  const [guardando, setGuardando] = useState(false);

  const guardar = async () => {
    setError("");
    if (password.length < 8) {
      setError("Usa al menos 8 caracteres.");
      return;
    }
    if (password !== confirmar) {
      setError("Las contraseñas no coinciden.");
      return;
    }
    setGuardando(true);
    const { error } = await supabase.auth.updateUser({ password });
    setGuardando(false);
    if (error) {
      setError(error.message);
      return;
    }
    // limpia el #...type=recovery de la URL
    window.history.replaceState(null, "", window.location.pathname);
    onListo();
  };

  return (
    <div className="flex min-h-screen bg-[#e9e5dc] text-[#0d0d0d] items-center justify-center px-6" style={{ fontFamily: "'Inter', sans-serif" }}>
      <div className="w-full max-w-xs">
        <p className="text-xs uppercase tracking-[0.2em] text-[#0d0d0d]/40 mb-1">Photo Booth</p>
        <h1 className="text-4xl mb-10" style={{ fontFamily: "'Playfair Display', serif", fontStyle: "italic" }}>Contraseña nueva</h1>
        <div className="space-y-6">
          <div>
            <p className="text-[9px] uppercase tracking-[0.2em] text-[#0d0d0d]/30 mb-1">Contraseña nueva</p>
            <input type="password" value={password} autoComplete="new-password"
              onChange={(e) => setPassword(e.target.value)}
              className="w-full bg-transparent border-b border-[#0d0d0d]/20 text-sm font-light py-1.5 focus:outline-none focus:border-[#0d0d0d]/60" />
          </div>
          <div>
            <p className="text-[9px] uppercase tracking-[0.2em] text-[#0d0d0d]/30 mb-1">Repite la contraseña</p>
            <input type="password" value={confirmar} autoComplete="new-password"
              onChange={(e) => setConfirmar(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && guardar()}
              className="w-full bg-transparent border-b border-[#0d0d0d]/20 text-sm font-light py-1.5 focus:outline-none focus:border-[#0d0d0d]/60" />
          </div>
          {error && <p className="text-xs text-[#8b2a2a]">{error}</p>}
          <button onClick={guardar} disabled={guardando || !password || !confirmar}
            className="w-full py-2.5 bg-[#0d0d0d] text-[#e9e5dc] text-[10px] uppercase tracking-[0.2em] font-medium hover:bg-[#0d0d0d]/80 transition-colors disabled:opacity-40">
            {guardando ? "Guardando..." : "Guardar contraseña"}
          </button>
        </div>
      </div>
    </div>
  );
}

/* ─── Paquetes y precios ─── */
function Precios({ paquetes, onGuardar, onToggle, onCrear, onEliminar }: any) {
  const [borrador, setBorrador] = useState<Record<string, string>>({});
  const [guardando, setGuardando] = useState<string | null>(null);
  const [guardado, setGuardado] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [nombre, setNombre] = useState("");
  const [numFotos, setNumFotos] = useState(3);
  const [miniStrip, setMiniStrip] = useState(false);
  const [precioNuevo, setPrecioNuevo] = useState("");
  const [creando, setCreando] = useState(false);

  const valor = (p: any) => borrador[p.id] ?? String(p.precio ?? 0);
  const cambiado = (p: any) => borrador[p.id] !== undefined && Number(borrador[p.id]) !== Number(p.precio);

  const guardar = async (p: any) => {
    const n = Number(borrador[p.id]);
    if (borrador[p.id] === "" || !Number.isFinite(n) || n < 0) {
      setError("Escribe un precio válido (0 o más).");
      return;
    }
    setError(null);
    setGuardado(null);
    setGuardando(p.id);
    try {
      await onGuardar(p.id, n);
      setBorrador((prev) => { const c = { ...prev }; delete c[p.id]; return c; });
      setGuardado(p.id);
    } catch (err) {
      console.error("Error guardando precio:", err);
      setError("No se pudo guardar el precio. Revisa tu conexión o tus permisos.");
    } finally {
      setGuardando(null);
    }
  };

  const alternar = async (p: any) => {
    setError(null);
    try { await onToggle(p.id, p.activo === false); }
    catch (err) { console.error("Error cambiando el paquete:", err); setError("No se pudo cambiar el paquete."); }
  };

  const eliminar = async (p: any) => {
    if (!window.confirm(`¿Eliminar "${p.nombre}" para siempre? Si solo quieres que no aparezca en la cabina, mejor ponlo en Inactivo.`)) return;
    setError(null);
    try { await onEliminar(p.id); }
    catch (err) {
      console.error("Error eliminando el paquete:", err);
      setError("No se pudo eliminar (puede tener ventas registradas). Ponlo en Inactivo para quitarlo de la cabina.");
    }
  };

  const repetido = paquetes.some((p: any) => p.activo !== false && p.num_fotos === numFotos && !!p.incluye_mini_strip === miniStrip);

  const crear = async () => {
    const n = Number(precioNuevo);
    if (!nombre.trim()) { setError("Ponle un nombre al paquete."); return; }
    if (precioNuevo === "" || !Number.isFinite(n) || n < 0) { setError("Escribe un precio válido (0 o más)."); return; }
    setError(null);
    setCreando(true);
    try {
      const orden = paquetes.reduce((m: number, p: any) => Math.max(m, Number(p.orden) || 0), 0) + 1;
      await onCrear({ nombre: nombre.trim(), num_fotos: numFotos, incluye_mini_strip: miniStrip, precio: n, orden });
      setNombre(""); setPrecioNuevo(""); setMiniStrip(false);
    } catch (err) {
      console.error("Error creando el paquete:", err);
      setError("No se pudo crear el paquete. Revisa tu conexión o tus permisos (corre la migración 004).");
    } finally {
      setCreando(false);
    }
  };

  return (
    <div className="space-y-10 max-w-3xl">
      <p className="text-sm font-light text-[#0d0d0d]/60">
        Elige qué paquetes ofrece la cabina y cuánto cobra cada uno. Los cambios llegan solos a la cabina (en menos de un minuto); no hace falta reiniciarla.
      </p>

      {/* Nuevo paquete */}
      <div className="border border-[#0d0d0d]/10 p-6 space-y-4">
        <p className="text-[10px] uppercase tracking-[0.2em] text-[#0d0d0d]/40">Nuevo paquete</p>
        <div className="flex flex-wrap items-end gap-4">
          <label className="flex-1 min-w-[180px]">
            <span className="block text-[10px] uppercase tracking-[0.15em] text-[#0d0d0d]/40 mb-1">Nombre</span>
            <input value={nombre} onChange={(e) => setNombre(e.target.value)} placeholder="Ej. 4 fotos + mini strip"
              className="w-full px-3 py-2 bg-transparent border border-[#0d0d0d]/20 text-sm focus:outline-none focus:border-[#0d0d0d]/50" />
          </label>
          <label>
            <span className="block text-[10px] uppercase tracking-[0.15em] text-[#0d0d0d]/40 mb-1">Fotos</span>
            <select value={numFotos} onChange={(e) => setNumFotos(Number(e.target.value))}
              className="px-3 py-2 bg-transparent border border-[#0d0d0d]/20 text-sm focus:outline-none">
              {[2, 3, 4].map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          </label>
          <label className="flex items-center gap-2 pb-2 text-sm">
            <input type="checkbox" checked={miniStrip} onChange={(e) => setMiniStrip(e.target.checked)} />
            Con mini strip
          </label>
          <label>
            <span className="block text-[10px] uppercase tracking-[0.15em] text-[#0d0d0d]/40 mb-1">Precio (MXN)</span>
            <input type="number" inputMode="decimal" min={0} step={1} value={precioNuevo} onChange={(e) => setPrecioNuevo(e.target.value)}
              className="w-28 px-3 py-2 bg-transparent border border-[#0d0d0d]/20 text-sm text-right focus:outline-none focus:border-[#0d0d0d]/50" />
          </label>
          <button onClick={crear} disabled={creando}
            className="px-5 py-2.5 bg-[#0d0d0d] text-[#e9e5dc] text-[10px] uppercase tracking-[0.2em] font-medium hover:bg-[#0d0d0d]/80 transition-colors disabled:opacity-30">
            {creando ? "Creando…" : "Agregar"}
          </button>
        </div>
        {repetido && (
          <p className="text-[11px] font-light text-[#0d0d0d]/50">
            Ya hay un paquete activo de {numFotos} fotos {miniStrip ? "con" : "sin"} mini strip. La cabina muestra un solo botón por combinación, así que usará el primero de la lista.
          </p>
        )}
      </div>

      {paquetes.length === 0 ? (
        <p className="text-sm font-light text-[#0d0d0d]/30">No hay paquetes registrados.</p>
      ) : (
        <div className="border-t border-[#0d0d0d]/10">
          {paquetes.map((p: any) => {
            const activo = p.activo !== false;
            return (
              <div key={p.id} className={`flex items-center gap-4 py-5 border-b border-[#0d0d0d]/10 ${activo ? "" : "opacity-50"}`}>
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium truncate">{p.nombre}</p>
                  <p className="text-[10px] uppercase tracking-[0.15em] text-[#0d0d0d]/40 mt-1">
                    {p.num_fotos} fotos{p.incluye_mini_strip ? " · con mini strip" : ""}{activo ? "" : " · inactivo"}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-sm text-[#0d0d0d]/40">$</span>
                  <input type="number" inputMode="decimal" min={0} step={1} value={valor(p)}
                    onChange={(e) => { setGuardado(null); setBorrador((prev) => ({ ...prev, [p.id]: e.target.value })); }}
                    onKeyDown={(e) => e.key === "Enter" && cambiado(p) && guardar(p)}
                    className="w-24 px-3 py-2 bg-transparent border border-[#0d0d0d]/20 text-sm text-right focus:outline-none focus:border-[#0d0d0d]/50" />
                </div>
                <button onClick={() => guardar(p)} disabled={!cambiado(p) || guardando === p.id}
                  className="w-24 px-3 py-2 bg-[#0d0d0d] text-[#e9e5dc] text-[10px] uppercase tracking-[0.2em] font-medium hover:bg-[#0d0d0d]/80 transition-colors disabled:opacity-30">
                  {guardando === p.id ? "…" : guardado === p.id ? "Guardado" : "Guardar"}
                </button>
                <button onClick={() => alternar(p)}
                  className="w-24 px-3 py-2 border border-[#0d0d0d]/20 text-[10px] uppercase tracking-[0.15em] hover:border-[#0d0d0d]/50 transition-colors">
                  {activo ? "Quitar" : "Poner"}
                </button>
                <button onClick={() => eliminar(p)} title="Eliminar para siempre"
                  className="text-[10px] uppercase tracking-[0.15em] text-[#0d0d0d]/30 hover:text-red-500 transition-colors">
                  Eliminar
                </button>
              </div>
            );
          })}
        </div>
      )}

      {error && <p className="text-[10px] uppercase tracking-[0.15em] text-red-500">{error}</p>}
    </div>
  );
}

/* ─── Admins ─── */
function Admins({ miEmail, miCabinaId }: any) {
  const [lista, setLista] = useState<any[]>([]);
  const [cargando, setCargando] = useState(true);
  const [correo, setCorreo] = useState("");
  const [password, setPassword] = useState("");
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);

  const cargar = useCallback(async () => {
    try { setLista(await api.admins.list()); }
    catch (err) { console.error("Error cargando admins:", err); }
    setCargando(false);
  }, []);
  useEffect(() => { cargar(); }, [cargar]);

  const crear = async () => {
    setError(null);
    setAviso(null);
    const email = correo.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { setError("Escribe un correo válido."); return; }
    if (password.length < 8) { setError("La contraseña debe tener al menos 8 caracteres."); return; }
    setGuardando(true);
    try {
      const r = await api.admins.crear(email, password, miCabinaId);
      setAviso(r.requiereConfirmar
        ? `Cuenta creada. Le llegó un correo a ${email} para confirmarla; debe abrirlo antes de entrar.`
        : `Listo: ${email} ya puede entrar al dashboard.`);
      setCorreo("");
      setPassword("");
      cargar();
    } catch (err: any) {
      console.error("Error creando admin:", err);
      setError(err?.message || "No se pudo crear el administrador.");
    } finally {
      setGuardando(false);
    }
  };

  return (
    <div className="space-y-10 max-w-3xl">
      <div className="space-y-4">
        <p className="text-sm font-light text-[#0d0d0d]/60">
          Crea otra cuenta de administrador. Podrá subir marcos, cambiar precios y crear más administradores. Dale su contraseña por un medio seguro.
        </p>
        <div className="flex flex-wrap gap-2">
          <input type="email" value={correo} onChange={(e) => setCorreo(e.target.value)} placeholder="Correo del nuevo admin"
            className="flex-1 min-w-[220px] px-4 py-2 bg-transparent border border-[#0d0d0d]/20 text-sm font-light focus:outline-none focus:border-[#0d0d0d]/50 placeholder-[#0d0d0d]/30" />
          <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Contraseña (mín. 8)"
            onKeyDown={(e) => e.key === "Enter" && crear()}
            className="w-56 px-4 py-2 bg-transparent border border-[#0d0d0d]/20 text-sm font-light focus:outline-none focus:border-[#0d0d0d]/50 placeholder-[#0d0d0d]/30" />
          <button onClick={crear} disabled={guardando || !correo.trim() || !password}
            className="px-6 py-2 bg-[#0d0d0d] text-[#e9e5dc] text-[10px] uppercase tracking-[0.2em] font-medium hover:bg-[#0d0d0d]/80 transition-colors disabled:opacity-40">
            {guardando ? "Creando…" : "Crear admin"}
          </button>
        </div>
        {error && <p className="text-[10px] uppercase tracking-[0.15em] text-red-500">{error}</p>}
        {aviso && <p className="text-[10px] uppercase tracking-[0.15em] text-[#0d0d0d]/60">{aviso}</p>}
      </div>
      <div>
        <p className="text-[10px] uppercase tracking-[0.2em] text-[#0d0d0d]/40 mb-4">Administradores ({lista.length})</p>
        {cargando ? (
          <p className="text-sm font-light text-[#0d0d0d]/30">Cargando…</p>
        ) : lista.length === 0 ? (
          <p className="text-sm font-light text-[#0d0d0d]/30">Sin administradores registrados.</p>
        ) : (
          <div className="border-t border-[#0d0d0d]/10">
            {lista.map((a: any) => (
              <div key={a.user_id} className="py-3 border-b border-[#0d0d0d]/10 flex items-center justify-between">
                <span className="text-sm font-light">{a.email || "(sin correo guardado)"}</span>
                {a.email && a.email === miEmail && (
                  <span className="text-[9px] uppercase tracking-[0.2em] text-[#0d0d0d]/40">Tú</span>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

/* ─── App: decide entre Login, contraseña nueva y Dashboard ─── */
export default function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [verificando, setVerificando] = useState(true);
  // se calcula en el primer render, antes de que supabase-js limpie el # de la URL
  const [recuperando, setRecuperando] = useState(() => window.location.hash.includes("type=recovery"));
  const [enlaceVencido] = useState(() => window.location.hash.includes("error_code=otp_expired"));

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      setVerificando(false);
    });
    const { data } = supabase.auth.onAuthStateChange((evento, nuevaSesion) => {
      setSession(nuevaSesion);
      if (evento === "PASSWORD_RECOVERY") setRecuperando(true);
    });
    return () => data.subscription.unsubscribe();
  }, []);

  if (verificando) {
    return (
      <div className="flex min-h-screen bg-[#e9e5dc] items-center justify-center">
        <p className="text-[10px] uppercase tracking-[0.2em] text-[#0d0d0d]/40">Cargando...</p>
      </div>
    );
  }

  if (!session) {
    return <Login avisoInicial={enlaceVencido ? "El enlace venció o ya se usó. Pide uno nuevo." : ""} />;
  }

  if (recuperando) return <NuevaPassword onListo={() => setRecuperando(false)} />;

  // key por usuario: al cambiar de sesión el Dashboard se monta limpio y recarga los datos
  return <Dashboard key={session.user.id} onSalir={() => supabase.auth.signOut()} />;
}