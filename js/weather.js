// Weather: rain streaks, snow, drifting clouds, ground mist, embers and wildfire.
// Every effect is driven by the simulation state (not a decorative loop).
import * as THREE from '../vendor/three.module.min.js';
import { sampleHeight, WORLD_SIZE } from './world.js';

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const lerp = (a, b, t) => a + (b - a) * t;

function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

export class Weather {
  constructor(scene, state) {
    this.state = state;
    this.group = new THREE.Group();
    scene.add(this.group);
    this.rand = rng(5511);
    this.buildRain();
    this.buildSnow();
    this.buildClouds();
    this.buildMist();
    this.buildWildfire();
    this.buildEmbers();
  }

  // ---------------------------------------------------------------------
  buildRain() {
    const COUNT = 3400;
    const pos = new Float32Array(COUNT * 3);
    const speed = new Float32Array(COUNT);
    const len = new Float32Array(COUNT);
    for (let i = 0; i < COUNT; i++) {
      const r = Math.sqrt(this.rand()) * 11.5;
      const a = this.rand() * Math.PI * 2;
      pos[i * 3] = Math.cos(a) * r;
      pos[i * 3 + 1] = this.rand() * 16;
      pos[i * 3 + 2] = Math.sin(a) * r;
      speed[i] = 7 + this.rand() * 9;
      len[i] = 0.35 + this.rand() * 0.55;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('aSpeed', new THREE.BufferAttribute(speed, 1));
    geo.setAttribute('aLen', new THREE.BufferAttribute(len, 1));

    this.rainUniforms = {
      uTime: { value: 0 },
      uIntensity: { value: 0 },
      uWind: { value: 0 },
      uOrigin: { value: new THREE.Vector3(0, 0, 0) },
    };

    const mat = new THREE.ShaderMaterial({
      uniforms: this.rainUniforms,
      transparent: true,
      depthWrite: false,
      blending: THREE.NormalBlending,
      vertexShader: /* glsl */`
        precision highp float;
        attribute float aSpeed;
        attribute float aLen;
        uniform float uTime, uIntensity, uWind;
        varying float vAlpha;
        varying float vLen;
        void main() {
          vec3 p = position;
          // wrap vertically, falling
          float fall = mod(p.y - uTime * aSpeed, 16.0);
          p.y = fall;
          // wind shear grows with fall distance
          p.x += uWind * (16.0 - fall) * 0.16 + sin(uTime * 1.3 + p.x) * uWind * 0.2;
          p.z += uWind * (16.0 - fall) * 0.05;
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          gl_Position = projectionMatrix * mv;
          gl_PointSize = clamp(1.5 * (150.0 / -mv.z), 0.7, 3.0);
          // hide drops below the terrain-ish baseline and outside the island
          float r = length(p.xz);
          float vis = smoothstep(12.0, 9.0, r) * smoothstep(0.5, 2.0, p.y);
          vAlpha = uIntensity * vis;
          vLen = aLen;
        }
      `,
      fragmentShader: /* glsl */`
        precision highp float;
        varying float vAlpha;
        varying float vLen;
        void main() {
          if (vAlpha <= 0.01) discard;
          vec2 c = gl_PointCoord - 0.5;
          // vertical streak
          float streak = smoothstep(0.5, 0.0, abs(c.x) * 6.0) * smoothstep(0.5, 0.1, abs(c.y));
          gl_FragColor = vec4(0.80, 0.89, 0.98, streak * vAlpha * 0.40);
        }
      `,
    });
    const points = new THREE.Points(geo, mat);
    points.frustumCulled = false;
    points.renderOrder = 20;
    this.rain = points;
    this.group.add(points);
  }

  // ---------------------------------------------------------------------
  buildSnow() {
    const COUNT = 1400;
    const pos = new Float32Array(COUNT * 3);
    const phase = new Float32Array(COUNT);
    for (let i = 0; i < COUNT; i++) {
      const r = Math.sqrt(this.rand()) * 11.5;
      const a = this.rand() * Math.PI * 2;
      pos[i * 3] = Math.cos(a) * r;
      pos[i * 3 + 1] = this.rand() * 15;
      pos[i * 3 + 2] = Math.sin(a) * r;
      phase[i] = this.rand() * 20;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('aPhase', new THREE.BufferAttribute(phase, 1));

    this.snowUniforms = {
      uTime: { value: 0 },
      uIntensity: { value: 0 },
      uWind: { value: 0 },
    };
    const mat = new THREE.ShaderMaterial({
      uniforms: this.snowUniforms,
      transparent: true,
      depthWrite: false,
      vertexShader: /* glsl */`
        precision highp float;
        attribute float aPhase;
        uniform float uTime, uIntensity, uWind;
        varying float vAlpha;
        varying float vSize;
        void main() {
          vec3 p = position;
          float fall = mod(p.y - uTime * (0.7 + fract(aPhase) * 0.6), 15.0);
          p.y = fall;
          p.x += sin(uTime * 0.7 + aPhase) * 0.5 + uWind * (15.0 - fall) * 0.06;
          p.z += cos(uTime * 0.55 + aPhase * 1.3) * 0.45;
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          gl_Position = projectionMatrix * mv;
          float r = length(p.xz);
          float vis = smoothstep(12.0, 9.0, r) * smoothstep(0.3, 1.6, p.y);
          vAlpha = uIntensity * vis;
          vSize = 1.0 + fract(aPhase * 3.1) * 1.3;
          gl_PointSize = clamp(vSize * (70.0 / -mv.z), 0.6, 4.2);
        }
      `,
      fragmentShader: /* glsl */`
        precision highp float;
        varying float vAlpha;
        void main() {
          if (vAlpha <= 0.01) discard;
          float d = length(gl_PointCoord - 0.5);
          float a = smoothstep(0.5, 0.08, d);
          gl_FragColor = vec4(0.95, 0.97, 1.0, a * vAlpha * 0.85);
        }
      `,
    });
    const points = new THREE.Points(geo, mat);
    points.frustumCulled = false;
    points.renderOrder = 20;
    this.snow = points;
    this.group.add(points);
  }

  // ---------------------------------------------------------------------
  buildClouds() {
    this.clouds = [];
    const rand = this.rand;
    const cloudMat = new THREE.MeshStandardMaterial({
      color: 0xffffff, roughness: 1, metalness: 0,
      transparent: true, opacity: 0.55, flatShading: true, fog: true,
      depthWrite: false,
    });

    for (let i = 0; i < 11; i++) {
      const g = new THREE.Group();
      const puffs = 4 + Math.floor(rand() * 4);
      for (let k = 0; k < puffs; k++) {
        const r = 0.24 + rand() * 0.34;
        const geo = new THREE.IcosahedronGeometry(r, 1);
        const m = new THREE.Mesh(geo, cloudMat);
        m.position.set((k - puffs / 2) * 0.44 + (rand() - 0.5) * 0.26,
                       (rand() - 0.5) * 0.22, (rand() - 0.5) * 0.42);
        m.scale.set(1, 0.72 + rand() * 0.2, 1);
        g.add(m);
      }
      const a = rand() * Math.PI * 2;
      const r = 17 + rand() * 9;
      g.position.set(Math.cos(a) * r, 10.5 + rand() * 4.5, Math.sin(a) * r);
      g.userData = {
        ang: a, rad: r, speed: 0.02 + rand() * 0.02, baseY: g.position.y,
        phase: rand() * 10, baseScale: 0.8 + rand() * 0.7,
      };
      g.scale.setScalar(g.userData.baseScale);
      g.visible = false;
      this.group.add(g);
      this.clouds.push(g);
    }
  }

  // ---------------------------------------------------------------------
  buildMist() {
    const COUNT = 16;
    const tex = makeMistTexture();
    this.mist = [];
    for (let i = 0; i < COUNT; i++) {
      const mat = new THREE.SpriteMaterial({
        map: tex, color: 0xdfe8f0, transparent: true, opacity: 0,
        depthWrite: false, blending: THREE.NormalBlending,
      });
      const s = new THREE.Sprite(mat);
      const a = this.rand() * Math.PI * 2;
      const r = 2 + this.rand() * 7;
      s.position.set(Math.cos(a) * r, 0.3 + this.rand() * 0.8, Math.sin(a) * r);
      const sc = 2.5 + this.rand() * 3;
      s.scale.set(sc, sc * 0.5, 1);
      this.mist.push({ s, a, r, phase: this.rand() * 10, speed: 0.01 + this.rand() * 0.02 });
      this.group.add(s);
    }
  }

  // ---------------------------------------------------------------------
  buildWildfire() {
    // Ember/smoke particles anchored to the burn front, plus glowing tongues
    const COUNT = 500;
    const pos = new Float32Array(COUNT * 3);
    const seed = new Float32Array(COUNT);
    for (let i = 0; i < COUNT; i++) {
      pos[i * 3] = (this.rand() - 0.5) * 16;
      pos[i * 3 + 1] = 0;
      pos[i * 3 + 2] = (this.rand() - 0.5) * 16;
      seed[i] = this.rand();
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
    this.fireUniforms = {
      uTime: { value: 0 },
      uIntensity: { value: 0 },
      uSiteA: { value: new THREE.Vector3(0, 0, 0) },
      uSiteB: { value: new THREE.Vector3(0, 0, 0) },
    };
    const mat = new THREE.ShaderMaterial({
      uniforms: this.fireUniforms,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexShader: /* glsl */`
        precision highp float;
        attribute float aSeed;
        uniform float uTime, uIntensity;
        uniform vec3 uSiteA, uSiteB;
        varying float vLife;
        varying float vSeed;
        void main() {
          float life = fract(uTime * (0.35 + aSeed * 0.4) + aSeed);
          vLife = life; vSeed = aSeed;
          vec3 base = mix(uSiteA, uSiteB, step(0.5, aSeed));
          vec3 p = base;
          p.x += sin(uTime * 2.0 + aSeed * 30.0) * 0.5 * life;
          p.z += cos(uTime * 1.7 + aSeed * 24.0) * 0.5 * life;
          p.y += life * (2.2 + aSeed * 2.0);
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          gl_Position = projectionMatrix * mv;
          gl_PointSize = (6.0 + aSeed * 10.0) * (1.0 - life * 0.6) * (200.0 / -mv.z);
        }
      `,
      fragmentShader: /* glsl */`
        precision highp float;
        uniform float uIntensity;
        varying float vLife;
        varying float vSeed;
        void main() {
          if (uIntensity < 0.01) discard;
          float d = length(gl_PointCoord - 0.5);
          float a = smoothstep(0.5, 0.0, d);
          vec3 hot = mix(vec3(1.0, 0.35, 0.06), vec3(1.0, 0.85, 0.45), pow(1.0 - vLife, 2.0));
          vec3 smoke = vec3(0.25, 0.22, 0.20);
          vec3 col = mix(hot, smoke, smoothstep(0.2, 0.95, vLife));
          float alpha = a * uIntensity * (1.0 - vLife) * smoothstep(0.0, 0.1, vLife);
          gl_FragColor = vec4(col, alpha * 0.85);
        }
      `,
    });
    const points = new THREE.Points(geo, mat);
    points.frustumCulled = false;
    points.renderOrder = 22;
    this.fire = points;
    this.group.add(points);

    // firelight
    this.fireLight = new THREE.PointLight(0xff7a2a, 0, 12, 2);
    this.group.add(this.fireLight);

    // scorch decals on the ground that fade as the burn field recovers
    const decalMat = new THREE.MeshBasicMaterial({
      color: 0x1a1310, transparent: true, opacity: 0, depthWrite: false,
    });
    this.scorchDecals = new THREE.Group();
    for (let i = 0; i < 34; i++) {
      const geo = new THREE.CircleGeometry(0.5 + this.rand() * 0.9, 7);
      geo.rotateX(-Math.PI / 2);
      const m = new THREE.Mesh(geo, decalMat.clone());
      const a = this.rand() * Math.PI * 2;
      const r = this.rand() * 7;
      m.position.set(Math.cos(a) * r, 0, Math.sin(a) * r);
      m.rotation.y = this.rand() * 6;
      m.scale.set(1, 1, 0.7 + this.rand() * 0.6);
      m.renderOrder = 3;
      this.scorchDecals.add(m);
    }
    this.group.add(this.scorchDecals);
  }

  buildEmbers() {}

  // ---------------------------------------------------------------------
  update(dt, state, sky, elapsed) {
    const stormy = state.storm;
    const rain = Math.max(state.rain, stormy);
    const wind = state.wind + stormy * 0.7;
    const isNight = sky.night > 0.4;

    // ---- rain -----------------------------------------------------------
    const rainIntensity = clamp((rain - 0.34) / 0.62, 0, 1);
    this.rainUniforms.uTime.value = elapsed;
    this.rainUniforms.uIntensity.value = rainIntensity;
    this.rainUniforms.uWind.value = wind * 1.6;
    this.rain.visible = rainIntensity > 0.02;

    // ---- snow -----------------------------------------------------------
    const snowIntensity = clamp((0.26 - state.temp) / 0.16, 0, 1) * clamp((rain - 0.18) * 1.3, 0, 0.85);
    this.snowUniforms.uTime.value = elapsed;
    this.snowUniforms.uIntensity.value = snowIntensity;
    this.snowUniforms.uWind.value = wind * 2.0;
    this.snow.visible = snowIntensity > 0.02;

    // ---- clouds ---------------------------------------------------------
    const cloudiness = clamp(0.28 + rain * 0.85 + stormy * 0.35, 0, 1);
    const visibleClouds = Math.round(cloudiness * this.clouds.length);
    for (let i = 0; i < this.clouds.length; i++) {
      const c = this.clouds[i];
      const vis = i < visibleClouds;
      c.visible = vis;
      if (!vis) continue;
      const u = c.userData;
      u.ang += dt * u.speed * (0.4 + wind * 2.4);
      c.position.x = Math.cos(u.ang) * u.rad;
      c.position.z = Math.sin(u.ang) * u.rad;
      c.position.y = u.baseY + Math.sin(elapsed * 0.4 + u.phase) * 0.25 - stormy * 1.2;
      c.rotation.y = u.ang * 0.5;
      const sc = u.baseScale * (1 + stormy * 0.35);
      c.scale.setScalar(sc);
      // colour by light + storm
      const col = 0.92 - stormy * 0.42 - rain * 0.10;
      for (const m of c.children) {
        m.material.color.setRGB(col * (0.95 + 0.05 * Math.sin(u.phase)), col * 0.98, col * 1.02);
        m.material.opacity = 0.22 + 0.46 * cloudiness;
      }
    }

    // ---- mist -----------------------------------------------------------
    const mistAmt = clamp(rain * 0.55 + (state.time < 9 && state.time > 4.5 ? 0.30 : 0) + 0.05, 0, 0.55)
                  * (1 - stormy * 0.3);
    for (const m of this.mist) {
      m.a += dt * m.speed * (0.5 + wind);
      m.s.position.x = Math.cos(m.a) * m.r;
      m.s.position.z = Math.sin(m.a) * m.r;
      m.s.position.y = state.waterLevel + 0.35 + Math.sin(elapsed * 0.3 + m.phase) * 0.3;
      const d = Math.hypot(m.s.position.x, m.s.position.z);
      const fade = clamp(1 - (d - 3) / 7, 0.1, 1);
      m.s.material.opacity = mistAmt * 0.13 * fade;
      m.s.material.color.copy(sky.uniforms.uHorizon.value).lerp(new THREE.Color(0xffffff), 0.35);
    }

    // ---- wildfire -------------------------------------------------------
    const fireAmt = clamp(state.fireActive, 0, 1);
    this.fire.visible = fireAmt > 0.02;
    this.fireUniforms.uTime.value = elapsed;
    this.fireUniforms.uIntensity.value = fireAmt;
    if (fireAmt > 0.02) {
      // pick two active burn sites from the burn field
      const site = this.hotSpot(state);
      this.fireUniforms.uSiteA.value.copy(site.a);
      this.fireUniforms.uSiteB.value.copy(site.b);
      this.fireLight.position.set(site.a.x, site.a.y + 1.2, site.a.z);
      this.fireLight.intensity = fireAmt * (5 + Math.sin(elapsed * 9) * 1.5);
      this.fireLight.distance = 10 + fireAmt * 8;
    } else {
      this.fireLight.intensity = 0;
    }

    // scorch decals: opacity follows the global scorch memory
    const scorch = state.scorched;
    const decalOp = clamp(scorch * 1.5, 0, 0.55);
    for (const d of this.scorchDecals.children) {
      d.material.opacity = decalOp;
      d.visible = decalOp > 0.01;
    }

    // camera-facing lightning flash handled by sky
  }

  hotSpot(state) {
    // find the densest burn area, cheaply, by sampling the burn field
    const n = state.terrain.n;
    let best = -1, bestIdx = 0;
    for (let k = 0; k < 900; k++) {
      const idx = ((k * 7919) % (n * n));
      const v = state.burn[idx];
      if (v > best) { best = v; bestIdx = idx; }
    }
    const i = bestIdx % n, j = Math.floor(bestIdx / n);
    const half = WORLD_SIZE / 2;
    const x = (i / (n - 1) * 2 - 1) * half;
    const z = (j / (n - 1) * 2 - 1) * half;
    const y = state.terrain.heights[bestIdx];
    const a = new THREE.Vector3(x, Math.max(0.1, y), z);
    const b = new THREE.Vector3(x + 1.6, Math.max(0.1, sampleHeight(state.terrain, x + 1.6, z + 0.5)), z + 0.5);
    return { a, b };
  }
}

function makeMistTexture() {
  const size = 128;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, 'rgba(255,255,255,0.55)');
  g.addColorStop(0.5, 'rgba(255,255,255,0.18)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  // break up the blob
  for (let i = 0; i < 90; i++) {
    const x = Math.random() * size, y = Math.random() * size;
    const r = 6 + Math.random() * 22;
    const rg = ctx.createRadialGradient(x, y, 0, x, y, r);
    rg.addColorStop(0, 'rgba(255,255,255,0.10)');
    rg.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = rg;
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
  }
  return new THREE.CanvasTexture(c);
}
