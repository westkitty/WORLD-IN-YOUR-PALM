import { makeNoise } from '../js/noise.js';
import { generateTerrain, GRID, heightToY, riverCurve, sampleHeight } from '../js/world.js';
const n = makeNoise(7);
const t = generateTerrain(n);
const h = t.heights;
// histogram
const bins = new Array(20).fill(0);
for (const v of h) bins[Math.min(19, Math.floor(v*20))]++;
console.log('histogram (0..1 in 20 bins):');
bins.forEach((c,i)=>console.log((i/20).toFixed(2).padStart(5), '#'.repeat(Math.round(c/h.length*160)), c));
// ascii map 48x48
const N=48;
for (let j=0;j<N;j++){
  let row='';
  for(let i=0;i<N;i++){
    const idx = Math.floor(j*GRID/N)*GRID + Math.floor(i*GRID/N);
    const v=h[idx];
    row += v<0.30?'~': v<0.40?'.': v<0.5?',': v<0.6?'-': v<0.7?'=': v<0.8?'*': v<0.9?'A':'#';
  }
  console.log(row);
}
// water at 0.5: how much
for (const w of [0.35,0.42,0.48,0.55,0.6,0.65,0.7]) {
  let sub=0; for(const v of h) if(v<w) sub++;
  console.log('water',w,'submerged frac',(sub/h.length).toFixed(3), 'Y', heightToY(w).toFixed(2));
}
console.log('river x at z=0', riverCurve(0).toFixed(2));
