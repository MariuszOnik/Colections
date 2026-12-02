import { zipSync, unzipSync, strToU8, strFromU8 } from 'fflate';
import { db, defaultProc, defaultRelief, type Item, type SideProcess } from './db';
import { blobToBitmap, detectCircle, detectRect, makeRectThumb, makeScanThumb, makeStampThumb, makeThumb, shrinkImage } from './imaging/process';

export async function loadBitmap(id?: number): Promise<ImageBitmap | null> {
  if (!id) return null;
  const rec = await db.images.get(id);
  return rec ? blobToBitmap(rec.blob) : null;
}

/** Zapis nowego zdjęcia strony + automatyczne wykrycie kadru. */
export async function setSideImage(item: Item, side: 'obverse' | 'reverse', file: Blob) {
  const blob = await shrinkImage(file);
  const oldId = side === 'obverse' ? item.obverseImageId : item.reverseImageId;
  const id = await db.images.add({ blob });
  if (oldId) await db.images.delete(oldId);
  const bmp = await blobToBitmap(blob);
  const proc = item.type === 'coin' ? detectCircle(bmp) : detectRect(bmp, item.type === 'cover' ? 0 : 0.026);
  if (side === 'obverse') {
    item.obverseImageId = id;
    item.obverseProc = proc;
  } else {
    item.reverseImageId = id;
    item.reverseProc = proc;
  }
  return bmp;
}

export async function refreshThumb(item: Item, obv: ImageBitmap | null) {
  if (!obv) return;
  const p = item.obverseProc ?? defaultProc();
  item.thumb =
    item.type === 'coin'
      ? await makeThumb(obv, p)
      : item.type === 'cover'
        ? await makeRectThumb(obv, p)
        : item.stampOutline === 'scan'
        ? await makeScanThumb(obv, item.scanTolerance ?? 6, p)
        : await makeStampThumb(obv, p, item.perfH ?? 11.5, item.perfV ?? item.perfH ?? 11.5, item.stampWidth || 31.25);
}

export async function saveItem(item: Item) {
  item.updatedAt = Date.now();
  item.id = await db.items.put(item);
  return item.id;
}

export function newItem(type: Item['type']): Item {
  const now = Date.now();
  return {
    type,
    title: type === 'coin' ? 'Nowa moneta' : type === 'stamp' ? 'Nowy znaczek' : 'Nowa koperta FDC',
    coverWidth: type === 'cover' ? 162 : undefined,
    coverHeight: type === 'cover' ? 114 : undefined,
    relief: defaultRelief(),
    edge: 'smooth',
    perfH: type === 'stamp' ? 11.5 : undefined,
    perfV: type === 'stamp' ? 11.5 : undefined,
    stampWidth: type === 'stamp' ? 31.25 : undefined,
    createdAt: now,
    updatedAt: now,
  };
}

export async function deleteItem(item: Item) {
  if (item.obverseImageId) await db.images.delete(item.obverseImageId);
  if (item.reverseImageId) await db.images.delete(item.reverseImageId);
  if (item.id) await db.items.delete(item.id);
}

// ---------- przykłady ----------

async function fetchBlob(url: string) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(url);
  return r.blob();
}

export async function seedSamples() {
  const base = import.meta.env.BASE_URL;
  const coin: Item = {
    ...newItem('coin'),
    title: 'Hetmani Rzeczypospolitej – Jan Tarnowski',
    series: 'Hetmani Rzeczypospolitej',
    country: 'Polska',
    year: '2026',
    denomination: '500 zł',
    metal: 'Au',
    fineness: '999,9',
    finish: 'lustrzany',
    diameter: 32,
    weight: 31.1,
    mintage: 'do 800 szt.',
    issueDate: '2026-03-11',
    mint: 'Mennica Warszawska (znak m/w)',
    designer: 'Dobrochna Surajewska',
    edge: 'smooth',
    obverseDesc:
      'U góry wizerunek orła ustalony dla godła Rzeczypospolitej Polskiej, pod orłem, po prawej stronie, znak mennicy: m / w. Poniżej orła, z prawej strony, herb Jana Tarnowskiego, z lewej strony buława oraz u dołu napis: 500 zł. Wzdłuż górnego brzegu półkolem napis: RZECZPOSPOLITA POLSKA 2026. W tle motyw dekoracyjny z elementów uzbrojenia, sztandarów i proporców.',
    reverseDesc: 'Centralnie popiersie hetmana Jana Tarnowskiego. Wzdłuż dolnego brzegu półkolem napis: JAN TARNOWSKI.',
    notes: 'Wysoki relief. Ten sam wzór wybito też w srebrze: 10 zł, Ag 999/1000, 31,10 g, Ø 32 mm, nakład do 7000 szt. Grubość nie jest podana w katalogu – szacowana z masy i średnicy.',
    tags: ['NBP', 'złoto', 'hetmani'],
    sourceUrl: 'https://nbp.pl/banknoty-i-monety/monety-okolicznosciowe/katalog/hetmani-rzeczypospolitej-jan-tarnowski/',
  };
  const stamp: Item = {
    ...newItem('stamp'),
    title: 'Boże Narodzenie – wzornik haftu kaszubskiego, szkoła wejherowska',
    series: 'Boże Narodzenie 2026',
    country: 'Polska',
    year: '2026',
    denomination: 'EKONOMICZNY S',
    catalogNo: 'Fi 5544',
    issueDate: '2026-10-28',
    cancelled: 'czysty (niestemplowany)',
    perfH: 11.5,
    perfV: 11.5,
    stampWidth: 33,
    stampOutline: 'scan',
    obverseDesc:
      'Bombka ozdobiona motywami charakterystycznymi dla szkoły wejherowskiej haftu kaszubskiego: stylizowane kwiaty, liście i motywy roślinne. Dominują żywe barwy czerwone, zielone, niebieskie i żółte. Bombka zawieszona na kolorowej wstążce, u podstawy gałązki świerku, szyszki i motywy śnieżne.',
    notes:
      'Emisja „Boże Narodzenie” – trzy znaczki (EKONOMICZNY S – szkoła wejherowska, PRIORYTETOWY S – szkoła żukowska, 10 zł – szkoła pucka), we współpracy ze Zrzeszeniem Kaszubsko-Pomorskim, na 70-lecie jego działalności. Szkoła wejherowska – rozwinięta przez Franciszkę Majkowską w latach 50. XX w., najbardziej kolorowa odmiana haftu kaszubskiego.\nWymiary i ząbkowanie oszacowane ze zdjęcia – do weryfikacji.',
    tags: ['Boże Narodzenie', 'haft kaszubski'],
  };
  const cover: Item = {
    ...newItem('cover'),
    title: 'Boże Narodzenie 2015 – Zwiastowanie (FDC)',
    series: 'Boże Narodzenie 2015',
    country: 'Polska',
    year: '2015',
    denomination: '2,35 zł',
    issueDate: '2015-11-16',
    designer: 'Maciej Jędrysik',
    coverWidth: 162,
    coverHeight: 113,
    stampFormat: '25,5 × 31,25 mm',
    paper: 'fluorescencyjny',
    printing: 'rotograwiura',
    mintage: '1 000 000 szt. (znaczków)',
    postmark: 'Stempel okolicznościowy: BOŻE NARODZENIE · 16.11.2015 · WARSZAWA 1',
    obverseDesc:
      'Koperta pierwszego dnia obiegu (FDC) Poczty Polskiej z ilustracją „Zwiastowanie” – ozdobny inicjał. Znaczek przedstawia scenę Zwiastowania, skasowany okolicznościowym datownikiem z panoramą Betlejem.',
    notes:
      'Emisja 3 znaczków: Zwiastowanie, Święta Rodzina w stajence, Pokłon Trzech Króli. Arkusz 100 znaczków.\nW opisie produktu podano nominał 1,75 zł – na tej kopercie znaczek ma nominał 2,35 zł (prawdopodobnie 1,75 zł dotyczy innego znaczka emisji).',
    tags: ['FDC', 'Boże Narodzenie'],
  };
  const items: [Item, string, string | null][] = [
    [coin, 'sample/tarnowski-awers.jpg', 'sample/tarnowski-rewers.jpg'],
    [stamp, 'sample/znaczek-bn26-ek.webp', null],
    [cover, 'sample/fdc-boze-narodzenie-2015.webp', null],
  ];
  const existing = new Set((await db.items.toArray()).map((i) => i.title));
  for (const [it, a, r] of items) {
    if (existing.has(it.title)) continue; // nie dubluj przykładów
    const obv = await setSideImage(it, 'obverse', await fetchBlob(base + a));
    if (r) await setSideImage(it, 'reverse', await fetchBlob(base + r));
    await refreshThumb(it, obv);
    await saveItem(it);
  }
}

// ---------- eksport / import ----------

const extOf = (b: Blob) => (b.type.split('/')[1] || 'bin').replace('jpeg', 'jpg');

export async function exportZip(): Promise<Blob> {
  const items = await db.items.toArray();
  const files: Record<string, Uint8Array> = {};
  const out: unknown[] = [];
  for (const it of items) {
    const { thumb, ...rest } = it;
    const rec: Record<string, unknown> = { ...rest };
    for (const side of ['obverse', 'reverse'] as const) {
      const id = it[`${side}ImageId`];
      if (!id) continue;
      const img = await db.images.get(id);
      if (!img) continue;
      const name = `images/${it.id}-${side}.${extOf(img.blob)}`;
      files[name] = new Uint8Array(await img.blob.arrayBuffer());
      rec[`${side}File`] = name;
    }
    if (thumb) {
      const name = `thumbs/${it.id}.webp`;
      files[name] = new Uint8Array(await thumb.arrayBuffer());
      rec.thumbFile = name;
    }
    out.push(rec);
  }
  files['kolekcja.json'] = strToU8(JSON.stringify({ format: 'kolekcja', version: 1, exported: new Date().toISOString(), items: out }, null, 2));
  return new Blob([zipSync(files, { level: 0 }) as BlobPart], { type: 'application/zip' });
}

export async function importZip(file: Blob): Promise<number> {
  const files = unzipSync(new Uint8Array(await file.arrayBuffer()));
  const meta = JSON.parse(strFromU8(files['kolekcja.json']));
  const mime = (n: string) => (n.endsWith('webp') ? 'image/webp' : n.endsWith('png') ? 'image/png' : 'image/jpeg');
  let n = 0;
  for (const rec of meta.items as Record<string, unknown>[]) {
    const { id: _id, obverseFile, reverseFile, thumbFile, obverseImageId: _a, reverseImageId: _b, ...rest } = rec;
    const it = rest as unknown as Item;
    for (const [side, f] of [['obverse', obverseFile], ['reverse', reverseFile]] as const) {
      if (typeof f === 'string' && files[f]) {
        const id = await db.images.add({ blob: new Blob([files[f] as BlobPart], { type: mime(f) }) });
        if (side === 'obverse') it.obverseImageId = id;
        else it.reverseImageId = id;
      }
    }
    if (typeof thumbFile === 'string' && files[thumbFile]) it.thumb = new Blob([files[thumbFile] as BlobPart], { type: 'image/webp' });
    it.relief = { ...defaultRelief(), ...(it.relief || {}) };
    await db.items.add(it);
    n++;
  }
  return n;
}

export type { SideProcess };
