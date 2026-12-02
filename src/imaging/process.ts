import type { ReliefSettings, SideProcess, EdgeType } from '../db';
import { perforationOutline } from './perforation';

export async function blobToBitmap(blob: Blob): Promise<ImageBitmap> {
  return createImageBitmap(blob, { imageOrientation: 'from-image' } as ImageBitmapOptions);
}

function canvas(w: number, h: number) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

/**
 * Automatyczne wykrycie okręgu monety na zdjęciu.
 * Tło = średnia z narożników; szerokość i górna krawędź są odporne na cień pod monetą.
 */
export function detectCircle(bmp: ImageBitmap): SideProcess {
  const W = 256;
  const H = Math.round((bmp.height / bmp.width) * W);
  const c = canvas(W, H);
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(bmp, 0, 0, W, H);
  const d = ctx.getImageData(0, 0, W, H).data;
  const px = (x: number, y: number) => {
    const i = (y * W + x) * 4;
    return [d[i], d[i + 1], d[i + 2]];
  };
  const bg = [0, 0, 0];
  const corners = [
    [2, 2],
    [W - 3, 2],
    [2, H - 3],
    [W - 3, H - 3],
  ];
  for (const [x, y] of corners) {
    const p = px(x, y);
    bg[0] += p[0] / 4;
    bg[1] += p[1] / 4;
    bg[2] += p[2] / 4;
  }
  const colCount = new Uint16Array(W);
  const rowCount = new Uint16Array(H);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const p = px(x, y);
      const dist = Math.hypot(p[0] - bg[0], p[1] - bg[1], p[2] - bg[2]);
      const sat = Math.max(p[0], p[1], p[2]) - Math.min(p[0], p[1], p[2]);
      if (dist > 45 || sat > 40) {
        colCount[x]++;
        rowCount[y]++;
      }
    }
  const thr = 3;
  let minX = 0,
    maxX = W - 1,
    minY = 0;
  while (minX < W && colCount[minX] < thr) minX++;
  while (maxX > 0 && colCount[maxX] < thr) maxX--;
  while (minY < H && rowCount[minY] < thr) minY++;
  if (maxX <= minX) return { cx: 0.5, cy: 0.5, r: 0.45, rotation: 0 };
  const rPx = (maxX - minX + 1) / 2;
  return {
    cx: (minX + rPx) / W,
    cy: (minY + rPx) / H,
    r: (rPx / W) * 0.995,
    rotation: 0,
  };
}

// ---------- operacje na buforach ----------

function boxBlur1(src: Float32Array, dst: Float32Array, w: number, h: number, r: number, horizontal: boolean) {
  const len = horizontal ? w : h;
  const lines = horizontal ? h : w;
  const stride = horizontal ? 1 : w;
  const inv = 1 / (2 * r + 1);
  for (let l = 0; l < lines; l++) {
    const base = horizontal ? l * w : l;
    let acc = 0;
    for (let k = -r; k <= r; k++) acc += src[base + Math.min(len - 1, Math.max(0, k)) * stride];
    for (let i = 0; i < len; i++) {
      dst[base + i * stride] = acc * inv;
      const add = Math.min(len - 1, i + r + 1);
      const rem = Math.max(0, i - r);
      acc += src[base + add * stride] - src[base + rem * stride];
    }
  }
}

/** Przybliżenie rozmycia gaussowskiego: 3 przebiegi box-blur. */
export function blur(src: Float32Array, w: number, h: number, radius: number, passes = 3): Float32Array {
  const r = Math.max(1, Math.round(radius));
  let a = Float32Array.from(src);
  let b = new Float32Array(src.length);
  for (let p = 0; p < passes; p++) {
    boxBlur1(a, b, w, h, r, true);
    boxBlur1(b, a, w, h, r, false);
  }
  return a;
}

/** Mapa wysokości -> normal mapa (konwencja OpenGL, jak w three.js). */
export function heightToNormal(hgt: Float32Array, w: number, h: number, strength: number, mask?: Uint8Array): ImageData {
  const out = new ImageData(w, h);
  const o = out.data;
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - 1),
      y1 = Math.min(h - 1, y + 1);
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      let nx = 0,
        ny = 0,
        nz = 1;
      if (!mask || mask[i]) {
        const x0 = Math.max(0, x - 1),
          x1 = Math.min(w - 1, x + 1);
        // Sobel
        const tl = hgt[y0 * w + x0], t = hgt[y0 * w + x], tr = hgt[y0 * w + x1];
        const l = hgt[y * w + x0], r = hgt[y * w + x1];
        const bl = hgt[y1 * w + x0], b = hgt[y1 * w + x], br = hgt[y1 * w + x1];
        const dx = tr + 2 * r + br - (tl + 2 * l + bl);
        const dy = bl + 2 * b + br - (tl + 2 * t + tr); // w dół obrazu
        nx = -dx * strength;
        ny = dy * strength; // oś Y tekstury w górę
        const len = Math.hypot(nx, ny, 1);
        nx /= len;
        ny /= len;
        nz = 1 / len;
      }
      o[i * 4] = (nx * 0.5 + 0.5) * 255;
      o[i * 4 + 1] = (ny * 0.5 + 0.5) * 255;
      o[i * 4 + 2] = (nz * 0.5 + 0.5) * 255;
      o[i * 4 + 3] = 255;
    }
  }
  return out;
}

export interface FaceMaps {
  albedo: HTMLCanvasElement;
  normal: HTMLCanvasElement;
  roughness: HTMLCanvasElement;
  rimColor: [number, number, number];
}

/** Wycięcie i obrót samego krążka monety do kwadratu S×S. */
export function cropFace(bmp: ImageBitmap, proc: SideProcess, S: number): HTMLCanvasElement {
  const c = canvas(S, S);
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  const rPx = proc.r * bmp.width;
  ctx.translate(S / 2, S / 2);
  ctx.rotate((proc.rotation * Math.PI) / 180);
  ctx.scale(S / (2 * rPx), S / (2 * rPx));
  ctx.drawImage(bmp, -proc.cx * bmp.width, -proc.cy * bmp.height);
  return c;
}

/**
 * Z jednego zdjęcia: kolor (z częściowo usuniętym oświetleniem), normal mapa i mapa szorstkości.
 * Kluczowy trik: wysokość = luminancja MINUS jej rozmyta wersja (filtr górnoprzepustowy),
 * dzięki czemu duże plamy światła/odbić na lustrzanym polu nie udają wgłębień.
 */
export function buildFaceMaps(bmp: ImageBitmap, proc: SideProcess, relief: ReliefSettings, S = 1024): FaceMaps {
  const src = cropFace(bmp, proc, S);
  const sctx = src.getContext('2d', { willReadFrequently: true })!;
  const img = sctx.getImageData(0, 0, S, S);
  const d = img.data;
  const N = S * S;
  const mask = new Uint8Array(N);
  const L = new Float32Array(N);
  const half = S / 2;
  const r2 = half * half;
  let sumL = 0,
    cnt = 0;
  const rim = [0, 0, 0];
  let rimCnt = 0;
  for (let y = 0; y < S; y++)
    for (let x = 0; x < S; x++) {
      const i = y * S + x;
      const dx = x + 0.5 - half,
        dy = y + 0.5 - half;
      const dd = dx * dx + dy * dy;
      if (dd <= r2) {
        mask[i] = 1;
        const l = (0.2126 * d[i * 4] + 0.7152 * d[i * 4 + 1] + 0.0722 * d[i * 4 + 2]) / 255;
        L[i] = l;
        sumL += l;
        cnt++;
        if (dd > r2 * 0.88 && dd < r2 * 0.96) {
          rim[0] += d[i * 4];
          rim[1] += d[i * 4 + 1];
          rim[2] += d[i * 4 + 2];
          rimCnt++;
        }
      }
    }
  const meanL = sumL / Math.max(1, cnt);
  for (let i = 0; i < N; i++) if (!mask[i]) L[i] = meanL;

  const k = S / 1024;
  const low = blur(L, S, S, relief.detailRadius * k);
  const H = new Float32Array(N);
  for (let i = 0; i < N; i++) H[i] = mask[i] ? L[i] - low[i] : 0;
  const Hs = blur(H, S, S, 1.5 * k, 1);
  // "coring": drobne wahania (szum JPEG, falowanie odbić na lustrzanym polu) -> płasko
  const core = 0.012;
  for (let i = 0; i < N; i++) {
    const a = Math.abs(Hs[i]);
    Hs[i] = a <= core ? 0 : Math.sign(Hs[i]) * (a - core);
  }

  // normal
  const normal = canvas(S, S);
  normal.getContext('2d')!.putImageData(heightToNormal(Hs, S, S, relief.strength * k, mask), 0, 0);

  // szorstkość: relief (dużo detalu) matowy, gładkie pole lustrzane
  const absH = new Float32Array(N);
  for (let i = 0; i < N; i++) absH[i] = Math.abs(Hs[i]);
  const detail = blur(absH, S, S, 4 * k, 2);
  const sorted = Array.from(detail.filter((_, i) => mask[i] && i % 7 === 0)).sort((a, b) => a - b);
  const p95 = sorted[Math.floor(sorted.length * 0.95)] || 1;
  const rough = canvas(S, S);
  const rctx = rough.getContext('2d')!;
  const rimg = rctx.createImageData(S, S);
  for (let i = 0; i < N; i++) {
    const t = mask[i] ? Math.min(1, detail[i] / p95) : 0;
    const v = Math.min(1, relief.roughness + relief.reliefMatte * t) * 255;
    rimg.data[i * 4] = v;
    rimg.data[i * 4 + 1] = v;
    rimg.data[i * 4 + 2] = v;
    rimg.data[i * 4 + 3] = 255;
  }
  rctx.putImageData(rimg, 0, 0);

  // kolor: dzielimy przez rozmyte oświetlenie (częściowo, wg "flatten")
  const rimColor: [number, number, number] = rimCnt
    ? [rim[0] / rimCnt, rim[1] / rimCnt, rim[2] / rimCnt]
    : [200, 170, 110];
  const broad = blur(L, S, S, 60 * k);
  for (let i = 0; i < N; i++) {
    if (mask[i]) {
      const f = Math.pow(Math.max(0.05, broad[i]) / meanL, relief.flatten);
      let r = d[i * 4] / f,
        g = d[i * 4 + 1] / f,
        b = d[i * 4 + 2] / f;
      // lekkie podbicie nasycenia – metal w PBR "zjada" część koloru
      const y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      const sat = 1.25;
      r = y + (r - y) * sat;
      g = y + (g - y) * sat;
      b = y + (b - y) * sat;
      d[i * 4] = Math.max(0, Math.min(255, r));
      d[i * 4 + 1] = Math.max(0, Math.min(255, g));
      d[i * 4 + 2] = Math.max(0, Math.min(255, b));
    } else {
      d[i * 4] = rimColor[0];
      d[i * 4 + 1] = rimColor[1];
      d[i * 4 + 2] = rimColor[2];
    }
    d[i * 4 + 3] = 255;
  }
  sctx.putImageData(img, 0, 0);
  return { albedo: src, normal, roughness: rough, rimColor };
}

/** Proceduralna tekstura rantu: gładki, ząbkowany lub z napisem. */
export function buildEdgeMaps(type: EdgeType, text: string, color: [number, number, number], reeds = 150) {
  const W = 4096,
    H = 64;
  const hgt = new Float32Array(W * H);
  if (type === 'reeded') {
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) hgt[y * W + x] = 0.5 + 0.5 * Math.sin((x / W) * reeds * Math.PI * 2);
  } else if (type === 'lettered' && text) {
    const t = canvas(W, H);
    const tc = t.getContext('2d', { willReadFrequently: true })!;
    tc.fillStyle = '#000';
    tc.fillRect(0, 0, W, H);
    tc.fillStyle = '#fff';
    tc.font = `bold ${H * 0.55}px serif`;
    tc.textBaseline = 'middle';
    const unit = ` ${text.toUpperCase()} ✦`;
    const uw = tc.measureText(unit).width;
    for (let x = 0; x < W; x += uw) tc.fillText(unit, x, H / 2);
    const td = tc.getImageData(0, 0, W, H).data;
    for (let i = 0; i < W * H; i++) hgt[i] = -td[i * 4] / 255;
  }
  const hb = blur(hgt, W, H, 1, 1);
  const normal = canvas(W, H);
  normal.getContext('2d')!.putImageData(heightToNormal(hb, W, H, type === 'reeded' ? 6 : 3), 0, 0);
  const albedo = canvas(4, 4);
  const ac = albedo.getContext('2d')!;
  ac.fillStyle = `rgb(${color.map((v) => Math.round(Math.min(255, v * 1.05))).join(',')})`;
  ac.fillRect(0, 0, 4, 4);
  return { normal, albedo };
}

/** Miniatura do galerii (wycięty krążek). */
export async function makeThumb(bmp: ImageBitmap, proc: SideProcess): Promise<Blob> {
  const S = 256;
  const face = cropFace(bmp, proc, S);
  const c = canvas(S, S);
  const ctx = c.getContext('2d')!;
  ctx.beginPath();
  ctx.arc(S / 2, S / 2, S / 2 - 1, 0, Math.PI * 2);
  ctx.clip();
  ctx.drawImage(face, 0, 0);
  return new Promise((res) => c.toBlob((b) => res(b!), 'image/webp', 0.85));
}

// ---------- znaczki ----------

/**
 * Przybliżone wykrycie prostokąta znaczka: obszar różny od koloru narożników,
 * zwężony o głębokość ząbków (żeby trafić w linię środków otworów).
 */
export function detectRect(bmp: ImageBitmap, insetFrac = 0.026): SideProcess {
  const W = 600;
  const H = Math.round((bmp.height / bmp.width) * W);
  const c = canvas(W, H);
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(bmp, 0, 0, W, H);
  const d = ctx.getImageData(0, 0, W, H).data;
  const bg = [d[0], d[1], d[2]];
  const col = new Uint16Array(W),
    row = new Uint16Array(H);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      if (Math.hypot(d[i] - bg[0], d[i + 1] - bg[1], d[i + 2] - bg[2]) > 20) {
        col[x]++;
        row[y]++;
      }
    }
  const tx = H * 0.25,
    ty = W * 0.25;
  let x0 = 0,
    x1 = W - 1,
    y0 = 0,
    y1 = H - 1;
  while (x0 < W - 1 && col[x0] < tx) x0++;
  while (x1 > 0 && col[x1] < tx) x1--;
  while (y0 < H - 1 && row[y0] < ty) y0++;
  while (y1 > 0 && row[y1] < ty) y1--;
  if (x1 - x0 < W * 0.2 || y1 - y0 < H * 0.2) return { cx: 0.5, cy: 0.5, r: 0.45, rotation: 0, x0: 0.05, y0: 0.05, x1: 0.95, y1: 0.95 };

  // wcięcie o głębokość ząbka (+ cień), tak samo w poziomie i pionie
  const inset = (x1 - x0) * insetFrac;
  return {
    cx: 0.5,
    cy: 0.5,
    r: 0.45,
    rotation: 0,
    x0: (x0 + inset) / W,
    x1: (x1 + 1 - inset) / W,
    y0: (y0 + inset) / H,
    y1: (y1 + 1 - inset) / H,
  };
}

export interface Segmentation {
  /** obraz w skali analizy */
  cut: HTMLCanvasElement;
  /** maska znaczka (biały = papier) */
  mask: HTMLCanvasElement;
  /** prostokąt znaczka w px (w skali analizy) */
  bx: number;
  by: number;
  bw: number;
  bh: number;
  /** skala analizy względem oryginału */
  scale: number;
  ok: boolean;
}

/**
 * Wycięcie znaczka z tła razem z oryginalnymi ząbkami.
 * Wypełnianie od krawędzi zdjęcia: przechodzi między sąsiednimi pikselami o małej różnicy koloru
 * (jednolite tło, łagodny cień), zatrzymuje się na ostrej krawędzi papieru.
 */
export function segmentStamp(bmp: ImageBitmap, tolerance = 8, maxSide = 1600, protect?: SideProcess): Segmentation {
  const scale = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
  const w = Math.round(bmp.width * scale),
    h = Math.round(bmp.height * scale);
  const c = canvas(w, h);
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(bmp, 0, 0, w, h);
  const img = ctx.getImageData(0, 0, w, h);
  const d = img.data;
  const N = w * h;
  // lekkie wygładzenie kanałów (szum JPEG/WebP), tylko do decyzji
  const ch = [0, 1, 2].map((k) => {
    const a = new Float32Array(N);
    for (let i = 0; i < N; i++) a[i] = d[i * 4 + k];
    return blur(a, w, h, 1, 1);
  });
  // siła krawędzi: Sobel (max po kanałach), w jednostkach ~ różnicy na piksel
  const G = new Float32Array(N);
  for (let y = 1; y < h - 1; y++)
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      let gmax = 0;
      for (const a of ch) {
        const gx = a[i - w + 1] + 2 * a[i + 1] + a[i + w + 1] - a[i - w - 1] - 2 * a[i - 1] - a[i + w - 1];
        const gy = a[i + w - 1] + 2 * a[i + w] + a[i + w + 1] - a[i - w - 1] - 2 * a[i - w] - a[i - w + 1];
        const g = Math.hypot(gx, gy) / 8;
        if (g > gmax) gmax = g;
      }
      G[i] = gmax;
    }
  // wnętrze ramki (linia otworów) zawsze jest znaczkiem – zapora przed "przeciekiem"
  const keep = new Uint8Array(N);
  if (protect && protect.x1 != null) {
    const kx0 = Math.round(protect.x0! * w + w * 0.01),
      kx1 = Math.round(protect.x1 * w - w * 0.01);
    const ky0 = Math.round(protect.y0! * h + w * 0.01),
      ky1 = Math.round(protect.y1! * h - w * 0.01);
    for (let y = Math.max(0, ky0); y < Math.min(h, ky1); y++) for (let x = Math.max(0, kx0); x < Math.min(w, kx1); x++) keep[y * w + x] = 1;
  }

  const bg = new Uint8Array(N);
  const q = new Int32Array(N);
  let qh = 0,
    qt = 0;
  const seed = (i: number) => {
    if (!bg[i]) {
      bg[i] = 1;
      q[qt++] = i;
    }
  };
  for (let x = 0; x < w; x++) {
    seed(x);
    seed((h - 1) * w + x);
  }
  for (let y = 0; y < h; y++) {
    seed(y * w);
    seed(y * w + w - 1);
  }
  while (qh < qt) {
    const i = q[qh++];
    const x = i % w;
    const nb = [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w];
    for (const j of nb) if (j >= 0 && j < N && !bg[j] && !keep[j] && G[j] <= tolerance) {
      bg[j] = 1;
      q[qt++] = j;
    }
  }
  // pas krawędzi (piksele o dużym gradiencie przy tle) to w połowie cień – zdejmujemy 1 px
  const er: number[] = [];
  for (let i = w; i < N - w; i++)
    if (!bg[i] && !keep[i] && (bg[i - 1] || bg[i + 1] || bg[i - w] || bg[i + w])) er.push(i);
  for (const i of er) bg[i] = 1;
  // największa spójna część "nie-tła" = znaczek (usuwa pyłki i plamki)
  const label = new Int32Array(N);
  let best = 0,
    bestSize = 0,
    cur = 0;
  for (let s = 0; s < N; s++) {
    if (bg[s] || label[s]) continue;
    cur++;
    let size = 0;
    qh = qt = 0;
    q[qt++] = s;
    label[s] = cur;
    while (qh < qt) {
      const i = q[qh++];
      size++;
      const x = i % w;
      const nb = [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w];
      for (const j of nb) if (j >= 0 && j < N && !bg[j] && !label[j]) {
        label[j] = cur;
        q[qt++] = j;
      }
    }
    if (size > bestSize) {
      bestSize = size;
      best = cur;
    }
  }
  const m = new Float32Array(N);
  let x0 = w,
    y0 = h,
    x1 = 0,
    y1 = 0;
  for (let i = 0; i < N; i++)
    if (best && label[i] === best) {
      m[i] = 1;
      const x = i % w,
        y = (i / w) | 0;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  const ok = bestSize > N * 0.05 && bestSize < N * 0.98;
  // maska w skali szarości (miękka krawędź = antyaliasing)
  const soft = blur(m, w, h, 1, 1);
  const mc = canvas(w, h);
  const mctx = mc.getContext('2d')!;
  const mimg = mctx.createImageData(w, h);
  for (let i = 0; i < N; i++) {
    const v = ok ? Math.round(Math.max(0, Math.min(1, soft[i] * 1.6 - 0.3)) * 255) : 255;
    mimg.data[i * 4] = mimg.data[i * 4 + 1] = mimg.data[i * 4 + 2] = v;
    mimg.data[i * 4 + 3] = 255;
  }
  mctx.putImageData(mimg, 0, 0);
  if (!ok) return { cut: c, mask: mc, bx: 0, by: 0, bw: w, bh: h, scale, ok };
  const pad = 2;
  x0 = Math.max(0, x0 - pad);
  y0 = Math.max(0, y0 - pad);
  x1 = Math.min(w - 1, x1 + pad);
  y1 = Math.min(h - 1, y1 + pad);
  return { cut: c, mask: mc, bx: x0, by: y0, bw: x1 - x0 + 1, bh: y1 - y0 + 1, scale, ok };
}

/** Wycinek prostokąta znaczka: kolor (bez alfy) i maska. */
export function segmentedCrop(seg: Segmentation): { color: HTMLCanvasElement; mask: HTMLCanvasElement } {
  const sub = (src: HTMLCanvasElement) => {
    const c = canvas(seg.bw, seg.bh);
    c.getContext('2d')!.drawImage(src, seg.bx, seg.by, seg.bw, seg.bh, 0, 0, seg.bw, seg.bh);
    return c;
  };
  return { color: sub(seg.cut), mask: sub(seg.mask) };
}

/** Miniatura znaczka wyciętego ze skanu. */
export async function makeScanThumb(bmp: ImageBitmap, tolerance: number, protect?: SideProcess): Promise<Blob> {
  const seg = segmentStamp(bmp, tolerance, 512, protect);
  const { color, mask } = segmentedCrop(seg);
  // złożenie: kolor * maska -> PNG z przezroczystością
  const md = mask.getContext('2d')!.getImageData(0, 0, mask.width, mask.height).data;
  const cctx = color.getContext('2d', { willReadFrequently: true })!;
  const ci = cctx.getImageData(0, 0, color.width, color.height);
  for (let i = 0; i < md.length; i += 4) ci.data[i + 3] = md[i];
  cctx.putImageData(ci, 0, 0);
  const S = 256;
  const k = (S * 0.92) / Math.max(color.width, color.height);
  const c = canvas(S, S);
  c.getContext('2d')!.drawImage(color, (S - color.width * k) / 2, (S - color.height * k) / 2, color.width * k, color.height * k);
  return new Promise((res) => c.toBlob((b) => res(b!), 'image/webp', 0.85));
}

export function cropRect(bmp: ImageBitmap, p: SideProcess, maxSide = 2048): HTMLCanvasElement {
  const sx = (p.x0 ?? 0) * bmp.width,
    sy = (p.y0 ?? 0) * bmp.height;
  const sw = ((p.x1 ?? 1) - (p.x0 ?? 0)) * bmp.width,
    sh = ((p.y1 ?? 1) - (p.y0 ?? 0)) * bmp.height;
  const s = Math.min(maxSide / Math.max(sw, sh), 2);
  const c = canvas(Math.max(4, Math.round(sw * s)), Math.max(4, Math.round(sh * s)));
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bmp, sx, sy, sw, sh, 0, 0, c.width, c.height);
  return c;
}

/** Papier: kolor ze zdjęcia, delikatny relief druku + włókna papieru. */
export function buildStampMaps(bmp: ImageBitmap, p: SideProcess, strength = 1) {
  return stampMapsFromCanvas(cropRect(bmp, p, 2048), strength);
}

export function stampMapsFromCanvas(albedo: HTMLCanvasElement, strength = 1) {
  const w = albedo.width,
    h = albedo.height;
  const d = albedo.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, w, h).data;
  const L = new Float32Array(w * h);
  let seed = 1234567;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < w * h; i++) {
    L[i] = (0.2126 * d[i * 4] + 0.7152 * d[i * 4 + 1] + 0.0722 * d[i * 4 + 2]) / 255;
  }
  const low = blur(L, w, h, 6);
  const noise = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) noise[i] = rnd();
  const fibers = blur(noise, w, h, 1, 2);
  const hgt = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) hgt[i] = -(L[i] - low[i]) * 0.6 + (fibers[i] - 0.5) * 0.5;
  const normal = canvas(w, h);
  normal.getContext('2d')!.putImageData(heightToNormal(hgt, w, h, strength * (w / 1024)), 0, 0);
  return { albedo, normal };
}

/** Normal mapa samego papieru (tył znaczka z klejem). */
export function paperNormal(S = 512) {
  const n = new Float32Array(S * S);
  let seed = 42;
  for (let i = 0; i < n.length; i++) n[i] = (seed = (seed * 16807) % 2147483647) / 2147483647;
  const b = blur(n, S, S, 1, 2);
  const c = canvas(S, S);
  c.getContext('2d')!.putImageData(heightToNormal(b, S, S, 1.5), 0, 0);
  return c;
}

/** Miniatura znaczka z ząbkami. */
export async function makeStampThumb(bmp: ImageBitmap, p: SideProcess, perfH: number, perfV: number, Wmm: number): Promise<Blob> {
  const img = cropRect(bmp, p, 512);
  const Hmm = (Wmm * img.height) / img.width;
  const outline = perforationOutline(Wmm, Hmm, perfH, perfV, 6);
  const S = 256;
  const k = (S * 0.9) / Math.max(Wmm, Hmm) / 1.06;
  const c = canvas(S, S);
  const ctx = c.getContext('2d')!;
  const ox = (S - Wmm * k) / 2,
    oy = (S - Hmm * k) / 2;
  const tx = (x: number) => ox + x * k,
    ty = (y: number) => S - (oy + y * k);
  ctx.beginPath();
  outline.forEach(([x, y], i) => (i ? ctx.lineTo(tx(x), ty(y)) : ctx.moveTo(tx(x), ty(y))));
  ctx.closePath();
  ctx.fillStyle = '#f3f0e8';
  ctx.fill();
  ctx.save();
  ctx.clip();
  ctx.drawImage(img, ox, oy, Wmm * k, Hmm * k);
  ctx.restore();
  return new Promise((res) => c.toBlob((b) => res(b!), 'image/webp', 0.85));
}

/** Miniatura koperty (prostokątny kadr). */
export async function makeRectThumb(bmp: ImageBitmap, p: SideProcess): Promise<Blob> {
  const img = cropRect(bmp, p, 512);
  const S = 256;
  const k = (S * 0.94) / Math.max(img.width, img.height);
  const c = canvas(S, S);
  const ctx = c.getContext('2d')!;
  ctx.shadowColor = 'rgba(0,0,0,.45)';
  ctx.shadowBlur = 6;
  ctx.drawImage(img, (S - img.width * k) / 2, (S - img.height * k) / 2, img.width * k, img.height * k);
  return new Promise((res) => c.toBlob((b) => res(b!), 'image/webp', 0.85));
}

/** Tył koperty: papier + klapki (proceduralnie), kolor i normal mapa. */
export function envelopeBack(Wmm: number, Hmm: number) {
  const k = 1024 / Wmm;
  const w = 1024,
    h = Math.round(Hmm * k);
  const col = canvas(w, h);
  const ctx = col.getContext('2d')!;
  ctx.fillStyle = '#f5f3ee';
  ctx.fillRect(0, 0, w, h);
  // wysokość (do normal mapy): każda zachodząca warstwa papieru jest nieco wyżej
  const hc = canvas(w, h);
  const hx = hc.getContext('2d', { willReadFrequently: true })!;
  hx.fillStyle = '#000';
  hx.fillRect(0, 0, w, h);
  const layer = (pts: [number, number][], shade: string, level: string) => {
    for (const [c2, fill] of [
      [ctx, shade],
      [hx, level],
    ] as const) {
      c2.beginPath();
      pts.forEach(([x, y], i) => (i ? c2.lineTo(x, y) : c2.moveTo(x, y)));
      c2.closePath();
      c2.fillStyle = fill;
      c2.fill();
    }
    ctx.strokeStyle = 'rgba(0,0,0,.10)';
    ctx.lineWidth = 2;
    ctx.stroke();
  };
  // boczne klapki, dolna, górna (zamykająca)
  layer([[0, 0], [w * 0.42, h * 0.52], [0, h]], '#efede7', '#404040');
  layer([[w, 0], [w * 0.58, h * 0.52], [w, h]], '#efede7', '#404040');
  layer([[0, h], [w * 0.5, h * 0.38], [w, h]], '#f2f0ea', '#808080');
  layer([[0, 0], [w, 0], [w * 0.5, h * 0.58]], '#f7f5f0', '#c0c0c0');
  const hd = hx.getImageData(0, 0, w, h).data;
  const H = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) H[i] = hd[i * 4] / 255;
  const hb = blur(H, w, h, 2, 2);
  const normal = canvas(w, h);
  normal.getContext('2d')!.putImageData(heightToNormal(hb, w, h, 6), 0, 0);
  return { albedo: col, normal };
}

/** Zmniejszenie zdjęcia przed zapisem do bazy (oszczędność miejsca). */
export async function shrinkImage(file: Blob, max = 2048): Promise<Blob> {
  const bmp = await blobToBitmap(file);
  const s = Math.min(1, max / Math.max(bmp.width, bmp.height));
  if (s === 1 && file.size < 1.5e6) return file;
  const c = canvas(Math.round(bmp.width * s), Math.round(bmp.height * s));
  c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height);
  return new Promise((res) => c.toBlob((b) => res(b!), 'image/webp', 0.9));
}
