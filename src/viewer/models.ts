import * as THREE from 'three';
import { effectiveThickness, defaultProc, type Item } from '../db';
import {
  buildEdgeMaps,
  buildFaceMaps,
  buildStampMaps,
  envelopeBack,
  paperNormal,
  segmentStamp,
  segmentedCrop,
  stampMapsFromCanvas,
  type FaceMaps,
} from '../imaging/process';
import { perforationOutline } from '../imaging/perforation';

const MM = 0.1; // 1 mm = 0.1 jednostki sceny

function tex(c: HTMLCanvasElement, srgb: boolean, maxAniso = 8) {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.anisotropy = maxAniso;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  return t;
}

const isMetal = (m?: string) => /au|ag|pt|pd|cu|ni|zł|sreb|mosi|stal|al|bra|bimet|metal/i.test(m || 'au');

function faceMaterial(maps: FaceMaps | null, metal: boolean, fallback: THREE.Color) {
  if (!maps) return new THREE.MeshPhysicalMaterial({ color: fallback, metalness: metal ? 1 : 0, roughness: 0.3 });
  return new THREE.MeshPhysicalMaterial({
    map: tex(maps.albedo, true),
    normalMap: tex(maps.normal, false),
    roughnessMap: tex(maps.roughness, false),
    roughness: 1,
    metalness: metal ? 1 : 0,
    normalScale: new THREE.Vector2(1, 1),
  });
}

/** Moneta: walec, awers i rewers ze zdjęć (kolor + normal + szorstkość), rant proceduralny. */
export function buildCoin(item: Item, obv: ImageBitmap | null, rev: ImageBitmap | null, quality = 1024) {
  const d = (item.diameter || 30) * MM;
  const r = d / 2;
  const t = effectiveThickness(item).mm * MM;
  const geo = new THREE.CylinderGeometry(r, r, t, 160, 1);
  geo.rotateX(Math.PI / 2); // awers patrzy w +Z

  // własne UV dla denek: awers normalnie, rewers lustrzanie (oglądany od tyłu)
  const pos = geo.attributes.position,
    nrm = geo.attributes.normal,
    uv = geo.attributes.uv;
  for (let i = 0; i < pos.count; i++) {
    const nz = nrm.getZ(i);
    if (Math.abs(nz) > 0.5) {
      const u = pos.getX(i) / d + 0.5;
      uv.setXY(i, nz > 0 ? u : 1 - u, pos.getY(i) / d + 0.5);
    }
  }
  const metal = isMetal(item.metal);
  const obvMaps = obv ? buildFaceMaps(obv, item.obverseProc ?? defaultProc(), item.relief, quality) : null;
  const revMaps = rev ? buildFaceMaps(rev, item.reverseProc ?? defaultProc(), item.relief, quality) : null;
  const rimRGB = obvMaps?.rimColor ?? revMaps?.rimColor ?? [205, 170, 100];
  const rimColor = new THREE.Color().setRGB(rimRGB[0] / 255, rimRGB[1] / 255, rimRGB[2] / 255, THREE.SRGBColorSpace);

  const edge = buildEdgeMaps(item.edge ?? 'smooth', item.edgeText ?? '', rimRGB, item.reeds || Math.round((item.diameter || 30) * 4.5));
  const edgeNormal = tex(edge.normal, false);
  edgeNormal.wrapS = THREE.RepeatWrapping;
  const sideMat = new THREE.MeshPhysicalMaterial({
    color: rimColor.clone().multiplyScalar(1.1),
    metalness: metal ? 1 : 0,
    roughness: item.edge === 'reeded' ? 0.3 : 0.18,
    normalMap: edgeNormal,
  });
  // grupy CylinderGeometry: 0 = bok, 1 = górne denko (awers), 2 = dolne (rewers)
  const mesh = new THREE.Mesh(geo, [
    sideMat,
    faceMaterial(obvMaps, metal, rimColor),
    faceMaterial(revMaps, metal, rimColor),
  ]);
  const g = new THREE.Group();
  g.add(mesh);
  return { object: g, size: d };
}

/** Znaczek: kontur z ząbkami (ExtrudeGeometry), zdjęcie na przodzie, papier z klejem z tyłu. */
/** Wymiary znaczka w mm; brak wysokości = z proporcji kadru zdjęcia. */
export function stampSize(item: Item, front: ImageBitmap | null): { w: number; h: number; hEstimated: boolean } {
  const w = item.stampWidth || 31.25;
  if (item.stampHeight) return { w, h: item.stampHeight, hEstimated: false };
  const fp = item.obverseProc;
  if (front && fp && fp.x1 != null) {
    const ar = ((fp.y1! - fp.y0!) * front.height) / ((fp.x1 - fp.x0!) * front.width) || 1.25;
    return { w, h: Math.round(w * ar * 10) / 10, hEstimated: true };
  }
  return { w, h: 39.5, hEstimated: true };
}

/** Wymiary koperty w mm; brak wysokości = z proporcji kadru. */
export function coverSize(item: Item, front: ImageBitmap | null): { w: number; h: number; hEstimated: boolean } {
  const w = item.coverWidth || 162;
  if (item.coverHeight) return { w, h: item.coverHeight, hEstimated: false };
  const p = item.obverseProc;
  if (front && p && p.x1 != null) {
    const ar = ((p.y1! - p.y0!) * front.height) / ((p.x1 - p.x0!) * front.width) || 0.7;
    return { w, h: Math.round(w * ar), hEstimated: true };
  }
  return { w, h: 114, hEstimated: true };
}

/** Koperta FDC: cienki prostopadłościan, przód ze zdjęcia, tył ze zdjęcia albo proceduralny (klapki). */
export function buildCover(item: Item, front: ImageBitmap | null, back: ImageBitmap | null) {
  const { w: Wmm, h: Hmm } = coverSize(item, front);
  const W = Wmm * MM,
    H = Hmm * MM,
    D = 0.7 * MM;
  const geo = new THREE.BoxGeometry(W, H, D);
  const paperMat = new THREE.MeshStandardMaterial({ color: 0xf1eee7, roughness: 0.9 });
  let frontMat: THREE.Material = paperMat;
  if (front) {
    const m = buildStampMaps(front, item.obverseProc ?? defaultProc(), item.relief.strength / 5);
    frontMat = new THREE.MeshPhysicalMaterial({
      map: tex(m.albedo, true),
      normalMap: tex(m.normal, false),
      normalScale: new THREE.Vector2(0.5, 0.5),
      roughness: 0.78,
      sheen: 0.35,
      sheenRoughness: 0.85,
      sheenColor: new THREE.Color(0xffffff),
    });
  }
  let backMat: THREE.Material;
  if (back) {
    const m = buildStampMaps(back, item.reverseProc ?? defaultProc(), 0.6);
    backMat = new THREE.MeshPhysicalMaterial({ map: tex(m.albedo, true), normalMap: tex(m.normal, false), roughness: 0.8 });
  } else {
    const e = envelopeBack(Wmm, Hmm);
    backMat = new THREE.MeshPhysicalMaterial({
      map: tex(e.albedo, true),
      normalMap: tex(e.normal, false),
      roughness: 0.8,
      sheen: 0.3,
      sheenRoughness: 0.85,
    });
  }
  // kolejność ścian BoxGeometry: +x, -x, +y, -y, +z (przód), -z (tył)
  const mesh = new THREE.Mesh(geo, [paperMat, paperMat, paperMat, paperMat, frontMat, backMat]);
  const g = new THREE.Group();
  g.add(mesh);
  return { object: g, size: Math.max(W, H) };
}

/** Znaczek z konturem wyciętym ze skanu (oryginalne ząbki). Zwraca null, gdy wycięcie się nie udało. */
function buildScanStamp(item: Item, front: ImageBitmap) {
  const seg = segmentStamp(front, item.scanTolerance ?? 6, 1600, item.obverseProc);
  if (!seg.ok) return null;
  const { color, mask } = segmentedCrop(seg);
  // skala: szerokość [mm] odpowiada ramce (linii otworów) ustawionej w kadrze
  const p = item.obverseProc ?? defaultProc();
  const frameW = ((p.x1 ?? 1) - (p.x0 ?? 0)) * front.width * seg.scale;
  const mmPerPx = (item.stampWidth || 31.25) / Math.max(1, frameW);
  const W = seg.bw * mmPerPx * MM,
    H = seg.bh * mmPerPx * MM;
  const depth = 0.12 * MM;

  const m = stampMapsFromCanvas(color, item.relief.strength / 4);
  const alpha = tex(mask, false);
  const frontMat = new THREE.MeshPhysicalMaterial({
    map: tex(m.albedo, true),
    normalMap: tex(m.normal, false),
    normalScale: new THREE.Vector2(0.6, 0.6),
    alphaMap: alpha,
    alphaTest: 0.5,
    alphaToCoverage: true,
    roughness: 0.72,
    sheen: 0.4,
    sheenRoughness: 0.8,
    sheenColor: new THREE.Color(0xffffff),
  });
  const pn = tex(paperNormal(), false);
  pn.wrapS = pn.wrapT = THREE.RepeatWrapping;
  pn.repeat.set(3, 3);
  const backMat = new THREE.MeshPhysicalMaterial({
    color: 0xf2eee4,
    roughness: 0.55,
    normalMap: pn,
    normalScale: new THREE.Vector2(0.4, 0.4),
    clearcoat: 0.35,
    clearcoatRoughness: 0.4,
    alphaMap: alpha,
    alphaTest: 0.5,
    alphaToCoverage: true,
  });
  const fg = new THREE.PlaneGeometry(W, H);
  fg.translate(0, 0, depth / 2);
  const bg = new THREE.PlaneGeometry(W, H);
  bg.rotateY(Math.PI);
  bg.translate(0, 0, -depth / 2);
  // tył: kontur lustrzany względem przodu
  const uv = bg.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setX(i, 1 - uv.getX(i));
  // cienka krawędź papieru: kilka warstw maski między przodem a tyłem
  const g = new THREE.Group();
  g.add(new THREE.Mesh(fg, frontMat), new THREE.Mesh(bg, backMat));
  const edgeMat = new THREE.MeshStandardMaterial({ color: 0xece8de, roughness: 0.9, alphaMap: alpha, alphaTest: 0.5, side: THREE.DoubleSide });
  for (let k = 1; k < 4; k++) {
    const eg = new THREE.PlaneGeometry(W, H);
    eg.translate(0, 0, -depth / 2 + (depth * k) / 4);
    g.add(new THREE.Mesh(eg, edgeMat));
  }
  return { object: g, size: Math.max(W, H) };
}

export function buildStamp(item: Item, front: ImageBitmap | null, back: ImageBitmap | null) {
  if (item.stampOutline === 'scan' && front) {
    const res = buildScanStamp(item, front);
    if (res) return res;
  }
  const { w: Wmm, h: Hmm } = stampSize(item, front);
  const fp = item.obverseProc;
  const W = Wmm * MM,
    H = Hmm * MM;
  const outline = perforationOutline(Wmm, Hmm, item.perfH ?? 11.5, item.perfV ?? item.perfH ?? 11.5);
  const shape = new THREE.Shape(outline.map(([x, y]) => new THREE.Vector2(x * MM, y * MM)));
  const depth = 0.12 * MM;
  const geo = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false, curveSegments: 4 });
  // denka: grupa 0 zawiera najpierw spód (z=0), potem wierzch (z=depth) – rozdzielamy na 2 materiały
  const lid = geo.groups[0];
  const side = geo.groups[1];
  geo.clearGroups();
  geo.addGroup(lid.start, lid.count / 2, 2); // tył
  geo.addGroup(lid.start + lid.count / 2, lid.count / 2, 0); // przód
  geo.addGroup(side.start, side.count, 1); // krawędź papieru
  const pos = geo.attributes.position,
    uv = geo.attributes.uv;
  for (let i = lid.start; i < lid.start + lid.count; i++) {
    const u = pos.getX(i) / W,
      v = pos.getY(i) / H;
    const isBack = i < lid.start + lid.count / 2;
    uv.setXY(i, isBack ? 1 - u : u, v);
  }
  geo.translate(-W / 2, -H / 2, -depth / 2);

  let frontMat: THREE.Material;
  if (front) {
    const m = buildStampMaps(front, fp ?? defaultProc(), item.relief.strength / 4);
    const map = tex(m.albedo, true);
    const nmap = tex(m.normal, false);
    // poza kadrem (ząbki) rozciągamy kolor krawędzi = papier
    map.wrapS = map.wrapT = nmap.wrapS = nmap.wrapT = THREE.ClampToEdgeWrapping;
    frontMat = new THREE.MeshPhysicalMaterial({
      map,
      normalMap: nmap,
      normalScale: new THREE.Vector2(0.6, 0.6),
      roughness: 0.72,
      metalness: 0,
      sheen: 0.4,
      sheenRoughness: 0.8,
      sheenColor: new THREE.Color(0xffffff),
    });
  } else frontMat = new THREE.MeshPhysicalMaterial({ color: 0xf4f1ea, roughness: 0.8 });

  let backMat: THREE.Material;
  if (back) {
    const m = buildStampMaps(back, item.reverseProc ?? defaultProc(), 0.6);
    const map = tex(m.albedo, true);
    map.wrapS = map.wrapT = THREE.ClampToEdgeWrapping;
    backMat = new THREE.MeshPhysicalMaterial({ map, normalMap: tex(m.normal, false), roughness: 0.5 });
  } else {
    const pn = tex(paperNormal(), false);
    pn.wrapS = pn.wrapT = THREE.RepeatWrapping;
    pn.repeat.set(3, 3);
    // tył: biały papier z warstwą kleju (lekki połysk)
    backMat = new THREE.MeshPhysicalMaterial({
      color: 0xf2eee4,
      roughness: 0.55,
      normalMap: pn,
      normalScale: new THREE.Vector2(0.4, 0.4),
      clearcoat: 0.35,
      clearcoatRoughness: 0.4,
    });
  }
  const edgeMat = new THREE.MeshStandardMaterial({ color: 0xeeeae0, roughness: 0.9 });
  const mesh = new THREE.Mesh(geo, [frontMat, edgeMat, backMat]);
  const g = new THREE.Group();
  g.add(mesh);
  return { object: g, size: Math.max(W, H) };
}
