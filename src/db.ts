import Dexie, { type Table } from 'dexie';

export type ItemType = 'coin' | 'stamp' | 'cover';

export const TYPE_LABEL: Record<ItemType, string> = { coin: 'Moneta', stamp: 'Znaczek', cover: 'Koperta FDC' };
export type EdgeType = 'smooth' | 'reeded' | 'lettered';

/** Parametry obróbki jednego zdjęcia (strony). Współrzędne znormalizowane 0..1. */
export interface SideProcess {
  // moneta: okrąg
  cx: number;
  cy: number;
  r: number; // promień względem szerokości obrazu
  rotation: number; // stopnie
  // znaczek: prostokąt po linii środków otworów perforacji (0..1)
  x0?: number;
  y0?: number;
  x1?: number;
  y1?: number;
}

export interface ReliefSettings {
  strength: number; // siła normal mapy
  detailRadius: number; // promień filtru górnoprzepustowego (px przy 1024)
  flatten: number; // 0..1 – usuwanie "wypalonego" światła z koloru
  roughness: number; // bazowa szorstkość pola
  reliefMatte: number; // o ile relief jest bardziej matowy niż pole (stempel lustrzany)
}

export interface Item {
  id?: number;
  type: ItemType;
  title: string;
  series?: string;
  country?: string;
  year?: string;
  denomination?: string;
  // monety
  metal?: string;
  fineness?: string;
  finish?: string; // stempel: lustrzany, zwykły…
  weight?: number; // g
  diameter?: number; // mm
  thickness?: number; // mm
  edge?: EdgeType;
  edgeText?: string;
  reeds?: number; // liczba ząbków na obwodzie (brzeg ząbkowany)
  mint?: string;
  designer?: string;
  // znaczki (na następny etap)
  perfH?: number; // ząbkowanie poziome (ząbki / 2 cm), 0 = nieząbkowany
  perfV?: number; // ząbkowanie pionowe
  stampWidth?: number; // mm, między liniami otworów
  stampHeight?: number;
  stampOutline?: 'perforated' | 'scan'; // generowana perforacja albo kontur ze skanu
  scanTolerance?: number; // czułość wycinania tła (tryb skanu)
  paper?: string;
  printing?: string; // technika druku
  watermark?: string;
  // koperty FDC
  coverWidth?: number; // mm
  coverHeight?: number;
  postmark?: string; // stempel okolicznościowy / datownik
  stampFormat?: string; // format znaczka na kopercie (tekst)
  cancelled?: string; // czysty / kasowany
  // wspólne
  mintage?: string;
  issueDate?: string;
  catalogNo?: string;
  condition?: string;
  purchasePrice?: string;
  value?: string;
  acquired?: string;
  obverseDesc?: string;
  reverseDesc?: string;
  notes?: string;
  tags?: string[];
  sourceUrl?: string;

  obverseImageId?: number;
  reverseImageId?: number;
  obverseProc?: SideProcess;
  reverseProc?: SideProcess;
  relief: ReliefSettings;
  thumb?: Blob;
  createdAt: number;
  updatedAt: number;
}

export interface StoredImage {
  id?: number;
  blob: Blob;
}

class CollectionDB extends Dexie {
  items!: Table<Item, number>;
  images!: Table<StoredImage, number>;
  constructor() {
    super('kolekcja');
    this.version(1).stores({
      items: '++id, type, title, country, year, updatedAt, *tags',
      images: '++id',
    });
  }
}

export const db = new CollectionDB();

export const defaultRelief = (): ReliefSettings => ({
  strength: 4,
  detailRadius: 24,
  flatten: 0.55,
  roughness: 0.12,
  reliefMatte: 0.35,
});

export const defaultProc = (): SideProcess => ({ cx: 0.5, cy: 0.5, r: 0.45, rotation: 0 });

export async function requestPersistence() {
  try {
    if (navigator.storage?.persist && !(await navigator.storage.persisted())) {
      await navigator.storage.persist();
    }
  } catch {
    /* ignoruj */
  }
}

export const METAL_DENSITY: Record<string, number> = {
  au: 19.32,
  ag: 10.49,
  pt: 21.45,
  pd: 12.02,
  cu: 8.96,
  ni: 8.9,
  cuni: 8.9,
  mosiądz: 8.5,
  stal: 7.85,
  al: 2.7,
};

/** Grubość z masy, średnicy i gęstości metalu (jeśli nie podano). */
export function effectiveThickness(item: Item): { mm: number; estimated: boolean } {
  if (item.thickness && item.thickness > 0) return { mm: item.thickness, estimated: false };
  const d = item.diameter || 25;
  const metalKey = (item.metal || '').toLowerCase().split(/[\s,]/)[0];
  const rho = METAL_DENSITY[metalKey];
  if (item.weight && rho) {
    const rCm = d / 20;
    const volume = item.weight / rho; // cm³
    const tCm = volume / (Math.PI * rCm * rCm);
    return { mm: Math.round(tCm * 10 * 1.08 * 100) / 100, estimated: true }; // +8% na wystający rant/relief
  }
  return { mm: d * 0.07, estimated: true };
}
