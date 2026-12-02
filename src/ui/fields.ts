import type { Item, ItemType } from '../db';

export interface FieldDef {
  key: keyof Item;
  label: string;
  kind?: 'text' | 'number' | 'textarea' | 'date' | 'select' | 'tags' | 'url';
  options?: [string, string][];
  for?: ItemType;
  unit?: string;
  geometry?: boolean; // zmiana przebudowuje model 3D
  placeholder?: string;
}

export const EDGE_LABEL: Record<string, string> = {
  smooth: 'gładki',
  reeded: 'ząbkowany (rantowany)',
  lettered: 'z napisem',
};

export const FIELDS: FieldDef[] = [
  { key: 'title', label: 'Nazwa' },
  { key: 'series', label: 'Seria / emisja' },
  { key: 'country', label: 'Kraj' },
  { key: 'year', label: 'Rok' },
  { key: 'denomination', label: 'Nominał' },
  { key: 'catalogNo', label: 'Nr katalogowy', placeholder: 'np. Fi 5544, KM 123' },
  { key: 'issueDate', label: 'Data emisji', kind: 'date' },
  { key: 'mintage', label: 'Nakład' },

  { key: 'metal', label: 'Metal', for: 'coin', geometry: true, placeholder: 'Au, Ag, CuNi…' },
  { key: 'fineness', label: 'Próba', for: 'coin' },
  { key: 'finish', label: 'Stempel', for: 'coin', placeholder: 'lustrzany, zwykły…' },
  { key: 'diameter', label: 'Średnica', kind: 'number', unit: 'mm', for: 'coin', geometry: true },
  { key: 'weight', label: 'Masa', kind: 'number', unit: 'g', for: 'coin', geometry: true },
  { key: 'thickness', label: 'Grubość', kind: 'number', unit: 'mm', for: 'coin', geometry: true, placeholder: 'puste = z masy' },
  {
    key: 'edge',
    label: 'Brzeg (bok)',
    kind: 'select',
    for: 'coin',
    geometry: true,
    options: Object.entries(EDGE_LABEL),
  },
  { key: 'reeds', label: 'Liczba ząbków na brzegu', kind: 'number', for: 'coin', geometry: true, placeholder: 'auto' },
  { key: 'edgeText', label: 'Napis na brzegu', for: 'coin', geometry: true },
  { key: 'mint', label: 'Mennica', for: 'coin' },
  { key: 'designer', label: 'Projektant' },

  { key: 'cancelled', label: 'Stan znaczka', for: 'stamp', placeholder: 'czysty, kasowany, z podlepką…' },
  { key: 'postmark', label: 'Stempel / datownik', for: 'cover', kind: 'textarea' },
  { key: 'stampFormat', label: 'Format znaczka', for: 'cover', placeholder: 'np. 25,5 × 31,25 mm' },
  { key: 'paper', label: 'Papier', for: 'stamp' },
  { key: 'paper', label: 'Papier', for: 'cover' },
  { key: 'printing', label: 'Technika druku', for: 'stamp' },
  { key: 'printing', label: 'Technika druku', for: 'cover' },
  { key: 'watermark', label: 'Znak wodny', for: 'stamp' },

  { key: 'condition', label: 'Stan zachowania' },
  { key: 'purchasePrice', label: 'Cena zakupu' },
  { key: 'value', label: 'Wartość szacunkowa' },
  { key: 'acquired', label: 'Skąd / kiedy nabyto' },
  { key: 'obverseDesc', label: 'Opis awersu', kind: 'textarea', for: 'coin' },
  { key: 'reverseDesc', label: 'Opis rewersu', kind: 'textarea', for: 'coin' },
  { key: 'obverseDesc', label: 'Opis rysunku', kind: 'textarea', for: 'stamp' },
  { key: 'obverseDesc', label: 'Opis koperty', kind: 'textarea', for: 'cover' },
  { key: 'notes', label: 'Notatki', kind: 'textarea' },
  { key: 'tags', label: 'Tagi (po przecinku)', kind: 'tags' },
  { key: 'sourceUrl', label: 'Źródło (link)', kind: 'url' },
];

export const fieldsFor = (t: ItemType) => FIELDS.filter((f) => !f.for || f.for === t);
