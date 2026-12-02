# Kolekcja – monety i znaczki (PWA)

Katalog kolekcji z podglądem 3D tworzonym ze zdjęć. Działa offline, dane zostają w telefonie.

## Uruchomienie

```
npm install
npm run dev        # http://localhost:5173 (z --host widać też adres w sieci LAN)
npm run build      # wersja produkcyjna w dist/ (statyczne pliki + service worker)
```

Instalacja na telefonie i czujnik przechyłu wymagają **HTTPS**, np. hostingu `dist/` na Netlify, GitHub Pages lub Cloudflare Pages.
Przez zwykłe `http://192.168...` aplikacja działa, ale nie da się jej zainstalować.

## Jak to działa

- **Moneta** to walec (three.js). Awers i rewers dostają ze zdjęcia kolor, normal mapę i mapę szorstkości.
  Wysokość reliefu = luminancja minus jej rozmyta wersja (filtr górnoprzepustowy) plus „coring” drobnego szumu.
  Dzięki temu odbicia na lustrzanym polu nie udają wgłębień. Brzeg jest proceduralny: gładki, ząbkowany albo z napisem.
- **Znaczek** to `ExtrudeGeometry` z konturem z ząbkami generowanym z ząbkowania (ząbki na 2 cm, osobno poziomo i pionowo).
  Kadr zdjęcia = linia otworów perforacji, a ząbki poza kadrem dostają kolor papieru z krawędzi.
- **Dane** są w IndexedDB (Dexie): tabela `items` (opis i parametry obróbki) oraz `images` (zdjęcia jako Blob, zmniejszone do 2048 px).
  Kopia zapasowa to eksport/import ZIP (menu ⋮ w galerii).

## Pliki

- `src/db.ts` – model danych, szacowanie grubości z masy i gęstości metalu
- `src/imaging/process.ts` – wykrywanie kadru, normal/roughness mapy, rant
- `src/imaging/perforation.ts` – kontur ząbków, szablony formatów
- `src/viewer/` – scena 3D (gesty, żyroskop) i budowa modeli
- `src/main.ts` – interfejs (galeria, Opis / Dane / Zdjęcia i efekt)
- `tools/shot.mjs` – zrzuty ekranu w headless Chrome (dev)
