// node tools/multi.mjs prefix '[{"name":"a","js":"...","wait":3000}]'
import puppeteer from '/tmp/node_modules/puppeteer-core/lib/esm/puppeteer/puppeteer-core.js';
import fs from 'node:fs';
const [prefix = '/tmp/m', shotsJson = '[]'] = process.argv.slice(2);
const shots = JSON.parse(shotsJson);
const browser = await puppeteer.launch({
  executablePath: '/tmp/chromium', headless: true,
  args: ['--no-sandbox','--disable-dev-shm-usage','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader','--disable-gpu-sandbox','--window-size=1400,900','--hide-scrollbars'],
  env: { ...process.env, LD_LIBRARY_PATH: '/tmp/libs/lib' }
});
const page = await browser.newPage();
await page.setViewport({ width: 1400, height: 900 });
const logs = [];
page.on('console', m => { const t = m.text(); if (/ERROR|error|Shader/.test(t)) logs.push(t.slice(0, 300)); });
page.on('pageerror', e => logs.push('PAGEERROR ' + e.message.slice(0, 300)));
await page.goto('http://127.0.0.1:8099/', { waitUntil: 'domcontentloaded', timeout: 120000 });
await new Promise(r => setTimeout(r, 4000));
for (const s of shots) {
  if (s.js) { try { await page.evaluate(s.js); } catch (e) { logs.push('JSERR ' + e.message.slice(0,200)); } }
  await new Promise(r => setTimeout(r, s.wait || 2500));
  await page.screenshot({ path: `${prefix}_${s.name}.png` });
  console.log('shot', s.name);
}
console.log(JSON.stringify({ logs: [...new Set(logs)].slice(0, 8) }));
await browser.close();
