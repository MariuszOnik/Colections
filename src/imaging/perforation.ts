/**
 * Kontur znaczka z ząbkami. Wymiary W×H (mm) to prostokąt po linii środków otworów.
 * Ząbkowanie (gauge) = liczba ząbków na 2 cm, osobno dla boków poziomych i pionowych.
 * Zwraca polilinię CCW w układzie y-w-górę (mm), początek w lewym dolnym rogu prostokąta.
 */
export function perforationOutline(W: number, H: number, gaugeH: number, gaugeV: number, arcSteps = 10): [number, number][] {
  const pts: [number, number][] = [];
  const edges = [
    { P: [0, 0], u: [1, 0], n: [0, 1], L: W, g: gaugeH }, // dół
    { P: [W, 0], u: [0, 1], n: [-1, 0], L: H, g: gaugeV }, // prawo
    { P: [W, H], u: [-1, 0], n: [0, -1], L: W, g: gaugeH }, // góra
    { P: [0, H], u: [0, -1], n: [1, 0], L: H, g: gaugeV }, // lewo
  ];
  // wspólny wysięg ząbków (żeby narożniki były prostokątne)
  const pitchOf = (L: number, g: number) => (g > 0 ? L / Math.max(1, Math.round(L / (20 / g))) : 0);
  const pitches = edges.map((e) => pitchOf(e.L, e.g)).filter((p) => p > 0);
  const o = pitches.length ? Math.min(...pitches) * 0.32 * 0.8 : 0.4;

  for (const e of edges) {
    const [px, py] = e.P;
    const [ux, uy] = e.u;
    const [nx, ny] = e.n;
    pts.push([px - ux * o - nx * o, py - uy * o - ny * o]); // narożnik zewnętrzny
    if (e.g <= 0) continue; // nieząbkowany bok
    const pitch = pitchOf(e.L, e.g);
    const count = Math.round(e.L / pitch);
    const R = pitch * 0.32;
    const dx = Math.sqrt(Math.max(0, R * R - o * o));
    const phi0 = Math.atan2(-o, -dx) + Math.PI * 2;
    const phi1 = Math.atan2(-o, dx);
    for (let i = 0; i < count; i++) {
      const s = (i + 0.5) * pitch;
      const cx = px + ux * s,
        cy = py + uy * s;
      for (let k = 0; k <= arcSteps; k++) {
        const phi = phi0 + ((phi1 - phi0) * k) / arcSteps;
        const a = Math.cos(phi) * R,
          b = Math.sin(phi) * R;
        pts.push([cx + ux * a + nx * b, cy + uy * a + ny * b]);
      }
    }
  }
  return pts;
}

export const GAUGES = [0, 10, 10.5, 11, 11.25, 11.5, 11.75, 12, 12.5, 13, 13.25, 13.5, 14, 14.5, 15];

export function gaugeLabel(g?: number) {
  if (!g) return 'nieząbkowany';
  const whole = Math.floor(g);
  const frac = g - whole;
  const f = frac === 0.5 ? '½' : frac === 0.25 ? '¼' : frac === 0.75 ? '¾' : frac ? `,${String(frac).slice(2)}` : '';
  return `${whole}${f}`;
}

export interface StampTemplate {
  label: string;
  w: number;
  h: number;
}

/** Formaty kopert (mm). */
export const COVER_TEMPLATES: StampTemplate[] = [
  { label: 'FDC Poczty Polskiej 162 × 113', w: 162, h: 113 },
  { label: 'C6 162 × 114', w: 162, h: 114 },
  { label: 'DL 220 × 110', w: 220, h: 110 },
  { label: 'B6 176 × 125', w: 176, h: 125 },
  { label: 'C6/5 229 × 114', w: 229, h: 114 },
  { label: 'C5 229 × 162', w: 229, h: 162 },
  { label: 'US #6¾ 165 × 92', w: 165, h: 92 },
];

/** Szablony formatów (mm, po linii otworów). "Z proporcji zdjęcia" liczy wysokość z kadru. */
export const STAMP_TEMPLATES: StampTemplate[] = [
  { label: 'Mały pionowy 21 × 25', w: 21, h: 25 },
  { label: 'Pionowy 26 × 31', w: 26, h: 31 },
  { label: 'Pionowy 31,25 × 39,5', w: 31.25, h: 39.5 },
  { label: 'Pionowy 33 × 40,5', w: 33, h: 40.5 },
  { label: 'Poziomy 39,5 × 31,25', w: 39.5, h: 31.25 },
  { label: 'Poziomy 43 × 31,25', w: 43, h: 31.25 },
  { label: 'Kwadrat 35 × 35', w: 35, h: 35 },
  { label: 'Duży pionowy 35,5 × 51', w: 35.5, h: 51 },
  { label: 'Duży poziomy 51 × 35,5', w: 51, h: 35.5 },
];
