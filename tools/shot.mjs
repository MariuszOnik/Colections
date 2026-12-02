// Narzędzie deweloperskie: zrzuty ekranu aplikacji w headless Chrome (widok telefonu).
// Użycie: node tools/shot.mjs <url-hash> <plik.png> [skrypt-js-do-wykonania]
import { chromium } from 'playwright-core';
const [, , hash = '#/', out = 'shot.png', js] = process.argv;
const exe = process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const b = await chromium.launch({ executablePath: exe, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const ctx = await b.newContext({ viewport: { width: 400, height: 860 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
const p = await ctx.newPage();
p.on('console', (m) => (m.type() === 'error' || m.type() === 'warning') && console.log('[console]', m.text()));
p.on('pageerror', (e) => console.log('[pageerror]', e.message));
await p.goto('http://localhost:5173/#/');
await p.waitForTimeout(5000); // pierwsze uruchomienie wczytuje przykłady
if (hash !== '#/') {
  await p.evaluate((h) => (location.hash = h), hash);
  await p.waitForTimeout(6000);
}
if (js) {
  console.log(await p.evaluate(js));
  await p.waitForTimeout(2500);
}
await p.screenshot({ path: out, fullPage: process.env.FULL === '1' });
await b.close();
