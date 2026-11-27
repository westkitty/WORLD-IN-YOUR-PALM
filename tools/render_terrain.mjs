import { makeNoise } from '../js/noise.js';
import { generateTerrain, GRID, WATER_BASE } from '../js/world.js';
import fs from 'fs';
const seed = Number(process.argv[2] || 7);
const t = generateTerrain(makeNoise(seed));
const n = t.n, size = 720;
const buf = Buffer.alloc(size*size*3);
const at = (i,j)=> t.heights[Math.min(n-1,Math.max(0,j))*n + Math.min(n-1,Math.max(0,i))];
for (let py=0; py<size; py++) for (let px=0; px<size; px++) {
  const i = Math.round(px/(size-1)*(n-1)), j = Math.round(py/(size-1)*(n-1));
  const h = at(i,j); let r,g,b;
  if (h < WATER_BASE) {
    const d = Math.min(1,(WATER_BASE-h)/1.0);
    r = 46+80*(1-d); g=120+70*(1-d); b=170+60*(1-d);
  } else {
    const e=h; r=96+e*25; g=132+e*14; b=84+e*10;
    if (e>3.0){const s=Math.min(1,(e-3.0)/1.6); r=r*(1-s)+235*s; g=g*(1-s)+235*s; b=b*(1-s)+232*s;}
    if (e<0.42){const s=1-(e-0.02)/0.40; r=r*(1-s)+222*s; g=g*(1-s)+204*s; b=b*(1-s)+158*s;}
    const dzdx=(at(i+1,j)-at(i-1,j))*size/(n*2)*0.5, dzdy=(at(i,j+1)-at(i,j-1))*size/(n*2)*0.5;
    const nx=-dzdx, ny=-dzdy, nz=1, len=Math.hypot(nx,ny,nz);
    const dot=Math.max(0,(nx*-0.5+ny*-0.55+nz*0.67)/len);
    const sh=0.42+0.85*dot; r*=sh; g*=sh; b*=sh;
  }
  const o=(py*size+px)*3;
  buf[o]=Math.max(0,Math.min(255,r)); buf[o+1]=Math.max(0,Math.min(255,g)); buf[o+2]=Math.max(0,Math.min(255,b));
}
fs.writeFileSync('/tmp/terrain.ppm', Buffer.concat([Buffer.from(`P6\n${size} ${size}\n255\n`), buf]));
console.log('range', t.min.toFixed(2), t.max.toFixed(2));
let submerged=0; for(const v of t.heights) if(v<WATER_BASE) submerged++;
console.log('submerged frac',(submerged/t.heights.length).toFixed(3));
