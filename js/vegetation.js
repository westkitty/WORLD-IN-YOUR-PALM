// Vegetation: instanced grass tufts, a few tree species, wildflowers and reeds.
// Every instance reads the live ecology fields so the world visibly greens,
// dries, browns, burns and recovers.
import * as THREE from '../vendor/three.module.min.js';
import { sampleHeight, WORLD_SIZE, GRID, riverCurve } from './world.js';

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const lerp = (a, b, t) => a + (b - a) * t;
const smoothstep = (e0, e1, x) => { const t = clamp((x - e0) / (e1 - e0), 0, 1); return t * t * (3 - 2 * t); };

const CHAR_COL = new THREE.Color('#241c15');
const SNOW_COL = new THREE.Color('#e8eef4');
const TRUNK_COL = new THREE.Color('#ffffff');

// how far out toward the rim a point is (0 centre .. 1 rim)
function rimFactor(terrain, x, z) {
  const r = Math.hypot(x, z);
  return r / terrain.radiusAt(Math.atan2(z, x));
}

// deterministic RNG
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class Vegetation {
  constructor(scene, state) {
    this.state = state;
    this.group = new THREE.Group();
    scene.add(this.group);
    this.time = 0;
    this.lastSeason = null;
    this.fieldQueryTimer = 0;

    this.buildGrass();
    this.buildTrees();
    this.buildFlowers();
    this.buildReeds();
    this.buildRocks();
  }

  // sample a coarse ecology field at a world position (bilinear)
  field(arr, x, z) {
    const n = GRID, half = WORLD_SIZE / 2;
    const fx = clamp((x + half) / WORLD_SIZE, 0, 1) * (n - 1);
    const fz = clamp((z + half) / WORLD_SIZE, 0, 1) * (n - 1);
    const i0 = Math.floor(fx), j0 = Math.floor(fz);
    const i1 = Math.min(n - 1, i0 + 1), j1 = Math.min(n - 1, j0 + 1);
    const tx = fx - i0, tz = fz - j0;
    const a = arr[j0 * n + i0], b = arr[j0 * n + i1];
    const c = arr[j1 * n + i0], d = arr[j1 * n + i1];
    return lerp(lerp(a, b, tx), lerp(c, d, tx), tz);
  }

  // -----------------------------------------------------------------------
  // GRASS — instanced crossed quads with wind sway
  // -----------------------------------------------------------------------
  buildGrass() {
    const COUNT = 20000;
    const rand = rng(9182);
    const terr = this.state.terrain;
    const R = terr.radius;

    // blade geometry: a narrow tapered quad, two crossed planes
    const planeA = new THREE.PlaneGeometry(0.14, 0.24, 1, 3);
    planeA.translate(0, 0.12, 0);
    // bend the tip forward for a tuft shape
    {
      const p = planeA.attributes.position;
      for (let i = 0; i < p.count; i++) {
        const y = p.getY(i);
        const t = y / 0.24;
        p.setZ(i, p.getZ(i) + t * t * 0.13);
        p.setX(i, p.getX(i) * (1 - t * 0.62));
        p.setY(i, y * (1 - t * 0.18));
      }
    }
    const geo = planeA.clone();

    const mat = new THREE.MeshLambertMaterial({
      color: 0xffffff,
      side: THREE.DoubleSide,
      transparent: false,
    });

    this.grassUniforms = {
      uTime: { value: 0 },
      uWind: { value: 0.2 },
      uSnow: { value: 0 },
      uGrow: { value: 1 },
    };
    mat.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, this.grassUniforms);
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', `#include <common>
          uniform float uTime, uWind, uSnow, uGrow;
          attribute float aSway;
          attribute float aPhase;
        `)
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          transformed.y *= mix(0.35, 0.88, uGrow);
          float h = clamp(position.y / 0.24, 0.0, 1.0);
          float sway = sin(uTime * (1.3 + uWind * 2.4) + aPhase) * (0.035 + uWind * 0.20) * aSway;
          float gust = sin(uTime * 0.6 + aPhase * 0.3) * uWind * 0.06;
          transformed.x += sway * h * h + gust * h;
          transformed.z += sway * 0.55 * h * h;
          transformed.y -= abs(sway) * 0.12 * h;
        `);
    };
    mat.customProgramCacheKey = () => 'grass-v1';

    const mesh = new THREE.InstancedMesh(geo, mat, COUNT);
    mesh.castShadow = false;
    mesh.receiveShadow = true;
    mesh.frustumCulled = true;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);

    const dummy = new THREE.Object3D();
    const color = new THREE.Color();
    const colorArr = new Float32Array(COUNT * 3);
    const swayArr = new Float32Array(COUNT);
    const phaseArr = new Float32Array(COUNT);
    const data = [];

    // grass density map: sample on a jittered polar grid, keep only valid land
    let placed = 0, tries = 0;
    while (placed < COUNT && tries < COUNT * 6) {
      tries++;
      const ang = rand() * Math.PI * 2;
      const rr = Math.sqrt(rand()) * R * 0.985;
      const x = Math.cos(ang) * rr;
      const z = Math.sin(ang) * rr;
      if (rimFactor(terr, x, z) > 0.92) continue;
      const y = sampleHeight(terr, x, z);
      if (y < this.state.waterLevel + 0.055) continue;
      if (y > 4.1) continue;
      const g = this.field(this.state.grass, x, z);
      const treeCover = this.field(this.state.trees, x, z);
      // thin out where there is no grass, and beneath dense canopy
      if (rand() > (0.10 + g * 0.72) * (1 - treeCover * 0.62)) continue;
      // the rim is rocky: fewer tufts out there
      const rimFade = 1 - smoothstep(R * 0.86, R * 0.99, rr) * 0.75;
      if (rand() > rimFade) continue;
      const scale = (0.40 + rand() * 0.45) * (0.70 + g * 0.38);
      const rot = rand() * Math.PI * 2;
      dummy.position.set(x, y - 0.015, z);
      dummy.rotation.set((rand() - 0.5) * 0.16, rot, (rand() - 0.5) * 0.16);
      dummy.scale.set(scale * (0.8 + rand() * 0.5), scale, scale * (0.8 + rand() * 0.5));
      dummy.updateMatrix();
      mesh.setMatrixAt(placed, dummy.matrix);

      const gv = this.field(this.state.grass, x, z);
      color.setHSL(0.245 + rand() * 0.03, 0.40 + rand() * 0.16, 0.20 + gv * 0.12 + rand() * 0.045);
      colorArr[placed * 3] = color.r; colorArr[placed * 3 + 1] = color.g; colorArr[placed * 3 + 2] = color.b;
      swayArr[placed] = 0.6 + rand() * 0.8;
      phaseArr[placed] = rand() * Math.PI * 2;
      data.push({ x, z, y, gSeed: rand() });
      placed++;
    }
    mesh.count = placed;
    mesh.instanceColor = new THREE.InstancedBufferAttribute(colorArr, 3);
    mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('aSway', new THREE.InstancedBufferAttribute(swayArr, 1));
    geo.setAttribute('aPhase', new THREE.InstancedBufferAttribute(phaseArr, 1));
    mesh.instanceMatrix.needsUpdate = true;
    this.grass = mesh;
    this.grassData = data;
    this.grassCount = placed;
    this.group.add(mesh);
  }

  // -----------------------------------------------------------------------
  // TREES — three archetype geometries drawn as instanced meshes.
  // Foliage colour, seasonal tint, sway, snow and burn are all uniform- and
  // attribute-driven, so hundreds of trees cost only a handful of draw calls.
  // -----------------------------------------------------------------------
  buildTrees() {
    const terr = this.state.terrain;
    const rand = rng(4471);
    const R = terr.radius;

    this.treeUniforms = {
      uTime: { value: 0 },
      uWind: { value: 0.2 },
      uFoliage: { value: 1 },
      uSnow: { value: 0 },
      uLeafHue: { value: 0.28 },
      uLeafSat: { value: 0.50 },
      uLeafLight: { value: 0.19 },
      uChar: { value: 0 },
    };

    const treeVertexPreamble = `
      uniform float uTime, uWind, uFoliage, uSnow;
      uniform float uLeafHue, uLeafSat, uLeafLight, uChar;
      attribute float aFoliage;      // 1 for canopy, 0 for trunk
      attribute float aPhase;
      attribute vec3 aTint;          // per-instance random (hue/light jitter)
      varying vec3 vTintCol;
      varying float vFoliage;
    `;
    const treeVertexBody = `
      vFoliage = aFoliage;
      // seasonal canopy colour, tinted per instance
      vec3 leafCol = hsl2rgb(vec3(uLeafHue + (aTint.x - 0.5) * 0.07, uLeafSat + (aTint.y - 0.5) * 0.10, uLeafLight + (aTint.y - 0.5) * 0.085));
      leafCol = mix(leafCol, vec3(0.88, 0.92, 0.97), uSnow * 0.34 * aFoliage);
      leafCol = mix(leafCol, vec3(0.09, 0.075, 0.062), uChar);
      // baked vertex colour carries the trunk tone and canopy base
      vec3 trunkCol = mix(color * 1.15, vec3(0.10, 0.085, 0.07), uChar * 0.85);
      vTintCol = mix(trunkCol, leafCol * (0.85 + aTint.z * 0.3), aFoliage);
      // Canopy foliage swells and collapses without touching the trunk, and a
      // tree left completely bare keeps a small core of twigs rather than
      // vanishing into a spike.
      float fol = clamp(uFoliage, 0.0, 1.15);
      float canopyScale = mix(0.24, 1.0, smoothstep(0.0, 1.0, fol));
      vec3 spread = vec3(1.0, canopyScale, 1.0);
      transformed = mix(transformed, transformed * spread, aFoliage);
      // wind sway, strongest in the canopy
      float sway = sin(uTime * (0.8 + uWind * 1.9) + aPhase) * (0.02 + uWind * 0.16);
      float gust = sin(uTime * 0.5 + aPhase * 0.3) * uWind * 0.05;
      float hh = clamp(position.y / 2.2, 0.0, 1.0);
      transformed.x += (sway + gust) * hh * hh * (0.3 + aFoliage * 0.7);
      transformed.z += sway * 0.55 * hh * hh * (0.3 + aFoliage * 0.7);
    `;

    const makeTreeMat = () => {
      const mat = new THREE.MeshStandardMaterial({
        color: 0xffffff, roughness: 0.92, flatShading: true, vertexColors: false,
      });
      mat.onBeforeCompile = (sh) => {
        Object.assign(sh.uniforms, this.treeUniforms);
        sh.vertexShader = sh.vertexShader
          .replace('#include <common>', `#include <common>
            attribute vec3 color;
            ${treeVertexPreamble}
            vec3 hsl2rgb(vec3 c){
              vec3 rgb = clamp(abs(mod(c.x*6.0 + vec3(0.0,4.0,2.0), 6.0) - 3.0) - 1.0, 0.0, 1.0);
              return c.z + c.y * (rgb - 0.5) * (1.0 - abs(2.0*c.z - 1.0));
            }
          `)
          .replace('#include <begin_vertex>', `#include <begin_vertex>
            ${treeVertexBody}
          `)
          .replace('#include <color_fragment>', `#include <color_fragment>
            diffuseColor.rgb *= 1.0;
          `);
        sh.fragmentShader = sh.fragmentShader
          .replace('#include <common>', `#include <common>
            varying vec3 vTintCol;
            varying float vFoliage;
          `)
          .replace('#include <color_fragment>', `#include <color_fragment>
            diffuseColor.rgb = vTintCol;
          `)
          .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
            roughnessFactor = mix(0.98, 0.86, vFoliage);
          `);
      };
      mat.customProgramCacheKey = () => 'tree-inst-v2';
      return mat;
    };

    // ---- archetype geometry builders (merged, with aFoliage attrs) --------
    const buildArchetype = (species) => {
      const parts = [];  // {geo, color, foliage}
      const r2 = rng(1000 + species * 77);
      const isPine = species === 0;
      const isBirch = species === 2;
      const trunkH = (isPine ? 0.95 : 0.72) * (0.95 + r2() * 0.2);

      // trunk
      const trunkGeo = new THREE.CylinderGeometry(0.045, 0.09, trunkH, 6, 2);
      trunkGeo.translate(0, trunkH / 2, 0);
      parts.push({ geo: trunkGeo, color: new THREE.Color(isBirch ? '#ded8c6' : (isPine ? '#7c5a3c' : '#8a6a48')), foliage: 0 });

      if (isPine) {
        const tiers = 7;
        const topY = trunkH * 0.38;
        for (let i = 0; i < tiers; i++) {
          const t = i / (tiers - 1);
          const rad = 0.60 * Math.pow(1 - t, 0.80) + 0.04;
          const hgt = 0.62 + 0.20 * (1 - t);
          const cone = new THREE.ConeGeometry(rad, hgt, 10, 1);
          const p = cone.attributes.position;
          for (let k = 0; k < p.count; k++) {
            if (p.getY(k) < 0) {
              const ang = Math.atan2(p.getZ(k), p.getX(k));
              const wob = 1 + Math.sin(ang * 3 + i) * 0.11 + Math.sin(ang * 7 - i * 2) * 0.07;
              p.setX(k, p.getX(k) * wob); p.setZ(k, p.getZ(k) * wob);
            }
          }
          cone.computeVertexNormals();
          cone.translate(0, topY + t * 0.92 + hgt * 0.32, 0);
          parts.push({ geo: cone, color: new THREE.Color(i % 2 ? '#3f6b34' : '#48783a'), foliage: 1 });
        }
      } else {
        const clusters = 8;
        for (let i = 0; i < clusters; i++) {
          const rad = 0.24 + r2() * 0.16;
          const geo = new THREE.IcosahedronGeometry(rad, 1);
          const p = geo.attributes.position;
          for (let k = 0; k < p.count; k++) {
            p.setXYZ(k, p.getX(k) + (r2() - 0.5) * 0.05, p.getY(k) + (r2() - 0.5) * 0.05, p.getZ(k) + (r2() - 0.5) * 0.05);
          }
          geo.computeVertexNormals();
          const ang = (i / clusters) * Math.PI * 2 + r2();
          const ringR = 0.10 + r2() * 0.22;
          geo.scale(1, 0.86 + r2() * 0.3, 1);
          geo.translate(Math.cos(ang) * ringR, trunkH * 0.95 + 0.22 + r2() * 0.30, Math.sin(ang) * ringR);
          parts.push({ geo, color: new THREE.Color(isBirch ? '#93b25a' : '#537f3c'), foliage: 1 });
        }
      }
      return mergeTreeParts(parts);
    };

    const archetypes = [buildArchetype(0), buildArchetype(1), buildArchetype(2)];

    // ---- planting -------------------------------------------------------
    const spots = [];
    for (let attempt = 0; attempt < 7000; attempt++) {
      const ang = rand() * Math.PI * 2;
      const rr = Math.sqrt(rand()) * R * 0.94;
      const x = Math.cos(ang) * rr, z = Math.sin(ang) * rr;
      if (rimFactor(terr, x, z) > 0.90) continue;
      const y = sampleHeight(terr, x, z);
      if (y < this.state.waterLevel + 0.24) continue;
      if (y > 2.75) continue;
      if (Math.abs(x - riverCurve(z)) < 2.1) continue;
      // leave an open shore around the lake and the western pond
      const lakeD = Math.hypot((x - 1.5) * 0.95, (z + 0.6) * 1.12);
      if (lakeD < 5.6) continue;
      if (Math.hypot(x + 5.0, z - 0.6) < 3.0) continue;
      const tr = this.field(this.state.trees, x, z);
      const grove = 0.5 + 0.5 * Math.sin(x * 0.55 + Math.sin(z * 0.4) * 1.6) * Math.cos(z * 0.47 + 1.1);
      const highThin = 1 - smoothstep(1.6, 2.75, y) * 0.85;   // sparse at altitude
      if (rand() > tr * (0.06 + grove * 0.34) * highThin) continue;
      let tooClose = false;
      for (const sp of spots) if ((sp.x - x) ** 2 + (sp.z - z) ** 2 < 0.55) { tooClose = true; break; }
      if (tooClose) continue;
      let speciesIdx;
      if (y > 2.0) speciesIdx = 0;
      else speciesIdx = rand() < 0.45 ? 0 : (rand() < 0.6 ? 1 : 2);
      spots.push({ x, y, z, species: speciesIdx, scale: 0.85 + rand() * 0.6, rot: rand() * Math.PI * 2, phase: rand() * 10 });
      if (spots.length > 230) break;
    }

    const counts = [0, 0, 0];
    for (const sp of spots) counts[sp.species]++;
    this.treeMeshes = [];
    this.treeSpots = spots;

    const dummy = new THREE.Object3D();
    const groups = [[], [], []];
    for (const sp of spots) groups[sp.species].push(sp);

    for (let sp = 0; sp < 3; sp++) {
      const list = groups[sp];
      if (!list.length) continue;
      const mat = makeTreeMat();
      const mesh = new THREE.InstancedMesh(archetypes[sp], mat, list.length);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      const tints = new Float32Array(list.length * 3);
      for (let i = 0; i < list.length; i++) {
        const t = list[i];
        dummy.position.set(t.x, t.y - 0.03, t.z);
        dummy.rotation.set(0, t.rot, 0);
        dummy.scale.setScalar(t.scale);
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
        tints[i * 3] = Math.random();
        tints[i * 3 + 1] = Math.random();
        tints[i * 3 + 2] = t.phase / 10;
        t.instance = i; t.mesh = mesh;
      }
      archetypes[sp].setAttribute('aTint', new THREE.InstancedBufferAttribute(tints, 3));
      mesh.instanceMatrix.needsUpdate = true;
      this.group.add(mesh);
      this.treeMeshes.push(mesh);
    }
  }

  // -----------------------------------------------------------------------  // -----------------------------------------------------------------------
  // FLOWERS — tiny blossoms; bloom amount is a per-instance attribute tied to
  // the wildflower field, so they visibly appear and vanish with the season.
  // -----------------------------------------------------------------------
  buildFlowers() {
    const COUNT = 2600;
    const rand = rng(771);
    const terr = this.state.terrain;
    const R = terr.radius;

    // a blossom: five tiny petals around a bright centre
    const petalGeos = [];
    for (let k = 0; k < 5; k++) {
      const pg = new THREE.CircleGeometry(0.020, 5);
      pg.rotateX(-Math.PI / 2);
      pg.rotateY((k / 5) * Math.PI * 2);
      pg.translate(Math.cos((k / 5) * Math.PI * 2) * 0.021, 0, Math.sin((k / 5) * Math.PI * 2) * 0.021);
      petalGeos.push(pg);
    }
    const petalGroup = mergeGeos(petalGeos);
    petalGroup.translate(0, 0.22, 0);
    const stem = new THREE.CylinderGeometry(0.006, 0.009, 0.22, 3, 1, true);
    stem.translate(0, 0.11, 0);
    const merged = mergeGeos([petalGroup, stem]);

    this.flowerUniforms = {
      uTime: { value: 0 },
      uWind: { value: 0.2 },
      uGrow: { value: 1 },
    };
    const mat = new THREE.MeshLambertMaterial({ color: 0xffffff, side: THREE.DoubleSide });
    mat.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, this.flowerUniforms);
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', `#include <common>
          uniform float uTime, uWind, uGrow;
          attribute float aBloom;
          attribute float aPhase;
        `)
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          float bl = clamp(aBloom * uGrow, 0.0, 1.2);
          transformed *= bl;
          float h = clamp(position.y / 0.24, 0.0, 1.0);
          float sw = sin(uTime * (1.6 + uWind * 2.2) + aPhase) * (0.02 + uWind * 0.10);
          transformed.x += sw * h * h;
          transformed.z += sw * 0.6 * h * h;
        `);
    };
    mat.customProgramCacheKey = () => 'flowers-v1';

    const mesh = new THREE.InstancedMesh(merged, mat, COUNT);
    const dummy = new THREE.Object3D();
    const cols = new Float32Array(COUNT * 3);
    const bloom = new Float32Array(COUNT);
    const phase = new Float32Array(COUNT);
    const palette = ['#f4ecd8', '#e8c85a', '#d97f9a', '#c8a8e0', '#ef9b4a', '#e0654f'];
    const data = [];
    let placed = 0, tries = 0;
    while (placed < COUNT && tries < COUNT * 10) {
      tries++;
      const ang = rand() * Math.PI * 2;
      const rr = Math.sqrt(rand()) * R * 0.90;
      const x = Math.cos(ang) * rr, z = Math.sin(ang) * rr;
      if (rimFactor(terr, x, z) > 0.90) continue;
      const y = sampleHeight(terr, x, z);
      if (y < this.state.waterLevel + 0.16 || y > 2.9) continue;
      const wf = this.field(this.state.wildflowers, x, z);
      if (rand() > wf * 0.62 + 0.02) continue;
      dummy.position.set(x, y, z);
      dummy.rotation.y = rand() * Math.PI * 2;
      const sc = 0.75 + rand() * 0.7;
      dummy.scale.setScalar(sc);
      dummy.updateMatrix();
      mesh.setMatrixAt(placed, dummy.matrix);
      const c = new THREE.Color(palette[Math.floor(rand() * palette.length)]);
      cols[placed * 3] = c.r; cols[placed * 3 + 1] = c.g; cols[placed * 3 + 2] = c.b;
      bloom[placed] = 1;
      phase[placed] = rand() * Math.PI * 2;
      data.push({ x, z });
      placed++;
    }
    mesh.count = placed;
    mesh.instanceColor = new THREE.InstancedBufferAttribute(cols, 3);
    merged.setAttribute('aBloom', new THREE.InstancedBufferAttribute(bloom, 1));
    merged.setAttribute('aPhase', new THREE.InstancedBufferAttribute(phase, 1));
    this.flowers = mesh;
    this.flowerData = data;
    this.flowerCount = placed;
    this.flowerBloomAttr = merged.getAttribute('aBloom');
    this.group.add(mesh);
  }

  // -----------------------------------------------------------------------
  // REEDS — at the waterline; they drown or re-emerge as the level moves.
  // -----------------------------------------------------------------------
  buildReeds() {
    const COUNT = 190;
    const rand = rng(3391);
    const terr = this.state.terrain;
    const R = terr.radius;
    const geo = new THREE.ConeGeometry(0.026, 0.34, 4, 1, true);
    geo.translate(0, 0.17, 0);

    this.reedUniforms = { uTime: { value: 0 }, uWind: { value: 0.2 } };
    const mat = new THREE.MeshLambertMaterial({ color: 0xffffff, side: THREE.DoubleSide });
    mat.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, this.reedUniforms);
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', `#include <common>
          uniform float uTime, uWind;
          attribute float aPhase;
        `)
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          float h = clamp(position.y / 0.24, 0.0, 1.0);
          float sw = sin(uTime * (1.2 + uWind * 2.0) + aPhase) * (0.03 + uWind * 0.14);
          transformed.x += sw * h * h;
          transformed.z += sw * 0.5 * h * h;
        `);
    };
    mat.customProgramCacheKey = () => 'reeds-v1';

    const mesh = new THREE.InstancedMesh(geo, mat, COUNT);
    const dummy = new THREE.Object3D();
    const cols = new Float32Array(COUNT * 3);
    const phase = new Float32Array(COUNT);
    const data = [];
    let placed = 0, tries = 0;
    while (placed < COUNT && tries < COUNT * 24) {
      tries++;
      const ang = rand() * Math.PI * 2;
      const rr = Math.sqrt(rand()) * R * 0.96;
      const x = Math.cos(ang) * rr, z = Math.sin(ang) * rr;
      const nearLake = Math.hypot((x - 1.5) * 0.95, (z + 0.6) * 1.12);
      const nearRiver = Math.abs(x - riverCurve(z));
      const lakeRim = nearLake > 2.4 && nearLake < 4.4;
      const riverRim = nearRiver > 0.7 && nearRiver < 1.6 && z > 1.0;
      if (!lakeRim && !riverRim) continue;
      if (rimFactor(terr, x, z) > 0.92) continue;
      const y = sampleHeight(terr, x, z);
      if (Math.abs(y - this.state.waterLevel) > 0.34) continue;
      dummy.position.set(x, y - 0.02, z);
      dummy.rotation.y = rand() * Math.PI * 2;
      const sc = 0.6 + rand() * 0.6;
      dummy.scale.set(sc, sc * (0.8 + rand() * 0.6), sc);
      dummy.updateMatrix();
      mesh.setMatrixAt(placed, dummy.matrix);
      const c = new THREE.Color('#7d8f45').offsetHSL(0, 0.05, (rand() - 0.5) * 0.12);
      cols[placed * 3] = c.r; cols[placed * 3 + 1] = c.g; cols[placed * 3 + 2] = c.b;
      phase[placed] = rand() * Math.PI * 2;
      data.push({ x, z, y });
      placed++;
    }
    mesh.count = placed;
    mesh.instanceColor = new THREE.InstancedBufferAttribute(cols, 3);
    geo.setAttribute('aPhase', new THREE.InstancedBufferAttribute(phase, 1));
    this.reeds = mesh;
    this.reedsData = data;
    this.group.add(mesh);
  }

  // -----------------------------------------------------------------------
  // ROCKS — a scattering of boulders to break up the ground
  // -----------------------------------------------------------------------
  buildRocks() {
    const rand = rng(8823);
    const terr = this.state.terrain;
    const R = terr.radius;
    const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.98, flatShading: true, vertexColors: true });
    const group = new THREE.Group();
    for (let i = 0; i < 150; i++) {
      const ang = rand() * Math.PI * 2;
      const rr = Math.sqrt(rand()) * R * 0.95;
      const x = Math.cos(ang) * rr, z = Math.sin(ang) * rr;
      if (rimFactor(terr, x, z) > 0.92) continue;
      const y = sampleHeight(terr, x, z);
      if (y < this.state.waterLevel - 0.2) continue;
      const geo = new THREE.IcosahedronGeometry(0.12 + rand() * 0.32, 0);
      jitterGeo(geo, 0.1, rand);
      geo.scale(1, 0.6 + rand() * 0.4, 1);
      const c = new THREE.Color('#7b7468').offsetHSL(0, 0, (rand() - 0.5) * 0.16);
      addVertexColor(geo, c);
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, y - 0.02, z);
      m.rotation.set(rand() * 3, rand() * 3, rand() * 3);
      m.castShadow = true;
      m.receiveShadow = true;
      group.add(m);
    }
    this.rocks = group;
    this.group.add(group);
  }

  // -----------------------------------------------------------------------
  update(dt, state, sky, elapsed) {
    this.time = elapsed;
    this.grassUniforms.uTime.value = elapsed;
    const windAmt = state.wind + state.storm * 0.75;
    this.grassUniforms.uWind.value = windAmt;
    this.grassUniforms.uSnow.value = clamp((0.3 - state.temp) / 0.2, 0, 1);

    // ---- grass colour: reacts to growth, moisture, fire, season -------------
    if (!this._gcTimer) this._gcTimer = 99;
    this._gcTimer += dt;
    const season = state.season;
    const temp = state.temp;
    const growth = state.growth;
    const moisture = state.soilMoisture;
    const snowAmt = clamp((0.28 - temp) / 0.2, 0, 1);

    // hue/lightness targets by season
    let hue = 0.235, sat = 0.48, light = 0.24;
    if (season === 'spring') { hue = 0.245; sat = 0.52; light = 0.27; }
    if (season === 'summer') { hue = 0.225; sat = 0.52; light = 0.24; }
    if (season === 'autumn') { hue = 0.10; sat = 0.56; light = 0.29; }
    if (season === 'winter') { hue = 0.15; sat = 0.10; light = 0.32; }
    // drought yellows it, lushness deepens it
    hue = lerp(hue, 0.135, clamp(1 - moisture * 1.8, 0, 0.75));
    sat = lerp(sat, 0.52, clamp(1 - moisture * 1.7, 0, 0.6));
    light *= 0.55 + growth * 0.60;
    light = lerp(light, 0.34, snowAmt * 0.6);

    if (this._gcTimer > 0.22) {
      this._gcTimer = 0;
      const attr = this.grass.instanceColor;
      const arr = attr.array;
      const burnField = state.burn;
      const tmp = new THREE.Color();
      for (let i = 0; i < this.grassCount; i++) {
        const d = this.grassData[i];
        const gv = this.field(state.grass, d.x, d.z);
        const burn = this.field(burnField, d.x, d.z);
        tmp.setHSL(hue + (d.gSeed - 0.5) * 0.025, sat, light + gv * 0.07 + (d.gSeed - 0.5) * 0.045);
        if (snowAmt > 0.05) tmp.lerp(new THREE.Color('#eef3f7'), snowAmt * 0.7);
        if (burn > 0.02) tmp.lerp(new THREE.Color('#2a211a'), burn * 0.9);
        // grass shortens with low growth: scale the Y through the instance matrix
        arr[i * 3] = tmp.r; arr[i * 3 + 1] = tmp.g; arr[i * 3 + 2] = tmp.b;
      }
      attr.needsUpdate = true;
    }

    // ---- grass height follows the growth field ----------------------------
    this.grassUniforms.uGrow.value = lerp(this.grassUniforms.uGrow.value, clamp(growth, 0, 1), Math.min(1, dt * 1.5));

    // ---- trees: seasonal colour, foliage volume, sway, snow, char --------
    const tU = this.treeUniforms;
    tU.uTime.value = elapsed;
    tU.uWind.value = windAmt;
    tU.uSnow.value = snowAmt;
    const leafHue = season === 'spring' ? 0.265 : season === 'summer' ? 0.275 : season === 'autumn' ? 0.075 : 0.30;
    const leafSat = season === 'autumn' ? 0.68 : (season === 'winter' ? 0.16 : 0.50);
    const leafLight = season === 'winter' ? 0.22 : 0.19;
    tU.uLeafHue.value = lerp(tU.uLeafHue.value, leafHue, Math.min(1, dt * 1.2));
    tU.uLeafSat.value = lerp(tU.uLeafSat.value, leafSat, Math.min(1, dt * 1.2));
    tU.uLeafLight.value = lerp(tU.uLeafLight.value, leafLight, Math.min(1, dt * 1.2));
    // measured tree burn: sample the burn field at a few spots for a global char value
    if (!this._charTimer) this._charTimer = 99;
    this._charTimer += dt;
    if (this._charTimer > 0.5) {
      this._charTimer = 0;
      let sum = 0, cnt = 0;
      for (const sp of this.treeSpots) { sum += this.field(state.burn, sp.x, sp.z); cnt++; }
      this._charAvg = cnt ? sum / cnt : 0;
    }
    tU.uChar.value = lerp(tU.uChar.value, clamp((this._charAvg || 0) * 1.2, 0, 0.92), Math.min(1, dt * 2));
    const foliageTarget = clamp(0.04 + clamp(growth, 0, 1) * 1.02, 0.0, 1.06) * (1 - snowAmt * 0.18);
    tU.uFoliage.value = lerp(tU.uFoliage.value, foliageTarget, Math.min(1, dt * 1.4));

    // ---- flowers: sway gently; bloom is baked into instance scale ---------
    this.flowerUniforms.uWind.value = windAmt;
    this.flowerUniforms.uTime.value = elapsed;

    // ---- reeds: colour shifts and they are clipped by rising water --------
    this.reedUniforms.uTime.value = elapsed;
    this.reedUniforms.uWind.value = windAmt;

    // ---- flowers: bloom swells and fades with the wildflower field --------
    if (!this._ftTimer) this._ftTimer = 99;
    this._ftTimer += dt;
    if (this._ftTimer > 0.3) {
      this._ftTimer = 0;
      const arr = this.flowerBloomAttr.array;
      for (let i = 0; i < this.flowerCount; i++) {
        const d = this.flowerData[i];
        const wf = this.field(state.wildflowers, d.x, d.z);
        const burn = this.field(state.burn, d.x, d.z);
        arr[i] = clamp(wf * 1.6, 0, 1.1) * (1 - burn);
      }
      this.flowerBloomAttr.needsUpdate = true;
      this.flowerUniforms.uGrow.value = clamp(0.55 + state.growth * 0.7, 0, 1.2);
    }
    this.flowerUniforms.uTime.value = elapsed;
    this.flowerUniforms.uWind.value = windAmt;
  }
}

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------
function addVertexColor(geo, color) {
  const n = geo.attributes.position.count;
  const arr = new Float32Array(n * 3);
  const c = color.clone();
  for (let i = 0; i < n; i++) {
    arr[i * 3] = c.r; arr[i * 3 + 1] = c.g; arr[i * 3 + 2] = c.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return geo;
}

function jitterGeo(geo, amount, rand) {
  const p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) {
    p.setXYZ(i,
      p.getX(i) + (rand() - 0.5) * amount,
      p.getY(i) + (rand() - 0.5) * amount,
      p.getZ(i) + (rand() - 0.5) * amount
    );
  }
  p.needsUpdate = true;
  geo.computeVertexNormals();
  return geo;
}

function mergeTreeParts(parts) {
  // merge geometries into one, with aFoliage + aPhase + baked colour attrs
  let total = 0;
  const prepared = parts.map(pt => {
    let g = pt.geo.index ? pt.geo.toNonIndexed() : pt.geo;
    total += g.attributes.position.count;
    return { g, color: pt.color, foliage: pt.foliage };
  });
  const pos = new Float32Array(total * 3);
  const nrm = new Float32Array(total * 3);
  const fol = new Float32Array(total);
  const col = new Float32Array(total * 3);
  let off = 0;
  for (const p of prepared) {
    const c = p.g.attributes.position.count;
    pos.set(p.g.attributes.position.array, off * 3);
    if (p.g.attributes.normal) nrm.set(p.g.attributes.normal.array, off * 3);
    for (let i = 0; i < c; i++) {
      fol[off + i] = p.foliage;
      col[(off + i) * 3] = p.color.r;
      col[(off + i) * 3 + 1] = p.color.g;
      col[(off + i) * 3 + 2] = p.color.b;
    }
    off += c;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  out.setAttribute('color', new THREE.BufferAttribute(col, 3));
  out.setAttribute('aFoliage', new THREE.BufferAttribute(fol, 1));
  out.setAttribute('aPhase', new THREE.BufferAttribute(new Float32Array(total), 1));
  out.computeBoundingSphere();
  return out;
}

function mergeGeos(geos) {
  // minimal non-indexed merge
  const nonIndexed = geos.map(g => g.index ? g.toNonIndexed() : g);
  let total = 0;
  for (const g of nonIndexed) total += g.attributes.position.count;
  const pos = new Float32Array(total * 3);
  const nrm = new Float32Array(total * 3);
  let off = 0;
  for (const g of nonIndexed) {
    const p = g.attributes.position;
    pos.set(p.array, off * 3);
    if (g.attributes.normal) nrm.set(g.attributes.normal.array, off * 3);
    off += p.count;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  return out;
}
