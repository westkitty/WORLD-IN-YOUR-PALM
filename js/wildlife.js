// Wildlife: birds, fish, deer, fireflies, butterflies, a heron and a few
// fireflies-worth of small details. Populations and behaviours are driven by
// the live ecosystem state, not scripted loops.
import * as THREE from '../vendor/three.module.min.js';
import { sampleHeight, riverCurve } from './world.js';

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const lerp = (a, b, t) => a + (b - a) * t;
const smoothstep = (e0, e1, x) => { const t = clamp((x - e0) / (e1 - e0), 0, 1); return t * t * (3 - 2 * t); };

function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

export class Wildlife {
  constructor(scene, state) {
    this.state = state;
    this.group = new THREE.Group();
    scene.add(this.group);
    this.rand = rng(7719);
    this.time = 0;
    this.birdFlock = [];
    this.fishPool = [];
    this.deer = [];
    this.fireflies = [];
    this.butterflies = [];
    this.lastBirdSpawn = 0;

    this.discoveryHooks = [];   // {x,y,z,id,text} points that reward inspection
    this.buildBirds();
    this.buildFish();
    this.buildDeer();
    this.buildFireflies();
    this.buildButterflies();
    this.buildHeron();
    this.buildLilyPads();
  }

  // ---------------------------------------------------------------------
  buildBirds() {
    const N = 14;
    const bodyGeo = new THREE.SphereGeometry(0.042, 6, 4);
    bodyGeo.scale(1, 0.85, 1.9);
    const bodyMat = new THREE.MeshStandardMaterial({ color: '#7a8190', roughness: 0.85, flatShading: true });
    const wingGeo = new THREE.BufferGeometry();
    // simple swept wing triangle pair
    const verts = new Float32Array([
      0, 0, 0.05,   0.30, 0.02, -0.02,   0, 0, -0.09,
    ]);
    wingGeo.setAttribute('position', new THREE.BufferAttribute(verts, 3));
    wingGeo.computeVertexNormals();
    const wingMat = new THREE.MeshStandardMaterial({ color: '#6a7080', roughness: 0.85, side: THREE.DoubleSide, flatShading: true });

    for (let i = 0; i < N; i++) {
      const bird = new THREE.Group();
      const body = new THREE.Mesh(bodyGeo, bodyMat);
      body.castShadow = true;
      bird.add(body);
      const wl = new THREE.Mesh(wingGeo, wingMat);
      const wr = new THREE.Mesh(wingGeo, wingMat);
      wr.scale.x = -1;
      wl.castShadow = wr.castShadow = true;
      bird.add(wl); bird.add(wr);
      // head
      const head = new THREE.Mesh(new THREE.SphereGeometry(0.026, 5, 4), bodyMat);
      head.position.set(0, 0.02, 0.1);
      bird.add(head);

      // ground shadow blob
      const shadow = new THREE.Mesh(
        new THREE.CircleGeometry(0.075, 8),
        new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.22, depthWrite: false })
      );
      shadow.rotation.x = -Math.PI / 2;
      shadow.position.y = 0.02;

      bird.scale.setScalar(0.40 + this.rand() * 0.12);
      const obj = new THREE.Group();
      obj.add(bird);
      obj.add(shadow);
      obj.visible = false;
      this.group.add(obj);

      this.birdFlock.push({
        root: obj, bird, wl, wr, shadow,
        angle: this.rand() * Math.PI * 2,
        radius: 2.2 + this.rand() * 3.5,
        height: 3.0 + this.rand() * 2.4,
        speed: 0.16 + this.rand() * 0.22,
        flapPhase: this.rand() * 10,
        bobPhase: this.rand() * 10,
        active: false,
        target: this.rand(),
      });
    }
  }

  // ---------------------------------------------------------------------
  buildFish() {
    // Fish swim as a few instanced shapes just under the lake surface,
    // and leap when the water is calm and warm.
    const N = 10;
    const geo = new THREE.SphereGeometry(0.07, 6, 4);
    geo.scale(1, 0.7, 2.0);
    const mat = new THREE.MeshStandardMaterial({ color: '#c07c3a', roughness: 0.5, metalness: 0.25, flatShading: true });
    for (let i = 0; i < N; i++) {
      const tail = new THREE.Mesh(new THREE.ConeGeometry(0.05, 0.10, 4), mat);
      tail.rotation.z = Math.PI / 2;
      tail.position.x = -0.16;
      const g = new THREE.Group();
      const body = new THREE.Mesh(geo, mat);
      g.add(body); g.add(tail);
      g.visible = false;
      this.group.add(g);
      this.fishPool.push({
        obj: g, tail,
        angle: this.rand() * Math.PI * 2,
        radius: 0.8 + this.rand() * 2.2,
        speed: 0.3 + this.rand() * 0.5,
        phase: this.rand() * 10,
        active: false,
        leap: 0, leapTimer: 4 + this.rand() * 10,
      });
    }
  }

  // ---------------------------------------------------------------------
  buildDeer() {
    const bodyMat = new THREE.MeshStandardMaterial({ color: '#8a6238', roughness: 0.9, flatShading: true });
    const darkMat = new THREE.MeshStandardMaterial({ color: '#5c4226', roughness: 0.95, flatShading: true });
    const N = 4;

    for (let i = 0; i < N; i++) {
      const deer = new THREE.Group();
      // body
      const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.16, 0.34, 4, 8), bodyMat);
      body.rotation.z = Math.PI / 2;
      body.position.y = 0.52;
      body.castShadow = true;
      deer.add(body);
      // neck + head
      const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.09, 0.30, 6), bodyMat);
      neck.position.set(0.25, 0.70, 0);
      neck.rotation.z = -0.45;
      deer.add(neck);
      const head = new THREE.Mesh(new THREE.SphereGeometry(0.10, 7, 6), bodyMat);
      head.scale.set(1.4, 0.9, 0.9);
      head.position.set(0.38, 0.84, 0);
      head.castShadow = true;
      deer.add(head);
      // ears
      for (const s of [-1, 1]) {
        const ear = new THREE.Mesh(new THREE.ConeGeometry(0.035, 0.13, 4), darkMat);
        ear.position.set(0.34, 0.94, 0.08 * s);
        ear.rotation.set(0.4 * s, 0, -0.3);
        deer.add(ear);
      }
      // antlers for one male
      if (i === 0) {
        for (const s of [-1, 1]) {
          const a1 = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.018, 0.26, 4), darkMat);
          a1.position.set(0.33, 1.02, 0.06 * s);
          a1.rotation.set(0.25 * s, 0, 0.25);
          deer.add(a1);
          const a2 = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.012, 0.15, 4), darkMat);
          a2.position.set(0.35, 1.14, 0.11 * s);
          a2.rotation.set(0.8 * s, 0, 0.4);
          deer.add(a2);
        }
      }
      // legs
      const legs = [];
      for (let k = 0; k < 4; k++) {
        const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.022, 0.42, 4), darkMat);
        const lx = (k < 2 ? 0.20 : -0.20);
        const lz = (k % 2 ? 0.10 : -0.10);
        leg.position.set(lx, 0.21, lz);
        leg.castShadow = true;
        leg.userData.baseX = lx;
        leg.userData.baseZ = lz;
        deer.add(leg);
        legs.push(leg);
      }
      // white tail
      const tail = new THREE.Mesh(new THREE.ConeGeometry(0.05, 0.12, 4), new THREE.MeshStandardMaterial({ color: '#e8e0d0', roughness: 0.9 }));
      tail.position.set(-0.28, 0.60, 0);
      tail.rotation.z = Math.PI * 0.6;
      deer.add(tail);

      deer.visible = false;
      this.group.add(deer);

      this.deer.push({
        obj: deer, legs, head, neck,
        angle: this.rand() * Math.PI * 2,
        radius: 2.0 + this.rand() * 3.0,
        speed: 0.04 + this.rand() * 0.05,
        walkPhase: this.rand() * 10,
        grazeTimer: this.rand() * 6,
        grazing: false,
        active: false,
        scale: 0.9 + this.rand() * 0.3,
      });
    }
  }

  // ---------------------------------------------------------------------
  buildFireflies() {
    const N = 90;
    const geo = new THREE.SphereGeometry(0.028, 5, 4);
    const mat = new THREE.MeshBasicMaterial({ color: '#ffe58a', transparent: true, opacity: 0.95 });
    const glowTex = makeGlowTexture();
    const spriteMat = new THREE.SpriteMaterial({
      map: glowTex, color: '#ffd76a', transparent: true, opacity: 0.75,
      blending: THREE.AdditiveBlending, depthWrite: false,
    });
    for (let i = 0; i < N; i++) {
      const g = new THREE.Group();
      const dot = new THREE.Mesh(geo, mat);
      g.add(dot);
      const halo = new THREE.Sprite(spriteMat.clone());
      halo.scale.setScalar(0.30);
      g.add(halo);
      g.visible = false;
      this.group.add(g);
      this.fireflies.push({
        obj: g, halo, dot,
        base: new THREE.Vector3(
          -6 + this.rand() * 12,
          0.6 + this.rand() * 1.6,
          -5 + this.rand() * 11
        ),
        phase: this.rand() * 10,
        speed: 0.3 + this.rand() * 0.7,
        blink: this.rand() * 10,
      });
    }
  }

  // ---------------------------------------------------------------------
  buildButterflies() {
    const N = 12;
    const wingGeo = new THREE.CircleGeometry(0.055, 5);
    wingGeo.translate(0.05, 0, 0);
    const colors = ['#f0d060', '#e88a5a', '#d8c8e8', '#f0a0b0'];
    for (let i = 0; i < N; i++) {
      const g = new THREE.Group();
      const mat = new THREE.MeshBasicMaterial({ color: colors[i % colors.length], side: THREE.DoubleSide, transparent: true, opacity: 0.92 });
      const wl = new THREE.Mesh(wingGeo, mat);
      const wr = new THREE.Mesh(wingGeo, mat);
      wr.scale.x = -1;
      wl.rotation.x = -Math.PI / 2 + 0.2;
      wr.rotation.x = -Math.PI / 2 + 0.2;
      g.add(wl); g.add(wr);
      g.visible = false;
      this.group.add(g);
      this.butterflies.push({
        obj: g, wl, wr,
        angle: this.rand() * Math.PI * 2,
        radius: 1.5 + this.rand() * 3.5,
        height: 0.7 + this.rand() * 1.4,
        phase: this.rand() * 10,
        speed: 0.25 + this.rand() * 0.35,
        active: false,
        center: new THREE.Vector3(-3 + this.rand() * 6, 0, -2 + this.rand() * 6),
      });
    }
  }

  // ---------------------------------------------------------------------
  buildHeron() {
    // A single heron that appears at the lake edge in calm conditions.
    const g = new THREE.Group();
    const white = new THREE.MeshStandardMaterial({ color: '#e8e4d8', roughness: 0.85, flatShading: true });
    const grey = new THREE.MeshStandardMaterial({ color: '#8a8f94', roughness: 0.9, flatShading: true });
    const body = new THREE.Mesh(new THREE.SphereGeometry(0.13, 7, 6), white);
    body.scale.set(1.5, 1, 0.9);
    body.position.y = 0.62;
    g.add(body);
    const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.035, 0.45, 5), white);
    neck.position.set(0.16, 0.90, 0);
    neck.rotation.z = -0.18;
    g.add(neck);
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.05, 6, 5), white);
    head.position.set(0.20, 1.12, 0);
    g.add(head);
    const beak = new THREE.Mesh(new THREE.ConeGeometry(0.018, 0.18, 4), new THREE.MeshStandardMaterial({ color: '#d8a030' }));
    beak.position.set(0.33, 1.10, 0);
    beak.rotation.z = -Math.PI / 2;
    g.add(beak);
    const legs = [];
    for (const s of [-1, 1]) {
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.46, 4), grey);
      leg.position.set(0.02, 0.23, 0.06 * s);
      g.add(leg); legs.push(leg);
    }
    g.visible = false;
    this.group.add(g);
    this.heron = { obj: g, head, neck, beak, phase: 0, strike: 0, resting: 0 };

    // lily pads on the lake
    const padGeo = new THREE.CircleGeometry(0.10, 12);
    padGeo.rotateX(-Math.PI / 2);
    const padMat = new THREE.MeshStandardMaterial({ color: '#3c6330', roughness: 0.9, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2 });
    const pads = new THREE.Group();
    for (let i = 0; i < 14; i++) {
      const a = this.rand() * Math.PI * 2;
      const r = this.rand() * 1.7;
      const p = new THREE.Mesh(padGeo, padMat);
      p.position.set(1.5 + Math.cos(a) * r, 0.02, -0.6 + Math.sin(a) * r);
      p.scale.setScalar(0.65 + this.rand() * 0.5);
      p.rotation.y = this.rand() * 6;
      pads.add(p);
    }
    this.lilyPadBaseY = 0.02;
    this.lilyPads = pads;
    this.group.add(pads);
  }

  buildLilyPads() {}

  // ---------------------------------------------------------------------
  update(dt, state, elapsed) {
    this.time = elapsed;
    const dayNight = state.time;
    const isDay = dayNight > 5.5 && dayNight < 19.5;
    const isNight = !isDay;
    const calm = 1 - state.storm * 1.2 - state.rain * 0.45;
    const windAmt = state.wind + state.storm;

    // -------- BIRDS ------------------------------------------------------
    const birdCount = Math.round(state.birds * this.birdFlock.length);
    for (let i = 0; i < this.birdFlock.length; i++) {
      const b = this.birdFlock[i];
      const active = i < birdCount && isDay && state.storm < 0.75;
      if (active !== b.active) {
        b.active = active;
        b.root.visible = active;
      }
      if (!active) continue;

      b.angle += dt * b.speed * (1 + windAmt * 0.8) * (state.storm > 0.35 ? 2.2 : 1);
      const r = b.radius + Math.sin(elapsed * 0.3 + b.bobPhase) * 0.6;
      const px = Math.cos(b.angle) * r;
      const pz = Math.sin(b.angle) * r * 0.85;
      const terrainY = sampleHeight(state.terrain, px, pz);
      const targetY = Math.max(terrainY + b.height * (0.8 + state.storm * 0.5), 0.8);
      b.bird.position.set(px, lerp(b.bird.position.y || targetY, targetY, dt * 1.2), pz);
      b.bird.rotation.y = -b.angle + Math.PI / 2;
      // bank into the turn
      b.bird.rotation.z = -0.25;

      const flapSpeed = state.storm > 0.3 ? 14 : 8;
      b.flapPhase += dt * flapSpeed;
      const flap = Math.sin(b.flapPhase) * (state.storm > 0.3 ? 0.9 : 0.55);
      b.wl.rotation.z = flap;
      b.wr.rotation.z = flap;

      // ground shadow projected onto the terrain
      const gy = sampleHeight(state.terrain, px, pz);
      const alt = Math.max(0.5, b.bird.position.y - gy);
      b.shadow.position.set(px, gy + 0.035, pz);
      b.shadow.material.opacity = clamp(0.30 - alt * 0.04, 0.05, 0.30);
      b.shadow.scale.setScalar(clamp(1.4 - alt * 0.12, 0.45, 1.5));
    }

    // -------- FISH -------------------------------------------------------
    const fishCount = Math.round(state.fish * this.fishPool.length);
    for (let i = 0; i < this.fishPool.length; i++) {
      const f = this.fishPool[i];
      const active = i < fishCount && state.waterLevel > 0.12;
      if (active !== f.active) { f.active = active; f.obj.visible = active; }
      if (!active) continue;

      f.angle += dt * f.speed * 0.6;
      const r = f.radius * 0.55;
      const cx = 1.5, cz = -0.6;
      const x = cx + Math.cos(f.angle) * r;
      const z = cz + Math.sin(f.angle) * r * 1.1;
      const swimming = 0.10 + Math.sin(elapsed * 1.3 + f.phase) * 0.03;

      // leaping when calm & warm
      f.leapTimer -= dt;
      if (f.leapTimer <= 0 && calm > 0.45 && state.temp > 0.4 && state.waterLevel > 0.15) {
        f.leap = 1;
        f.leapTimer = 8 + this.rand() * 14;
        this.triggerRipple(x, z);
      }
      let y = state.waterLevel - swimming;
      if (f.leap > 0) {
        f.leap -= dt * 1.6;
        const t = 1 - Math.max(0, f.leap);
        y = state.waterLevel + Math.sin(t * Math.PI) * 0.55 - 0.1;
      }
      f.obj.position.set(x, y, z);
      f.obj.rotation.y = -f.angle + Math.PI / 2;
      f.obj.rotation.z = f.leap > 0 ? 0.5 * Math.sin((1 - f.leap) * Math.PI) : 0;
      f.tail.rotation.y = Math.sin(elapsed * 12 + f.phase) * 0.5;
    }

    // -------- DEER -------------------------------------------------------
    const deerCount = Math.round(state.deer * this.deer.length);
    const grazingTime = (dayNight > 5.0 && dayNight < 9.0) || (dayNight > 16.5 && dayNight < 19.5);
    for (let i = 0; i < this.deer.length; i++) {
      const d = this.deer[i];
      const active = i < deerCount;
      if (active !== d.active) { d.active = active; d.obj.visible = active; }
      if (!active) continue;

      d.grazeTimer -= dt;
      if (d.grazeTimer <= 0) {
        d.grazing = !d.grazing;
        d.grazeTimer = d.grazing ? 4 + this.rand() * 6 : 3 + this.rand() * 5;
      }
      if (state.storm > 0.4) d.grazing = false;

      if (!d.grazing) {
        d.angle += dt * d.speed * 0.6;
        d.walkPhase += dt * 3.5;
      } else {
        d.walkPhase += dt * 0.4;
      }
      const r = d.radius;
      const px = Math.cos(d.angle) * r;
      const pz = Math.sin(d.angle) * r;
      const gy = sampleHeight(state.terrain, px, pz);
      d.obj.position.set(px, gy, pz);
      d.obj.rotation.y = -d.angle - Math.PI / 2;
      d.obj.scale.setScalar(d.scale);

      // neck dips to graze
      const grazeAmt = d.grazing ? 1 : 0;
      d.neck.rotation.z = lerp(-0.45, -1.15, grazeAmt);
      d.head.position.y = lerp(0.84, 0.46, grazeAmt);
      d.head.position.x = lerp(0.38, 0.52, grazeAmt);

      const swing = d.grazing ? 0.05 : 0.4;
      d.legs.forEach((leg, k) => {
        const off = (k % 2 ? 0 : Math.PI);
        leg.rotation.x = Math.sin(d.walkPhase + off) * swing * 0.5;
      });
    }

    // -------- FIREFLIES --------------------------------------------------
    const isDuskOrNight = dayNight > 18.0 || dayNight < 5.0;
    const ffAlpha = isDuskOrNight ? state.fireflies * clamp(1 - windAmt * 0.5, 0.1, 1) : 0;
    for (let i = 0; i < this.fireflies.length; i++) {
      const f = this.fireflies[i];
      const active = ffAlpha > 0.10 && i < Math.round(ffAlpha * this.fireflies.length);
      f.obj.visible = active;
      if (!active) continue;
      const t = elapsed * f.speed;
      const px = f.base.x + Math.sin(t + f.phase) * 0.6;
      const pz = f.base.z + Math.cos(t * 1.2 + f.phase) * 0.6;
      const gy = sampleHeight(state.terrain, px, pz);
      const py = Math.max(gy + 0.35, 0.35) + Math.sin(t * 2.1 + f.phase) * 0.22 + f.base.y * 0.5;
      f.obj.position.set(px, py, pz);
      const glow = 0.35 + 0.65 * Math.pow(Math.max(0, Math.sin(elapsed * 2.4 + f.blink)), 2.0);
      f.halo.material.opacity = glow * 0.8;
      f.halo.scale.setScalar(0.16 + glow * 0.22);
      f.dot.material.opacity = 0.55 + glow * 0.45;
      f.dot.material.transparent = true;
      f.dot.material.blending = THREE.AdditiveBlending;
    }

    // -------- BUTTERFLIES ------------------------------------------------
    const bloom = state.wildflowers.reduce((a, v, i) => a + (i % 17 === 0 ? v : 0), 0);
    const bfActive = state.temp > 0.4 && state.rain < 0.5 && state.wind < 0.7 && isDay;
    for (let i = 0; i < this.butterflies.length; i++) {
      const b = this.butterflies[i];
      const active = bfActive && i < 4 + Math.round(state.growth * 8);
      b.obj.visible = active;
      if (!active) continue;
      b.angle += dt * b.speed;
      const px = b.center.x + Math.cos(b.angle) * b.radius * 0.5 + Math.sin(elapsed * 1.3 + b.phase) * 0.3;
      const pz = b.center.z + Math.sin(b.angle * 1.4) * b.radius * 0.45;
      const gy = sampleHeight(state.terrain, px, pz);
      const py = Math.max(gy + 0.2, 0.2) + b.height * (0.6 + 0.4 * Math.sin(elapsed * 1.7 + b.phase));
      b.obj.position.set(px, py, pz);
      b.obj.rotation.y = -b.angle;
      const flap = Math.sin(elapsed * 18 + b.phase) * 0.9;
      b.wl.rotation.z = flap;
      b.wr.rotation.z = -flap;
    }

    // -------- HERON ------------------------------------------------------
    const heronActive = state.fish > 0.35 && calm > 0.35 && isDay && state.waterLevel > 0.14;
    this.heron.obj.visible = heronActive;
    if (heronActive) {
      const a = 2.1;
      const r = 2.9;
      const px = 1.5 + Math.cos(a) * r;
      const pz = -0.6 + Math.sin(a) * r;
      const gy = sampleHeight(state.terrain, px, pz);
      this.heron.obj.position.set(px, Math.max(gy, state.waterLevel - 0.12), pz);
      this.heron.obj.rotation.y = 2.1;
      this.heron.head.rotation.x = Math.sin(elapsed * 0.7) * 0.25;
      this.heron.head.position.y = 1.12 + Math.sin(elapsed * 0.9) * 0.02;
    }

    this.lilyPads.children.forEach((p, i) => {
      p.position.y = state.waterLevel + 0.02 + Math.sin(elapsed * 0.8 + i) * 0.008;
      p.visible = state.waterLevel > 0.12;
    });
  }

  triggerRipple() { /* placeholder for a water ripple hook */ }
}

function makeGlowTexture() {
  const size = 64;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, 'rgba(255,255,220,1)');
  g.addColorStop(0.25, 'rgba(255,220,120,0.55)');
  g.addColorStop(1, 'rgba(255,200,80,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(c);
  return tex;
}
