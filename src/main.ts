import './style.css';
import { registerSW } from 'virtual:pwa-register';
import { db, defaultProc, effectiveThickness, requestPersistence, type Item, type SideProcess } from './db';
import { Viewer } from './viewer/scene';
import { buildCoin, buildCover, buildStamp, coverSize, stampSize } from './viewer/models';
import { detectCircle, detectRect, segmentStamp } from './imaging/process';
import { COVER_TEMPLATES, GAUGES, STAMP_TEMPLATES, gaugeLabel, perforationOutline } from './imaging/perforation';
import { deleteItem, exportZip, importZip, loadBitmap, newItem, refreshThumb, saveItem, seedSamples, setSideImage } from './store';
import { EDGE_LABEL, fieldsFor, type FieldDef } from './ui/fields';

registerSW({ immediate: true });
requestPersistence();

const app = document.getElementById('app')!;
let cleanup: (() => void) | null = null;

const esc = (s: unknown) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const fmtNum = (n?: number) => (n == null ? '' : String(n).replace('.', ','));
const fmtDate = (d?: string) => (d && /^\d{4}-\d\d-\d\d$/.test(d) ? d.split('-').reverse().join('.') : d ?? '');

function debounce<T extends (...a: never[]) => void>(fn: T, ms: number) {
  let t: number | undefined;
  return (...a: Parameters<T>) => {
    clearTimeout(t);
    t = window.setTimeout(() => fn(...a), ms);
  };
}

function toast(msg: string) {
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = msg;
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 2600);
}

function sheet(title: string, actions: [string, () => void][]) {
  const el = document.createElement('div');
  el.className = 'sheet-bg';
  el.innerHTML = `<div class="sheet"><div class="sheet-title">${esc(title)}</div>${actions
    .map(([l], i) => `<button data-i="${i}">${esc(l)}</button>`)
    .join('')}<button class="cancel">Anuluj</button></div>`;
  el.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest('button');
    if (e.target === el || b) el.remove();
    if (b?.dataset.i) actions[+b.dataset.i][1]();
  });
  document.body.appendChild(el);
}

function pickFile(accept: string, capture = false): Promise<File | null> {
  return new Promise((res) => {
    const inp = document.createElement('input');
    inp.type = 'file';
    inp.accept = accept;
    if (capture) inp.setAttribute('capture', 'environment');
    inp.onchange = () => res(inp.files?.[0] ?? null);
    inp.click();
  });
}

// ---------------- routing ----------------

async function route() {
  cleanup?.();
  cleanup = null;
  const h = location.hash.slice(1) || '/';
  const m = h.match(/^\/item\/(\d+)$/);
  if (m) return itemView(+m[1]);
  const n = h.match(/^\/new\/(coin|stamp|cover)$/);
  if (n) {
    const it = newItem(n[1] as Item['type']);
    const id = await saveItem(it);
    sessionStorage.setItem('openTab', 'foto');
    location.replace(`#/item/${id}`);
    return;
  }
  return gallery();
}
window.addEventListener('hashchange', route);

// ---------------- galeria ----------------

async function gallery() {
  let filter: 'all' | Item['type'] =(sessionStorage.getItem('filter') as never) || 'all';
  let q = '';
  const urls: string[] = [];
  cleanup = () => urls.forEach(URL.revokeObjectURL);

  app.innerHTML = `
    <header class="bar"><h1>Kolekcja</h1><button class="icon" id="menu" aria-label="Menu">⋮</button></header>
    <div class="tools">
      <input id="q" type="search" placeholder="Szukaj: nazwa, kraj, rok, tag…">
      <div class="chips">
        <button data-f="all">Wszystko</button><button data-f="coin">Monety</button><button data-f="stamp">Znaczki</button><button data-f="cover">FDC</button>
      </div>
    </div>
    <main id="grid" class="grid"></main>
    <button class="fab" id="add" aria-label="Dodaj">＋</button>`;

  const grid = app.querySelector<HTMLElement>('#grid')!;

  if ((await db.items.count()) === 0 && !localStorage.getItem('seeded')) {
    grid.innerHTML = `<p class="empty">Wczytuję przykłady…</p>`;
    try {
      await seedSamples();
      localStorage.setItem('seeded', '1');
    } catch (e) {
      console.error(e);
    }
  }

  async function render() {
    app.querySelectorAll<HTMLButtonElement>('.chips button').forEach((b) => b.classList.toggle('on', b.dataset.f === filter));
    let items = await db.items.orderBy('updatedAt').reverse().toArray();
    if (filter !== 'all') items = items.filter((i) => i.type === filter);
    if (q) {
      const s = q.toLowerCase();
      items = items.filter((i) =>
        [i.title, i.series, i.country, i.year, i.denomination, i.catalogNo, i.metal, ...(i.tags ?? [])].some((v) => v?.toLowerCase().includes(s)),
      );
    }
    urls.splice(0).forEach(URL.revokeObjectURL);
    if (!items.length) {
      grid.innerHTML = `<div class="empty"><p>${q || filter !== 'all' ? 'Brak wyników.' : 'Kolekcja jest pusta.'}</p>
        ${q || filter !== 'all' ? '' : '<button class="btn" id="seed">Wczytaj przykłady</button>'}</div>`;
      grid.querySelector('#seed')?.addEventListener('click', async () => {
        await seedSamples();
        render();
      });
      return;
    }
    grid.innerHTML = items
      .map((i) => {
        let img = '';
        if (i.thumb) {
          const u = URL.createObjectURL(i.thumb);
          urls.push(u);
          img = `<img src="${u}" alt="">`;
        }
        const sub = [i.year, i.denomination, i.type === 'coin' ? i.metal : null].filter(Boolean).join(' · ');
        return `<a class="card ${i.type}" href="#/item/${i.id}">
          <div class="thumb">${img || `<span>${i.type === 'coin' ? '●' : i.type === 'cover' ? '✉' : '▭'}</span>`}</div>
          <div class="t">${esc(i.title)}</div><div class="s">${esc(sub)}</div></a>`;
      })
      .join('');
  }

  app.querySelector('#q')!.addEventListener('input', (e) => {
    q = (e.target as HTMLInputElement).value.trim();
    render();
  });
  app.querySelector('.chips')!.addEventListener('click', (e) => {
    const f = (e.target as HTMLElement).dataset.f as typeof filter | undefined;
    if (!f) return;
    filter = f;
    sessionStorage.setItem('filter', f);
    render();
  });
  app.querySelector('#add')!.addEventListener('click', () =>
    sheet('Dodaj do kolekcji', [
      ['Monetę', () => (location.hash = '#/new/coin')],
      ['Znaczek', () => (location.hash = '#/new/stamp')],
      ['Kopertę FDC', () => (location.hash = '#/new/cover')],
    ]),
  );
  app.querySelector('#menu')!.addEventListener('click', async () => {
    const est = await navigator.storage?.estimate?.();
    const used = est?.usage ? ` (zajęte ${(est.usage / 1e6).toFixed(1)} MB)` : '';
    sheet(`Kolekcja${used}`, [
      [
        'Eksportuj kopię zapasową (ZIP)',
        async () => {
          const blob = await exportZip();
          const a = document.createElement('a');
          a.href = URL.createObjectURL(blob);
          a.download = `kolekcja-${new Date().toISOString().slice(0, 10)}.zip`;
          a.click();
          setTimeout(() => URL.revokeObjectURL(a.href), 5000);
        },
      ],
      [
        'Importuj z pliku ZIP',
        async () => {
          const f = await pickFile('.zip,application/zip');
          if (!f) return;
          try {
            toast(`Zaimportowano: ${await importZip(f)}`);
            render();
          } catch (e) {
            console.error(e);
            toast('Nieprawidłowy plik kopii');
          }
        },
      ],
      [
        'Wczytaj przykłady',
        async () => {
          await seedSamples();
          render();
        },
      ],
    ]);
  });
  render();
}

// ---------------- widok obiektu ----------------

async function itemView(id: number) {
  const found = await db.items.get(id);
  if (!found) {
    location.replace('#/');
    return;
  }
  const item: Item = found;
  const isCoin = item.type === 'coin';
  const isCover = item.type === 'cover';
  app.innerHTML = `
    <header class="bar"><a href="#/" class="icon" aria-label="Wstecz">‹</a><h1 id="title" class="ellip">${esc(item.title)}</h1></header>
    <div class="stage">
      <div id="view3d"></div>
      <div class="hint">1 palec: obrót · 2 palce: przybliż i przesuń · 2× stuknij: reset</div>
      <div class="stage-tools">
        <button id="flip">↻ ${isCoin ? 'Awers/rewers' : 'Odwróć'}</button>
        <button id="tilt">✦ Przechył</button>
        <button id="reset" aria-label="Reset widoku">⌖</button>
      </div>
      <div id="busy" class="busy" hidden>Przetwarzanie…</div>
    </div>
    <nav class="tabs"><button data-tab="opis">Opis</button><button data-tab="dane">Dane</button><button data-tab="foto">Zdjęcia i efekt</button></nav>
    <section id="panel" class="panel"></section>`;

  const viewer = new Viewer(app.querySelector('#view3d')!);
  if (import.meta.env.DEV) (window as unknown as { __viewer: Viewer }).__viewer = viewer;
  cleanup = () => viewer.dispose();
  const busy = app.querySelector<HTMLElement>('#busy')!;
  const panel = app.querySelector<HTMLElement>('#panel')!;
  const bm = { obv: await loadBitmap(item.obverseImageId), rev: await loadBitmap(item.reverseImageId) };

  let firstBuild = true;
  const rebuild = (keepView = true) => {
    busy.hidden = false;
    setTimeout(() => {
      try {
        const res = isCoin
          ? buildCoin(item, bm.obv, bm.rev)
          : isCover
            ? buildCover(item, bm.obv, bm.rev)
            : buildStamp(item, bm.obv, bm.rev);
        viewer.setObject(res.object, res.size, keepView && !firstBuild);
        firstBuild = false;
      } catch (e) {
        console.error(e);
        toast('Błąd budowania modelu');
      }
      busy.hidden = true;
    }, 30);
  };
  const rebuildSoon = debounce(() => rebuild(true), 300);
  const persist = debounce(() => saveItem(item), 400);
  const thumbSoon = debounce(async () => {
    await refreshThumb(item, bm.obv);
    saveItem(item);
  }, 1200);

  rebuild(false);

  app.querySelector('#flip')!.addEventListener('click', () => viewer.flip());
  app.querySelector('#reset')!.addEventListener('click', () => viewer.reset());
  const tiltBtn = app.querySelector<HTMLButtonElement>('#tilt')!;
  tiltBtn.addEventListener('click', async () => {
    const ok = await viewer.setTilt(!viewer.tiltEnabled);
    if (!ok) toast('Brak dostępu do czujnika ruchu');
    tiltBtn.classList.toggle('on', viewer.tiltEnabled);
  });

  // ----- zakładki -----
  const tabs: Record<string, () => void> = { opis: renderOpis, dane: renderDane, foto: renderFoto };
  let current = sessionStorage.getItem('openTab') || 'opis';
  sessionStorage.removeItem('openTab');
  const showTab = (t: string) => {
    current = t;
    app.querySelectorAll<HTMLButtonElement>('.tabs button').forEach((b) => b.classList.toggle('on', b.dataset.tab === t));
    tabs[t]();
  };
  app.querySelector('.tabs')!.addEventListener('click', (e) => {
    const t = (e.target as HTMLElement).dataset.tab;
    if (t) showTab(t);
  });
  showTab(current);

  // ----- Opis -----
  function renderOpis() {
    const rows: [string, string][] = [];
    const add = (l: string, v: unknown) => v != null && v !== '' && rows.push([l, String(v)]);
    add('Seria', item.series);
    add('Kraj', item.country);
    add('Rok', item.year);
    add('Nominał', item.denomination);
    add('Nr katalogowy', item.catalogNo);
    if (isCoin) {
      add('Metal', [item.metal, item.fineness].filter(Boolean).join(' '));
      add('Stempel', item.finish);
      add('Średnica', item.diameter && `${fmtNum(item.diameter)} mm`);
      add('Masa', item.weight && `${fmtNum(item.weight)} g`);
      const th = effectiveThickness(item);
      add('Grubość', item.thickness ? `${fmtNum(th.mm)} mm` : item.weight && item.metal ? `≈ ${fmtNum(th.mm)} mm (szac.)` : '');
      add(
        'Brzeg',
        item.edge === 'lettered' && item.edgeText ? `z napisem: ${item.edgeText}` : item.edge ? EDGE_LABEL[item.edge] : '',
      );
      add('Mennica', item.mint);
    } else if (isCover) {
      const s = coverSize(item, bm.obv);
      add('Format koperty', `${fmtNum(s.w)} × ${fmtNum(s.h)} mm${s.hEstimated ? ' (wys. z proporcji)' : ''}`);
      add('Format znaczka', item.stampFormat);
      add('Stempel', item.postmark);
      add('Papier', item.paper);
      add('Technika druku', item.printing);
    } else {
      const s = stampSize(item, bm.obv);
      add('Format', `${fmtNum(s.w)} × ${fmtNum(s.h)} mm${s.hEstimated ? ' (wys. z proporcji)' : ''}`);
      add('Ząbkowanie', item.perfH ? `${gaugeLabel(item.perfH)}${item.perfV && item.perfV !== item.perfH ? ' : ' + gaugeLabel(item.perfV) : ''}` : 'nieząbkowany');
      add('Stan', item.cancelled);
      add('Papier', item.paper);
      add('Technika druku', item.printing);
      add('Znak wodny', item.watermark);
    }
    add('Projektant', item.designer);
    add('Data emisji', fmtDate(item.issueDate));
    add('Nakład', item.mintage);
    add('Stan zachowania', item.condition);
    add('Cena zakupu', item.purchasePrice);
    add('Wartość', item.value);
    add('Nabyto', item.acquired);
    const para = (h: string, t?: string) => (t ? `<h3>${h}</h3><p>${esc(t).replace(/\n/g, '<br>')}</p>` : '');
    panel.innerHTML = `
      <h2>${esc(item.title)}</h2>
      <dl class="specs">${rows.map(([l, v]) => `<dt>${esc(l)}</dt><dd>${esc(v)}</dd>`).join('')}</dl>
      ${isCoin ? para('Awers', item.obverseDesc) + para('Rewers', item.reverseDesc) : para(isCover ? 'Opis' : 'Rysunek', item.obverseDesc)}
      ${para('Notatki', item.notes)}
      ${item.tags?.length ? `<div class="tags">${item.tags.map((t) => `<span>${esc(t)}</span>`).join('')}</div>` : ''}
      ${item.sourceUrl ? `<p class="src"><a href="${esc(item.sourceUrl)}" target="_blank" rel="noopener">Źródło ↗</a></p>` : ''}
      ${rows.length < 3 && !item.obverseDesc ? `<p class="muted">Uzupełnij informacje w zakładce „Dane”.</p>` : ''}`;
  }

  // ----- Dane (formularz, zapis automatyczny) -----
  function renderDane() {
    const input = (f: FieldDef, i: number) => {
      const v = item[f.key] as unknown;
      const id = `f${i}`;
      const val = f.kind === 'tags' ? ((v as string[]) ?? []).join(', ') : f.kind === 'number' ? fmtNum(v as number) : (v as string) ?? '';
      let ctrl: string;
      if (f.kind === 'textarea') ctrl = `<textarea id="${id}" rows="4">${esc(val)}</textarea>`;
      else if (f.kind === 'select')
        ctrl = `<select id="${id}">${f.options!.map(([k, l]) => `<option value="${k}" ${k === (v ?? 'smooth') ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
      else
        ctrl = `<input id="${id}" type="${f.kind === 'date' ? 'date' : f.kind === 'url' ? 'url' : 'text'}" ${
          f.kind === 'number' ? 'inputmode="decimal"' : ''
        } value="${esc(val)}" placeholder="${esc(f.placeholder ?? '')}">`;
      const hide = (f.key === 'edgeText' && item.edge !== 'lettered') || (f.key === 'reeds' && item.edge !== 'reeded');
      return `<label class="field ${f.kind === 'textarea' ? 'wide' : ''}" data-k="${f.key}" ${hide ? 'hidden' : ''}><span>${esc(f.label)}${
        f.unit ? ` [${f.unit}]` : ''
      }</span>${ctrl}</label>`;
    };
    const defs = fieldsFor(item.type);
    panel.innerHTML = `<p class="muted">Wszystkie pola są opcjonalne – wpisz tyle, ile wiesz. Zapis automatyczny.</p>
      <form class="form" onsubmit="return false">${defs.map(input).join('')}</form>
      <button class="btn danger" id="del">Usuń z kolekcji</button>`;
    defs.forEach((f, i) => {
      const el = panel.querySelector<HTMLInputElement>(`#f${i}`)!;
      el.addEventListener('input', () => {
        const raw = el.value;
        let v: unknown = raw.trim() === '' ? undefined : raw;
        if (f.kind === 'number') {
          const n = parseFloat(raw.replace(',', '.'));
          v = Number.isFinite(n) && n > 0 ? n : undefined;
        }
        if (f.kind === 'tags') v = raw.split(',').map((s) => s.trim()).filter(Boolean);
        if (f.key === 'title') {
          v = raw;
          app.querySelector('#title')!.textContent = raw || '(bez nazwy)';
        }
        (item as unknown as Record<string, unknown>)[f.key] = v;
        if (f.key === 'edge') {
          panel.querySelector<HTMLElement>('[data-k="edgeText"]')!.hidden = v !== 'lettered';
          panel.querySelector<HTMLElement>('[data-k="reeds"]')!.hidden = v !== 'reeded';
        }
        persist();
        if (f.geometry) rebuildSoon();
      });
    });
    panel.querySelector('#del')!.addEventListener('click', async () => {
      if (!confirm(`Usunąć „${item.title}” z kolekcji?`)) return;
      await deleteItem(item);
      location.replace('#/');
    });
  }

  // ----- Zdjęcia i efekt -----
  let side: 'obverse' | 'reverse' = 'obverse';
  function renderFoto() {
    const bmp = side === 'obverse' ? bm.obv : bm.rev;
    const procKey = side === 'obverse' ? 'obverseProc' : 'reverseProc';
    const proc: SideProcess = item[procKey] ?? defaultProc();
    const sideNames = isCoin ? ['Awers', 'Rewers'] : ['Przód', 'Tył (opcjonalnie)'];
    const slider = (k: string, label: string, min: number, max: number, step: number, val: number) =>
      `<label class="slider"><span>${label}</span><input type="range" data-s="${k}" min="${min}" max="${max}" step="${step}" value="${val}"></label>`;
    const r = item.relief;
    const tpl = STAMP_TEMPLATES.findIndex((t) => t.w === item.stampWidth && t.h === item.stampHeight);

    panel.innerHTML = `
      <div class="seg">${sideNames.map((n, i) => `<button data-side="${i ? 'reverse' : 'obverse'}" class="${(i ? 'reverse' : 'obverse') === side ? 'on' : ''}">${n}</button>`).join('')}</div>
      <div class="photo-actions">
        <button class="btn" id="cam">📷 Aparat</button><button class="btn" id="gal">🖼 Z galerii</button>
        ${bmp ? `<button class="btn ghost" id="auto">Auto-kadr</button><button class="btn ghost" id="rm">Usuń</button>` : ''}
      </div>
      ${
        bmp
          ? `<div class="crop"><canvas id="crop"></canvas></div>
             <p class="muted small">${
               isCoin
                 ? 'Przeciągnij okrąg, aby przesunąć; złap krawędź, aby zmienić rozmiar.'
                 : isCover
                   ? 'Ramka = krawędź koperty. Przeciągnij krawędź lub całą ramkę.'
                   : 'Ramka = linia środków otworów perforacji. Przeciągnij krawędź lub całą ramkę.'
             }</p>
             <div class="sliders">${
               isCoin
                 ? slider('r', 'Promień', 0.1, 0.6, 0.001, proc.r) + slider('rotation', 'Obrót', -180, 180, 0.5, proc.rotation)
                 : slider('rotation', 'Obrót', -10, 10, 0.1, proc.rotation)
             }</div>`
          : `<p class="muted">Brak zdjęcia tej strony.</p>`
      }
      ${
        isCoin
          ? `<h3>Efekt metalu i reliefu</h3><div class="sliders">
              ${slider('strength', 'Siła reliefu', 0, 14, 0.1, r.strength)}
              ${slider('detailRadius', 'Zasięg reliefu', 4, 90, 1, r.detailRadius)}
              ${slider('flatten', 'Usuwanie odblasków ze zdjęcia', 0, 1, 0.01, r.flatten)}
              ${slider('roughness', 'Matowość pola', 0.02, 0.7, 0.01, r.roughness)}
              ${slider('reliefMatte', 'Matowość reliefu (stempel lustrzany)', 0, 0.8, 0.01, r.reliefMatte)}
            </div>`
          : isCover
            ? `<h3>Format koperty</h3>
            <div class="form">
              <label class="field wide"><span>Szablon formatu</span><select id="ctpl">
                <option value="-1">Własny</option>
                ${COVER_TEMPLATES.map((t, i) => `<option value="${i}" ${t.w === item.coverWidth && t.h === item.coverHeight ? 'selected' : ''}>${t.label}</option>`).join('')}
              </select></label>
              <label class="field"><span>Szerokość [mm]</span><input id="cw" inputmode="decimal" value="${fmtNum(item.coverWidth)}"></label>
              <label class="field"><span>Wysokość [mm]</span><input id="ch" inputmode="decimal" placeholder="z proporcji" value="${fmtNum(item.coverHeight)}"></label>
            </div>
            <p class="muted small">Bez zdjęcia tyłu koperta dostaje generowany spód z klapkami.</p>
            <div class="sliders">${slider('strength', 'Faktura papieru i druku', 0, 12, 0.1, r.strength)}</div>`
            : `<h3>Kontur znaczka</h3>
            <div class="seg" id="outline">
              <button data-o="perforated" class="${item.stampOutline !== 'scan' ? 'on' : ''}">Generowana perforacja</button>
              <button data-o="scan" class="${item.stampOutline === 'scan' ? 'on' : ''}">Oryginalny skan</button>
            </div>
            ${
              item.stampOutline === 'scan'
                ? `<p class="muted small">Znaczek jest wycinany ze zdjęcia razem z prawdziwymi ząbkami. Najlepiej działa na jednolitym tle (np. czarnym).
                   Ramka w kadrze służy tylko do skali – ustaw ją na linii otworów i wpisz szerokość.</p>
                   <div class="sliders"><label class="slider"><span>Czułość wycinania tła</span><input type="range" id="tol" min="2" max="30" step="1" value="${item.scanTolerance ?? 6}"></label></div>`
                : ''
            }
            <h3>Format i ząbkowanie</h3>
            <div class="form">
              <label class="field wide"><span>Szablon formatu</span><select id="tpl">
                <option value="-1" ${tpl < 0 ? 'selected' : ''}>Własny / z proporcji zdjęcia</option>
                ${STAMP_TEMPLATES.map((t, i) => `<option value="${i}" ${i === tpl ? 'selected' : ''}>${t.label} mm</option>`).join('')}
              </select></label>
              <label class="field"><span>Szerokość [mm]</span><input id="sw" inputmode="decimal" value="${fmtNum(item.stampWidth)}"></label>
              <label class="field"><span>Wysokość [mm]</span><input id="sh" inputmode="decimal" placeholder="z proporcji" value="${fmtNum(item.stampHeight)}"></label>
              <label class="field"><span>Ząbki poziomo (na 2 cm)</span><select id="ph">${GAUGES.map((g) => `<option value="${g}" ${g === (item.perfH ?? 0) ? 'selected' : ''}>${gaugeLabel(g)}</option>`).join('')}</select></label>
              <label class="field"><span>Ząbki pionowo (na 2 cm)</span><select id="pv">${GAUGES.map((g) => `<option value="${g}" ${g === (item.perfV ?? item.perfH ?? 0) ? 'selected' : ''}>${gaugeLabel(g)}</option>`).join('')}</select></label>
            </div>
            <div class="sliders">${slider('strength', 'Faktura papieru i druku', 0, 12, 0.1, r.strength)}</div>`
      }
      <details class="tips"><summary>Jak fotografować, żeby błyszczało najlepiej?</summary>
        <ul>
          <li>Równe, rozproszone światło (np. kartka papieru jako dyfuzor), bez ostrych odbić.</li>
          <li>Telefon równolegle do monety/znaczka, kadr możliwie ciasny.</li>
          <li>Jasne plamy i ciemne odbicia na zdjęciu program próbuje usunąć suwakiem „Usuwanie odblasków”.</li>
          <li>Znaczek: jednolite tło kontrastujące z papierem (np. czarne).</li>
        </ul></details>`;

    panel.querySelectorAll<HTMLButtonElement>('.seg button[data-side]').forEach((b) =>
      b.addEventListener('click', () => {
        side = b.dataset.side as typeof side;
        renderFoto();
      }),
    );
    const upload = async (capture: boolean) => {
      const f = await pickFile('image/*', capture);
      if (!f) return;
      busy.hidden = false;
      try {
        const nb = await setSideImage(item, side, f);
        if (side === 'obverse') bm.obv = nb;
        else bm.rev = nb;
        if (side === 'obverse') await refreshThumb(item, bm.obv);
        await saveItem(item);
        rebuild(true);
        renderFoto();
      } catch (e) {
        console.error(e);
        toast('Nie udało się wczytać zdjęcia');
        busy.hidden = true;
      }
    };
    panel.querySelector('#cam')!.addEventListener('click', () => upload(true));
    panel.querySelector('#gal')!.addEventListener('click', () => upload(false));
    panel.querySelector('#rm')?.addEventListener('click', async () => {
      const k = side === 'obverse' ? 'obverseImageId' : 'reverseImageId';
      if (item[k]) await db.images.delete(item[k]!);
      item[k] = undefined;
      if (side === 'obverse') {
        bm.obv = null;
        item.thumb = undefined;
      } else bm.rev = null;
      await saveItem(item);
      rebuild(true);
      renderFoto();
    });
    panel.querySelector('#auto')?.addEventListener('click', () => {
      if (!bmp) return;
      item[procKey] = isCoin ? detectCircle(bmp) : detectRect(bmp, isCover ? 0 : 0.026);
      changedProc();
      renderFoto();
    });

    const changedProc = () => {
      drawCrop();
      persist();
      rebuildSoon();
      if (side === 'obverse') thumbSoon();
    };

    // suwaki
    panel.querySelectorAll<HTMLInputElement>('input[data-s]').forEach((s) =>
      s.addEventListener('input', () => {
        const k = s.dataset.s!;
        const v = parseFloat(s.value);
        if (k in item.relief) {
          (item.relief as unknown as Record<string, number>)[k] = v;
          persist();
          rebuildSoon();
        } else {
          const p = (item[procKey] ??= defaultProc());
          (p as unknown as Record<string, number>)[k] = v;
          changedProc();
        }
      }),
    );

    const num = (s: string) => {
      const n = parseFloat(s.replace(',', '.'));
      return Number.isFinite(n) && n > 0 ? n : undefined;
    };
    const geo = () => {
      persist();
      rebuildSoon();
      thumbSoon();
    };

    // format koperty
    if (isCover) {
      const cw = panel.querySelector<HTMLInputElement>('#cw')!,
        chh = panel.querySelector<HTMLInputElement>('#ch')!;
      panel.querySelector<HTMLSelectElement>('#ctpl')!.addEventListener('change', (e) => {
        const i = +(e.target as HTMLSelectElement).value;
        if (i < 0) return;
        item.coverWidth = COVER_TEMPLATES[i].w;
        item.coverHeight = COVER_TEMPLATES[i].h;
        cw.value = fmtNum(item.coverWidth);
        chh.value = fmtNum(item.coverHeight);
        geo();
      });
      cw.addEventListener('input', () => {
        item.coverWidth = num(cw.value);
        geo();
      });
      chh.addEventListener('input', () => {
        item.coverHeight = num(chh.value);
        geo();
      });
    }

    // format znaczka
    if (item.type === 'stamp') {
      const sw = panel.querySelector<HTMLInputElement>('#sw')!,
        sh = panel.querySelector<HTMLInputElement>('#sh')!;
      panel.querySelectorAll<HTMLButtonElement>('#outline button').forEach((b) =>
        b.addEventListener('click', () => {
          item.stampOutline = b.dataset.o as Item['stampOutline'];
          geo();
          renderFoto();
        }),
      );
      const tol = panel.querySelector<HTMLInputElement>('#tol');
      tol?.addEventListener('input', () => {
        item.scanTolerance = +tol.value;
        segCache = null;
        drawCrop();
        geo();
      });
      panel.querySelector<HTMLSelectElement>('#tpl')!.addEventListener('change', (e) => {
        const i = +(e.target as HTMLSelectElement).value;
        if (i >= 0) {
          item.stampWidth = STAMP_TEMPLATES[i].w;
          item.stampHeight = STAMP_TEMPLATES[i].h;
        } else item.stampHeight = undefined;
        sw.value = fmtNum(item.stampWidth);
        sh.value = fmtNum(item.stampHeight);
        geo();
      });
      sw.addEventListener('input', () => {
        item.stampWidth = num(sw.value);
        geo();
      });
      sh.addEventListener('input', () => {
        item.stampHeight = num(sh.value);
        geo();
      });
      panel.querySelector<HTMLSelectElement>('#ph')!.addEventListener('change', (e) => {
        item.perfH = +(e.target as HTMLSelectElement).value;
        geo();
      });
      panel.querySelector<HTMLSelectElement>('#pv')!.addEventListener('change', (e) => {
        item.perfV = +(e.target as HTMLSelectElement).value;
        geo();
      });
    }

    // podgląd kadru
    const cv = panel.querySelector<HTMLCanvasElement>('#crop');
    let segCache: HTMLCanvasElement | null = null;
    /** Nakładka: tło (to, co zostanie wycięte) na czerwono. */
    function scanOverlay(b: ImageBitmap) {
      if (segCache) return segCache;
      const seg = segmentStamp(b, item.scanTolerance ?? 6, 700, item.obverseProc);
      const mk = seg.mask.getContext('2d')!.getImageData(0, 0, seg.mask.width, seg.mask.height);
      const o = document.createElement('canvas');
      o.width = seg.mask.width;
      o.height = seg.mask.height;
      const octx = o.getContext('2d')!;
      const oi = octx.createImageData(o.width, o.height);
      for (let i = 0; i < mk.data.length; i += 4) {
        oi.data[i] = 255;
        oi.data[i + 1] = 40;
        oi.data[i + 2] = 90;
        oi.data[i + 3] = seg.ok ? (255 - mk.data[i]) * 0.55 : 0;
      }
      octx.putImageData(oi, 0, 0);
      if (!seg.ok) toast('Nie udało się wyciąć znaczka – zmień czułość lub tło zdjęcia');
      return (segCache = o);
    }
    function drawCrop() {
      if (!cv || !bmp) return;
      const p: SideProcess = item[procKey] ?? defaultProc();
      const w = cv.clientWidth || 320;
      const h = Math.round((w * bmp.height) / bmp.width);
      const dpr = Math.min(2, devicePixelRatio);
      cv.width = w * dpr;
      cv.height = h * dpr;
      cv.style.height = h + 'px';
      const ctx = cv.getContext('2d')!;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.drawImage(bmp, 0, 0, w, h);
      ctx.fillStyle = 'rgba(0,0,0,.55)';
      ctx.strokeStyle = '#ffd36b';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.rect(0, 0, w, h);
      if (isCoin) {
        ctx.moveTo(p.cx * w + p.r * w, p.cy * h);
        ctx.arc(p.cx * w, p.cy * h, p.r * w, 0, Math.PI * 2, true);
        ctx.fill('evenodd');
        ctx.beginPath();
        ctx.arc(p.cx * w, p.cy * h, p.r * w, 0, Math.PI * 2);
        ctx.stroke();
        // znacznik "góry" po obrocie
        const a = ((-90 - p.rotation) * Math.PI) / 180;
        ctx.beginPath();
        ctx.arc(p.cx * w + Math.cos(a) * p.r * w, p.cy * h + Math.sin(a) * p.r * w, 5, 0, Math.PI * 2);
        ctx.fillStyle = '#ffd36b';
        ctx.fill();
      } else {
        const x0 = p.x0! * w, y0 = p.y0! * h, x1 = p.x1! * w, y1 = p.y1! * h;
        ctx.rect(x0, y1, x1 - x0, y0 - y1);
        ctx.fill('evenodd');
        ctx.setLineDash([6, 4]);
        ctx.strokeRect(x0, y0, x1 - x0, y1 - y0);
        ctx.setLineDash([]);
        if (isCover) return;
        if (item.stampOutline === 'scan') {
          ctx.drawImage(scanOverlay(bmp), 0, 0, w, h);
          return;
        }
        // podgląd konturu ząbków
        const s = stampSize(item, bmp);
        const out = perforationOutline(s.w, s.h, item.perfH ?? 0, item.perfV ?? item.perfH ?? 0, 6);
        ctx.beginPath();
        out.forEach(([x, y], i) => {
          const px = x0 + (x / s.w) * (x1 - x0),
            py = y1 - (y / s.h) * (y1 - y0);
          if (i) ctx.lineTo(px, py);
          else ctx.moveTo(px, py);
        });
        ctx.closePath();
        ctx.strokeStyle = 'rgba(120,220,255,.9)';
        ctx.lineWidth = 1;
        ctx.stroke();
      }
    }
    if (cv && bmp) {
      requestAnimationFrame(drawCrop);
      let drag: null | { mode: string; sx: number; sy: number; p0: SideProcess } = null;
      cv.addEventListener('pointerdown', (e) => {
        const p = item[procKey] ?? defaultProc();
        const rect = cv.getBoundingClientRect();
        const x = (e.clientX - rect.left) / rect.width,
          y = (e.clientY - rect.top) / rect.height;
        const tol = 22 / rect.width;
        let mode = 'move';
        if (isCoin) {
          const dist = Math.hypot(x - p.cx, ((y - p.cy) * rect.height) / rect.width);
          if (Math.abs(dist - p.r) < tol) mode = 'radius';
        } else {
          const ty = 22 / rect.height;
          if (Math.abs(x - p.x0!) < tol) mode = 'x0';
          else if (Math.abs(x - p.x1!) < tol) mode = 'x1';
          else if (Math.abs(y - p.y0!) < ty) mode = 'y0';
          else if (Math.abs(y - p.y1!) < ty) mode = 'y1';
        }
        drag = { mode, sx: x, sy: y, p0: { ...p } };
        cv.setPointerCapture(e.pointerId);
      });
      cv.addEventListener('pointermove', (e) => {
        if (!drag) return;
        const rect = cv.getBoundingClientRect();
        const x = (e.clientX - rect.left) / rect.width,
          y = (e.clientY - rect.top) / rect.height;
        const dx = x - drag.sx,
          dy = y - drag.sy;
        const p = { ...drag.p0 };
        if (drag.mode === 'move') {
          if (isCoin) {
            p.cx += dx;
            p.cy += dy;
          } else {
            p.x0! += dx; p.x1! += dx; p.y0! += dy; p.y1! += dy;
          }
        } else if (drag.mode === 'radius') {
          p.r = Math.max(0.05, Math.hypot(x - p.cx, ((y - p.cy) * rect.height) / rect.width));
          const rs = panel.querySelector<HTMLInputElement>('input[data-s="r"]');
          if (rs) rs.value = String(p.r);
        } else {
          const k = drag.mode as 'x0' | 'x1' | 'y0' | 'y1';
          p[k] = drag.p0[k]! + (k[0] === 'x' ? dx : dy);
        }
        item[procKey] = p;
        changedProc();
      });
      const end = () => (drag = null);
      cv.addEventListener('pointerup', end);
      cv.addEventListener('pointercancel', end);
    }
  }
}

route();
