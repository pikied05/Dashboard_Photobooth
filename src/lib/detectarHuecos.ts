// Detecta los huecos transparentes de un marco PNG (donde van las fotos).
// Cada hueco devuelve su rectángulo en píxeles del PNG original.
// La app de la cabina usa estos rectángulos para colocar cada foto.

export interface Hueco {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface ResultadoHuecos {
  ancho: number;
  alto: number;
  huecos: Hueco[];
}

const ALFA_TRANSPARENTE = 16;   // alfa menor a esto = transparente
const LADO_MAX_ANALISIS = 2000; // si el PNG es más grande, se analiza reducido (más rápido)
const SOBRANTE_PX = 2;          // la foto se extiende 2 px bajo el marco para que no queden rendijas

/** Parte pura (sin navegador): recibe los píxeles RGBA. */
export function detectarHuecosEnPixeles(rgba: Uint8ClampedArray, w: number, h: number): Hueco[] {
  const total = w * h;
  const visitado = new Uint8Array(total);
  const cola = new Int32Array(total);
  const encontrados: (Hueco & { area: number })[] = [];

  for (let inicio = 0; inicio < total; inicio++) {
    if (visitado[inicio] || rgba[inicio * 4 + 3] >= ALFA_TRANSPARENTE) continue;

    // Recorrido por zonas conectadas de píxeles transparentes (4 vecinos)
    let ini = 0, fin = 0;
    cola[fin++] = inicio;
    visitado[inicio] = 1;
    let minX = w, minY = h, maxX = 0, maxY = 0, area = 0;

    while (ini < fin) {
      const p = cola[ini++];
      const x = p % w, y = (p - x) / w;
      area++;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;

      if (x > 0)     { const q = p - 1; if (!visitado[q] && rgba[q * 4 + 3] < ALFA_TRANSPARENTE) { visitado[q] = 1; cola[fin++] = q; } }
      if (x < w - 1) { const q = p + 1; if (!visitado[q] && rgba[q * 4 + 3] < ALFA_TRANSPARENTE) { visitado[q] = 1; cola[fin++] = q; } }
      if (y > 0)     { const q = p - w; if (!visitado[q] && rgba[q * 4 + 3] < ALFA_TRANSPARENTE) { visitado[q] = 1; cola[fin++] = q; } }
      if (y < h - 1) { const q = p + w; if (!visitado[q] && rgba[q * 4 + 3] < ALFA_TRANSPARENTE) { visitado[q] = 1; cola[fin++] = q; } }
    }

    const bw = maxX - minX + 1, bh = maxY - minY + 1;

    // Descartar ruido (zonas muy chicas, como esquinas redondeadas o puntos sueltos)
    if (area < total * 0.015) continue;
    if (bw < w * 0.08 || bh < h * 0.05) continue;
    // Descartar si es casi toda la imagen (PNG completamente transparente / sin diseño)
    if (bw > w * 0.95 && bh > h * 0.95) continue;

    encontrados.push({ x: minX, y: minY, w: bw, h: bh, area });
  }

  // Orden de lectura: de arriba abajo y, dentro de una misma fila, de izquierda a derecha
  encontrados.sort((a, b) => a.y - b.y || a.x - b.x);
  const filas: (typeof encontrados)[] = [];
  for (const hu of encontrados) {
    const fila = filas[filas.length - 1];
    if (fila && hu.y - fila[0].y < Math.min(hu.h, fila[0].h) * 0.5) fila.push(hu);
    else filas.push([hu]);
  }
  const ordenados = filas.flatMap((f) => f.sort((a, b) => a.x - b.x));

  return ordenados.map(({ x, y, w: bw, h: bh }) => {
    const x0 = Math.max(0, x - SOBRANTE_PX), y0 = Math.max(0, y - SOBRANTE_PX);
    const x1 = Math.min(w, x + bw + SOBRANTE_PX), y1 = Math.min(h, y + bh + SOBRANTE_PX);
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  });
}

/** Parte de navegador: lee el PNG y devuelve tamaño original + huecos en píxeles originales. */
export async function leerHuecosDePNG(file: File): Promise<ResultadoHuecos> {
  const bitmap = await createImageBitmap(file);
  const anchoReal = bitmap.width, altoReal = bitmap.height;

  const escala = Math.min(1, LADO_MAX_ANALISIS / Math.max(anchoReal, altoReal));
  const w = Math.max(1, Math.round(anchoReal * escala));
  const h = Math.max(1, Math.round(altoReal * escala));

  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("No se pudo analizar la imagen.");
  ctx.drawImage(bitmap, 0, 0, w, h);
  bitmap.close();

  const { data } = ctx.getImageData(0, 0, w, h);
  const huecos = detectarHuecosEnPixeles(data, w, h).map((hu) => {
    const f = 1 / escala;
    const x0 = Math.max(0, Math.floor(hu.x * f)), y0 = Math.max(0, Math.floor(hu.y * f));
    const x1 = Math.min(anchoReal, Math.ceil((hu.x + hu.w) * f)), y1 = Math.min(altoReal, Math.ceil((hu.y + hu.h) * f));
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  });

  return { ancho: anchoReal, alto: altoReal, huecos };
}
