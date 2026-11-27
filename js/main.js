import * as THREE from '../vendor/three.module.min.js';
import { OrbitControls } from '../vendor/OrbitControls.js';
import { EffectComposer } from '../vendor/postprocessing/EffectComposer.js';
import { RenderPass } from '../vendor/postprocessing/RenderPass.js';
import { UnrealBloomPass } from '../vendor/postprocessing/UnrealBloomPass.js';
import { OutputPass } from '../vendor/postprocessing/OutputPass.js';

import { makeNoise } from './noise.js';
import {
  WorldState, generateTerrain, seasonLabel, GRID, WATER_BASE, sampleHeight,
  riverCurve, WORLD_SIZE,
} from './world.js';
import { Sky } from './sky.js';
import { TerrainView } from './terrain.js';
import { Vegetation } from './vegetation.js';
import { Wildlife } from './wildlife.js';
import { Weather } from './weather.js';
import { AmbientAudio } from './audio.js';
import { Discovery } from './discovery.js';

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const lerp = (a, b, t) => a + (b - a) * t;

class App {
  constructor() {
    this.canvas = document.getElementById('scene');
    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: true,
      powerPreference: 'high-performance',
      alpha: false,
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.18;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    this.scene = new THREE.Scene();

    this.camera = new THREE.PerspectiveCamera(30, window.innerWidth / window.innerHeight, 0.1, 400);
    this.camera.position.set(14.5, 15.0, 24.0);

    this.controls = new OrbitControls(this.camera, this.canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.055;
    this.controls.minDistance = 5.5;
    this.controls.maxDistance = 58;
    this.controls.maxPolarAngle = Math.PI * 0.495;
    this.controls.minPolarAngle = 0.12;
    this.controls.target.set(0, 0.9, 0);
    this.controls.enablePan = true;
    this.controls.panSpeed = 0.6;
    this.controls.rotateSpeed = 0.65;
    this.controls.zoomSpeed = 0.85;
    this.controls.autoRotate = false;

    // --- world -----------------------------------------------------------
    this.noise = makeNoise(7);
    this.terrainData = generateTerrain(this.noise);
    this.state = new WorldState(this.terrainData);

    this.sky = new Sky(this.scene, this.renderer);
    this.terrain = new TerrainView(this.scene, this.state);
    this.vegetation = new Vegetation(this.scene, this.state);
    this.wildlife = new Wildlife(this.scene, this.state);
    this.weather = new Weather(this.scene, this.state);
    this.audio = new AmbientAudio();
    this.discovery = new Discovery(this, this.state);

    // --- post ------------------------------------------------------------
    this.composer = new EffectComposer(this.renderer);
    this.composer.renderTarget1.texture.colorSpace = THREE.LinearSRGBColorSpace;
    this.composer.renderTarget2.texture.colorSpace = THREE.LinearSRGBColorSpace;
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloom = new UnrealBloomPass(
      new THREE.Vector2(window.innerWidth, window.innerHeight), 0.46, 0.85, 0.92
    );
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());

    // --- state -----------------------------------------------------------
    this.clock = new THREE.Clock();
    this.elapsed = 0;
    this.speedIndex = 1;         // 0 paused, else multiplier
    this.paused = false;
    this.simSpeed = 1;
    this.fpsSamples = [];
    this.quality = 1;
    this.autoRotateTimer = 0;
    this.idleTime = 0;
    this.lastInteraction = performance.now();
    this.userSpeedOverride = false;
    this.demo = { active: false, step: 0, timer: 0, steps: [] };
    this.demoSteps = [];

    this.bindUI();
    this.bindInteractions();
    this.onResize();
    window.addEventListener('resize', () => this.onResize());

    // kick off the render loop after a beat so the loading screen can fade
    setTimeout(() => {
      const l = document.getElementById('loading');
      l.classList.add('fade-out');
      setTimeout(() => l.style.display = 'none', 900);
    }, 420);

    this.animate = this.animate.bind(this);
    requestAnimationFrame(this.animate);

    // ambient audio starts on first gesture (browser policy)
    const startAudio = () => {
      this.audio.start();
      this.audio.resume();
      window.removeEventListener('pointerdown', startAudio);
      window.removeEventListener('keydown', startAudio);
    };
    window.addEventListener('pointerdown', startAudio);
    window.addEventListener('keydown', startAudio);
  }

  // ---------------------------------------------------------------------
  bindUI() {
    const $ = (id) => document.getElementById(id);

    this.speedMap = [0, 1, 4, 12, 30, 80, 200, 500];
    const speedSlider = $('speed');
    const speedVal = $('speed-val');
    const applySpeed = (idx) => {
      this.speedIndex = idx;
      this.simSpeed = this.speedMap[idx];
      if (this.state) this.applyTimeOfDayBySpeed();
      speedVal.textContent = idx === 0 ? 'Paused' : `${this.speedMap[idx]}×`;
      $('btn-pause').textContent = idx === 0 ? 'Resume' : 'Pause';
      this.paused = idx === 0;
    };
    this.applySpeed = applySpeed;
    speedSlider.addEventListener('input', () => {
      applySpeed(Number(speedSlider.value));
      this.applyTimeOfDayBySpeed();
    });
    applySpeed(3);

    $('btn-pause').addEventListener('click', () => {
      applySpeed(this.speedIndex === 0 ? 3 : 0);
      speedSlider.value = this.speedIndex;
    });

    $('btn-reset').addEventListener('click', () => this.resetWorld());

    const rainSlider = $('rain'), tempSlider = $('temp'), windSlider = $('wind');
    const rainVal = $('rain-val'), tempVal = $('temp-val'), windVal = $('wind-val');

    const rainWord = (v) => v < 0.15 ? 'Clear' : v < 0.35 ? 'Calm' : v < 0.6 ? 'Showers' : v < 0.82 ? 'Rain' : 'Deluge';
    const tempWord = (v) => v < 0.18 ? 'Freezing' : v < 0.36 ? 'Cold' : v < 0.55 ? 'Mild' : v < 0.75 ? 'Warm' : 'Hot';
    const windWord = (v) => v < 0.15 ? 'Still' : v < 0.35 ? 'Breeze' : v < 0.6 ? 'Windy' : v < 0.82 ? 'Gale' : 'Tempest';

    const syncSliders = () => {
      rainSlider.value = Math.round(this.state.targetRain * 100);
      tempSlider.value = Math.round(this.state.targetTemp * 100);
      windSlider.value = Math.round(this.state.targetWind * 100);
      rainVal.textContent = rainWord(this.state.targetRain);
      tempVal.textContent = tempWord(this.state.targetTemp);
      windVal.textContent = windWord(this.state.targetWind);
    };
    this.syncSliders = syncSliders;
    syncSliders();

    rainSlider.addEventListener('input', () => {
      this.state.setTarget('rain', Number(rainSlider.value) / 100);
      rainVal.textContent = rainWord(this.state.targetRain);
    });
    tempSlider.addEventListener('input', () => {
      this.state.setTarget('temp', Number(tempSlider.value) / 100);
      tempVal.textContent = tempWord(this.state.targetTemp);
    });
    windSlider.addEventListener('input', () => {
      this.state.setTarget('wind', Number(windSlider.value) / 100);
      windVal.textContent = windWord(this.state.targetWind);
    });

    const cancelDemo = () => { if (this.demo.active) this.stopDemo(true); };
    rainSlider.addEventListener('input', cancelDemo);
    tempSlider.addEventListener('input', cancelDemo);
    windSlider.addEventListener('input', cancelDemo);

    $('btn-storm').addEventListener('click', () => {
      this.state.triggerStorm();
      syncSliders();
      this.discovery.announce('storm', '!', 'A storm rolls in — watch the river swell');
    });
    $('btn-drought').addEventListener('click', () => {
      this.state.triggerDrought();
      syncSliders();
      this.discovery.announce('drought', 'o', 'The rains stop. The land begins to dry.');
    });
    $('btn-fire').addEventListener('click', () => {
      const r = this.state.triggerFire();
      if (r === 'damp') {
        this.discovery.announce('damp', '~', 'Too damp to burn — dry the land first');
      } else if (r === 'burning') {
        this.discovery.announce('burning', '!', 'The fire is already burning');
      } else {
        syncSliders();
        this.discovery.announce('fire', '!', 'Wildfire! Charred ground will scar the world');
      }
    });

    const presets = {
      overview: [[14.5, 15.0, 24.0], [0, -0.9, 0]],
      lake:     [[8.5, 7.4, 10.5], [1.5, -0.1, -0.4]],
      peaks:    [[2.5, 9.5, 4.0], [0.6, 3.4, -5.6]],
      falls:    [[14.0, 4.5, 21.0], [0.5, -2.2, 5.5]],
      canopy:   [[2.4, 3.4, 6.2], [-1.2, 1.3, -0.6]],
    };
    document.querySelectorAll('.view-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const v = presets[btn.dataset.view];
        if (!v) return;
        document.querySelectorAll('.view-btn').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        this.flyTo(v[0], v[1]);
      });
    });

    // panel collapse
    const panelToggle = $('btn-panel-toggle');
    if (panelToggle) panelToggle.addEventListener('click', () => {
      const c = $('controls');
      c.classList.toggle('collapsed');
      panelToggle.textContent = c.classList.contains('collapsed') ? '+' : '–';
    });

    $('btn-demo').addEventListener('click', () => this.startDemo());

    $('btn-info').addEventListener('click', () => {
      $('info-modal').classList.remove('hidden');
    });
    $('btn-close-info').addEventListener('click', () => {
      $('info-modal').classList.add('hidden');
    });
    $('info-modal').addEventListener('click', (e) => {
      if (e.target.id === 'info-modal') $('info-modal').classList.add('hidden');
    });

    // HUD refs
    this.bars = {
      water: $('bar-water'),
      soil: $('bar-soil'),
      growth: $('bar-growth'),
      wildlife: $('bar-wild'),
      health: $('bar-health'),
    };
    this.vals = {
      water: $('hud-water'),
      soil: $('hud-soil'),
      growth: $('hud-growth'),
      wild: $('hud-wild'),
      health: $('hud-health'),
    };
    this.hudNote = $('hud-note');
    this.hudSeason = $('hud-season');
    this.timeDisplay = $('time-display');
  }

  // A gentle rule the HUD can explain: the faster the clock, the deeper into
  // the day and the year it reaches, so a long soak rewards you with dusk,
  // nights, storms and the turning of the seasons.
  applyTimeOfDayBySpeed() {
    if (!this.state) return;
    const idx = this.speedIndex;
    if (idx >= 6) this.state.timeScale = 2.6;       // 200x / 500x: days fly past
    else if (idx === 5) this.state.timeScale = 1.7;  // 80x
    else this.state.timeScale = 1.0;
  }

  flyTo(pos, target, duration = 1.6) {
    if (this._fly) return;
    const startPos = this.camera.position.clone();
    const startTgt = this.controls.target.clone();
    const endPos = new THREE.Vector3(...pos);
    const endTgt = new THREE.Vector3(...target);
    let t = 0;
    const ease = (x) => x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
    const step = () => {
      t += 1 / 60 / duration;
      const k = ease(Math.min(1, t));
      this.camera.position.lerpVectors(startPos, endPos, k);
      this.controls.target.lerpVectors(startTgt, endTgt, k);
      this.controls.update();
      if (t < 1) requestAnimationFrame(step);
      else this._fly = false;
    };
    this._fly = true;
    this.controls.autoRotate = false;
    this.idleTime = 0;
    step();
  }

  bindInteractions() {
    this.raycaster = new THREE.Raycaster();
    this.pointer = new THREE.Vector2();
    this.canvas.addEventListener('pointerdown', (e) => { this.pointerDown = { x: e.clientX, y: e.clientY }; });
    this.canvas.addEventListener('pointerup', (e) => {
      if (!this.pointerDown) return;
      const dx = e.clientX - this.pointerDown.x;
      const dy = e.clientY - this.pointerDown.y;
      this.pointerDown = null;
      if (Math.hypot(dx, dy) > 6) return;   // it was a drag
      this.pickAt(e.clientX, e.clientY);
    });
    this.controls.addEventListener('start', () => {
      this.idleTime = 0;
      this.autoRotateOn = false;
    });

    window.addEventListener('keydown', (e) => {
      if (e.code === 'Space') { e.preventDefault(); this.applySpeed(this.speedIndex === 0 ? 3 : 0); }
      if (e.code === 'KeyR') this.resetWorld();
    });
  }

  pickAt(clientX, clientY) {
    const rect = this.canvas.getBoundingClientRect();
    this.pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const hits = this.raycaster.intersectObject(this.terrain.surface, false);
    if (hits.length) {
      const p = hits[0].point;
      this.discovery.inspect(p, this.state);
    } else {
      this.discovery.dismiss();
    }
  }

  // ---------------------------------------------------------------------
  // A guided tour of the ecosystem's causal chain. Each step changes the
  // conditions, moves the camera, and narrates what to watch for.
  // ---------------------------------------------------------------------
  startDemo() {
    if (this.demo.active) { this.stopDemo(true); return; }
    const $ = (id) => document.getElementById(id);
    $('btn-demo').classList.add('running');
    $('btn-demo').textContent = 'Stop the tour';
    this.demo.active = true;
    this.demo.step = 0;
    this.demo.timer = 0;
    this.state.reset();
    this.terrain.colorsDirty = true;
    this.syncSliders();
    this.applySpeed(3);
    $('speed').value = 3;
    this.demoSteps = [
      {
        at: 0,
        run: () => {
          this.discovery.announce('demo1', '*', 'First: a calm, green world. Notice the river and the lake.', 7);
          this.flyTo([14.5, 15.0, 24.0], [0, -0.9, 0], 2.0);
          this.state.setTarget('temp', 0.58);
          this.state.setTarget('rain', 0.26);
        },
      },
      {
        at: 9,
        run: () => {
          this.discovery.announce('demo2', 'o', 'Now the rains stop. Watch the lake pull back and the grass yellow.', 9);
          this.state.triggerDrought();
          this.syncSliders();
          this.applySpeed(5);
          this.flyTo([8.5, 8.0, 15.0], [0.5, 0.0, 0.5], 2.4);
        },
      },
      {
        at: 30,
        run: () => {
          this.discovery.announce('demo3', '~', 'Rain returns — and it keeps coming. The lake spills into the lower ground.', 9);
          this.state.targetRain = 0.92;
          this.state.targetWind = 0.6;
          this.syncSliders();
          this.applySpeed(5);
          this.flyTo([11.0, 7.0, 16.0], [0.5, 0.2, 2.0], 2.4);
        },
      },
      {
        at: 52,
        run: () => {
          this.discovery.announce('demo4', '!', 'A storm front. Wind bends the canopy, the waterfall roars, the shore floods.', 9);
          this.state.triggerStorm();
          this.state.storm = 1.0;
          this.state.rain = 0.9;
          this.state.wind = 0.85;
          this.syncSliders();
          this.flyTo([13.0, 10.0, 19.0], [0.0, -0.4, 3.0], 2.6);
        },
      },
      {
        at: 74,
        run: () => {
          this.discovery.announce('demo5', 'o', 'The storm clears to a hot, dry wind. Now the land will burn.', 9);
          this.state.stormTimer = 0;
          this.state.storm = 0;
          this.state.targetRain = 0.02;
          this.state.targetTemp = 0.93;
          this.state.temp = 0.9;
          this.state.targetWind = 0.72;
          this.state.soilMoisture = 0.16;
          this.state.waterLevel = 0.16;
          this.syncSliders();
          this.applySpeed(4);
          this.flyTo([10.0, 8.5, 15.0], [0.0, 0.6, 0.0], 2.4);
        },
      },
      {
        at: 92,
        run: () => {
          this.discovery.announce('demo6', '!', 'Wildfire. It spreads fastest where it is driest and windiest.', 9);
          this.state.growth = Math.max(0.5, this.state.growth);
          this.state.fireActive = 0.9;
          this.syncSliders();
        },
      },
      {
        at: 108,
        run: () => {
          this.discovery.announce('demo7', '*', 'The scars stay. Charred ground, fewer birds, thinner growth.', 8);
        },
      },
      {
        at: 120,
        run: () => {
          this.discovery.announce('demo8', 'c', 'Dusk falls on the burnt island. Fireflies only come to healthy meadow.', 8);
          this.state.time = 19.6;
          this.flyTo([14.0, 9.0, 18.0], [0.0, -0.6, 0.0], 2.6);
        },
      },
      {
        at: 132,
        run: () => {
          this.discovery.announce('demo9', 'r', 'Now the rains return and the season turns. Watch green come back.', 9);
          this.state.targetRain = 0.55;
          this.state.targetTemp = 0.62;
          this.state.targetWind = 0.3;
          this.state.scorched = Math.max(0, this.state.scorched * 0.5);
          this.state.time = 8.0;
          this.syncSliders();
          this.applySpeed(5);
          this.flyTo([12.0, 9.5, 17.0], [0.0, 0.0, 0.0], 2.4);
        },
      },
      {
        at: 155,
        run: () => {
          this.discovery.announce('demo10', '*', 'That is the whole model, running live. Take the controls.', 8);
          this.applySpeed(3);
          document.getElementById('speed').value = 3;
          this.flyTo([14.5, 15.0, 24.0], [0, -0.9, 0], 2.2);
        },
      },
      { at: 168, run: () => this.stopDemo() },
    ];
  }

  stopDemo(quiet) {
    if (!this.demo.active) return;
    this.demo.active = false;
    const btn = document.getElementById('btn-demo');
    btn.classList.remove('running');
    btn.textContent = 'Watch a transformation';
    if (!quiet) this.discovery.announce('demo-end', '*', 'Tour complete — the world keeps running', 5);
  }

  // Advance the guided tour by a fixed amount of wall-clock seconds without
  // waiting for real frames. Used by the headless capture harness.
  stepDemo(seconds) {
    if (!this.demo.active) this.startDemo();
    this.updateDemo(seconds);
    // let the systems settle into the new step before the next screenshot:
    // headless frames are far too slow to converge the smoothed visuals
    for (let i = 0; i < 60; i++) {
      this.state.update(0.08, this.simSpeed);
      this.terrain.update(0.12, this.state, this.sky, this.elapsed + i * 0.12);
      this.vegetation.update(0.12, this.state, this.sky, this.elapsed + i * 0.12);
      this.weather.update(0.12, this.state, this.sky, this.elapsed + i * 0.12);
    }
  }

  updateDemo(dt) {
    if (!this.demo.active) return;
    this.demo.timer += dt;
    while (this.demo.step < this.demoSteps.length && this.demo.timer >= this.demoSteps[this.demo.step].at) {
      const step = this.demoSteps[this.demo.step++];
      step.run();
    }
  }

  resetWorld() {
    this.state.reset();
    this.terrain.colorsDirty = true;
    this.terrain.updateColors(true);
    this.syncSliders();
    this.applySpeed(3);
    document.getElementById('speed').value = 3;
    this.camera.position.set(14.5, 15.0, 24.0);
    this.controls.target.set(0, 0.9, 0);
    this.discovery.announce('reset', 'r', 'The world returns to balance');
    // clear transient effects
    this.terrain.waterfall.visible = true;
  }

  // ---------------------------------------------------------------------
  onResize() {
    const w = window.innerWidth, h = window.innerHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    this.composer.setSize(w, h);
    this.bloom.resolution.set(w, h);
  }

  // ---------------------------------------------------------------------
  animate() {
    requestAnimationFrame(this.animate);
    const dt = Math.min(0.05, this.clock.getDelta());
    this.elapsed += dt;

    // simulation
    const simDt = this.paused ? 0 : dt;
    this.state.update(simDt, this.simSpeed);

    // sky & lights
    this.sky.update(this.state, dt, this.camera);

    // world views
    this.terrain.update(dt, this.state, this.sky, this.elapsed);
    this.vegetation.update(dt, this.state, this.sky, this.elapsed);
    this.wildlife.update(dt, this.state, this.elapsed);
    this.weather.update(dt, this.state, this.sky, this.elapsed);
    this.discovery.update(dt, this.state, this.elapsed);

    // audio
    this.audio.update({
      wind: this.state.wind,
      rain: this.state.rain,
      storm: this.state.storm,
      time: this.state.time / 24,
      waterLevel: this.state.waterLevel,
    }, dt);

    this.updateDemo(dt);
    this.adaptiveQuality(dt);

    // gentle auto-rotation when idle for a while (wall-clock, so it still
    // engages on slow devices where clamped dt undercounts real time)
    this.idleTime += Math.max(dt, (performance.now() - (this._lastFrame || performance.now())) / 1000);
    this._lastFrame = performance.now();
    if (this.idleTime > 22 && !this.controls.autoRotate && !this.discovery.modalOpen) {
      this.controls.autoRotate = true;
      this.controls.autoRotateSpeed = 0.28;
    }

    this.controls.update();

    // HUD
    this.updateHUD();

    // render
    this.composer.render();
  }

  adaptiveQuality(dt) {
    // keep framerate comfortable on tablets: scale resolution, then effects
    this._frameAcc = (this._frameAcc || 0) + dt;
    this._frameCount = (this._frameCount || 0) + 1;
    if (this._frameAcc < 1.5) return;
    const fps = this._frameCount / this._frameAcc;
    this._frameAcc = 0;
    this._frameCount = 0;
    if (this._qLevel === undefined) this._qLevel = 2;   // 2 = full, 1 = reduced, 0 = minimal

    if (fps < 34 && this._qLevel > 0) {
      this._qLevel--;
      if (this._qLevel === 1) {
        this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.35));
        this.bloom.strength = 0.22;
      } else {
        this.renderer.setPixelRatio(1);
        this.bloom.enabled = false;
        this.vegetation.grass.visible = true;
      }
      this.onResize();
    } else if (fps > 57 && this._qLevel < 2) {
      this._qLevel++;
      if (this._qLevel === 1) {
        this.bloom.enabled = true;
        this.bloom.strength = 0.30;
        this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.6));
      } else {
        this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
      }
      this.onResize();
    }
  }

  updateHUD() {
    const s = this.state;
    const waterPct = clamp(s.waterLevel / 0.75, 0, 1);
    const wild = s.birds * 0.35 + s.deer * 0.35 + s.fish * 0.30;
    this.bars.water.style.width = `${waterPct * 100}%`;
    this.bars.soil.style.width = `${s.soilMoisture * 100}%`;
    this.bars.growth.style.width = `${s.growth * 100}%`;
    this.bars.wildlife.style.width = `${wild * 100}%`;
    this.bars.health.style.width = `${s.health * 100}%`;

    if (this.vals) {
      this.vals.water.textContent = s.waterLevel < 0.10 ? 'dry' : s.flooding > 0.5 ? 'flood' : `${Math.round(waterPct * 100)}%`;
      this.vals.soil.textContent = s.soilMoisture < 0.2 ? 'parched' : s.soilMoisture > 0.8 ? 'soaked' : `${Math.round(s.soilMoisture * 100)}%`;
      this.vals.growth.textContent = s.growth < 0.25 ? 'bare' : `${Math.round(s.growth * 100)}%`;
      this.vals.wild.textContent = `${Math.round(wild * 100)}%`;
      this.vals.health.textContent = s.health < 0.35 ? 'poor' : s.health > 0.75 ? 'good' : 'fair';
      this.hudSeason.textContent = seasonLabel(s.season);

      // a live plain-language summary
      let note;
      if (s.fireActive > 0.15) note = 'Wildfire spreading through the dry canopy';
      else if (s.storm > 0.4) note = 'Storm: wind lashes the trees, the lake is rising';
      else if (s.scorched > 0.05) note = `Fire scars on ${(s.scorched * 100).toFixed(0)}% of the ground — green is returning`;
      else if (s.soilMoisture < 0.18) note = 'Drought. The soil is cracking and foliage is thinning';
      else if (s.flooding > 0.5) note = 'The river has burst its banks';
      else if (s.season === 'winter') note = 'Winter: bare branches, frost on the ground';
      else if (s.season === 'autumn') note = 'Autumn: the canopy is turning gold';
      else if (s.growth > 0.85) note = 'Lush and balanced';
      else if (s.growth < 0.5) note = 'Thin growth — the land needs water';
      else note = 'Settled and green';
      if (this._lastNote !== note) { this.hudNote.textContent = note; this._lastNote = note; }
    }

    const h = Math.floor(s.time);
    const m = Math.floor((s.time % 1) * 60);
    const hh = String(h).padStart(2, '0');
    const mm = String(m).padStart(2, '0');
    const tod = s.timeOfDayLabel();
    this.timeDisplay.textContent = `Day ${s.day + 1} · ${hh}:${mm} · ${tod} · ${seasonLabel(s.season)}`;
  }
}

window.addEventListener('DOMContentLoaded', () => {
  document.getElementById('loading').style.display = 'none';
  try {
    window.__world = new App();
    window.__stepDemo = (sec) => window.__world.stepDemo(sec);
  } catch (err) {
    console.error(err);
    const l = document.getElementById('loading');
    l.style.display = 'flex';
    l.innerHTML = '<div style="max-width:520px;text-align:center;line-height:1.7">Could not start the world.<br><span style="font-size:12px;color:#a09070">' + String(err.message) + '</span></div>';
  }
});
