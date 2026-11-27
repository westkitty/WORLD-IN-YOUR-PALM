// screenshot helper: node tools/shot.mjs out.png [waitMs] [js] [w] [h]
import puppeteer from '/tmp/node_modules/puppeteer-core/lib/esm/puppeteer/puppeteer-core.js';
import fs from 'node:fs';
const [out = '/tmp/shot.png', waitMs = '7000', js = ''] = process.argv.slice(2);
const libDirs = fs.existsSync('/tmp/libs/lib') ? '/tmp/libs/lib:/tmp/swift' : '/tmp';
const browser = await puppeteer.launch({
  executablePath: '/tmp/chromium', headless: true,
  args: ['--no-sandbox','--disable-dev-shm-usage','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader','--disable-gpu-sandbox','--window-size=1400,900','--hide-scrollbars'],
  env: { ...process.env, LD_LIBRARY_PATH: libDirs }
});
const page = await browser.newPage();
await page.setViewport({ width: 1400, height: 900 });
const logs = [];
page.on('console', m => logs.push(m.text()));
page.on('pageerror', e => logs.push('PAGEERROR ' + e.message));
await page.goto('http://127.0.0.1:8099/', { waitUntil: 'domcontentloaded', timeout: 120000 });
await new Promise(r => setTimeout(r, 4000));
if (js) { try { await page.evaluate(js); } catch (e) { console.log('JSERR', e.message); } }
await new Promise(r => setTimeout(r, Number(waitMs)));
await page.screenshot({ path: out });
const st = await page.evaluate(() => {
  const s = document.querySelector('#time-display');
  return { time: s ? s.textContent : '', water: window.__world?.state?.waterLevel?.toFixed(2) };
});
console.log(JSON.stringify({ out, st, logs: logs.filter(l => /ERROR|error|Shader/.test(l)).slice(0, 6) }));
await browser.close();
