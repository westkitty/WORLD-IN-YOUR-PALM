// Small environmental discoveries + the "reveal" moments.
// Rewards patient observation: seasonal events, wildlife arrivals, fireflies,
// heron sightings, and clicking the world to inspect what lives there.
import * as THREE from '../vendor/three.module.min.js';
import { sampleHeight, riverCurve } from './world.js';

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const lerp = (a, b, t) => a + (b - a) * t;

export class Discovery {
  constructor(app, state) {
    this.app = app;
    this.state = state;
    this.el = document.getElementById('discovery');
    this.iconEl = document.getElementById('discovery-icon');
    this.textEl = document.getElementById('discovery-text');
    this.toastTimer = 0;
    this.modalOpen = false;
    this.lastSeen = {};
    this.ambientTimer = 8;
    this.pending = null;
    this.fireflyWarmNight = false;
    this.heroFirefliesShown = false;
    this.birdMurmuration = false;

    // small floating markers, e.g. a spark over the heron
    this.timer = 0;
  }

  announce(id, icon, text, hold = 5.5) {
    // avoid repeat spam of the same id within a short window
    const now = performance.now();
    if (this.lastSeen[id] && now - this.lastSeen[id] < 12000) return;
    this.lastSeen[id] = now;
    if (this.iconEl) this.iconEl.dataset.kind = icon;
    this.textEl.textContent = text;
    this.el.classList.remove('hidden');
    // re-trigger animation
    this.el.style.animation = 'none';
    void this.el.offsetWidth;
    this.el.style.animation = '';
    this.toastTimer = hold;
  }

  dismiss() {
    this.el.classList.add('hidden');
    this.toastTimer = 0;
  }

  update(dt, state, elapsed) {
    this.timer += dt;
    if (this.toastTimer > 0) {
      this.toastTimer -= dt;
      if (this.toastTimer <= 0) this.el.classList.add('hidden');
    }

    // ---- passive discoveries: fire on once, meaningfully ----------------
    const s = state;

    // 1) fireflies at warm dusk with lush greenery
    if (s.time > 18.5 && s.time < 21.5 && s.fireflies > 0.55 && s.rain < 0.25) {
      const msg = s.maybeDiscover('fireflies', true);
      if (msg) this.announce('fireflies', '*', 'Fireflies rise over the warm meadow');
    }

    // 2) winter frost / lake ice
    if (s.season === 'winter' && s.temp < 0.2) {
      const msg = s.maybeDiscover('ice', true);
      if (msg) this.announce('ice', '*', 'The lake has frozen over -- the fish slow beneath the ice');
    }

    // 3) spring bloom
    if (s.season === 'spring' && s.soilMoisture > 0.55 && s.growth > 0.72) {
      const msg = s.maybeDiscover('bloom', true);
      if (msg) {
        this.announce('bloom', '*', 'Wildflowers bloom across the island');
        this.bloomBurst();
      }
    }

    // 4) heron
    if (s.time > 7 && s.time < 17 && s.fish > 0.5 && s.storm < 0.2 && s.rain < 0.3) {
      const msg = s.maybeDiscover('heron', true);
      if (msg) this.announce('heron', '\u2726', 'A heron waits at the lake\u2019s edge');
    }

    // 5) autumn turn
    if (s.season === 'autumn' && s.growth < 0.65) {
      const msg = s.maybeDiscover('autumn', true);
      if (msg) this.announce('autumn', '*', 'The canopy turns gold and drifts down');
    }

    // 6) lake almost dry
    if (s.waterLevel < 0.055) {
      const msg = s.maybeDiscover('dry', true);
      if (msg) this.announce('dry', '~', 'The lake bed is cracked and dry');
    }

    // 7) flooding banks
    if (s.flooding > 0.6) {
      const msg = s.maybeDiscover('flood', true);
      if (msg) this.announce('flood', '~', 'The river has burst its banks');
    }

    // 8) birds sheltering in a storm
    if (s.storm > 0.55) {
      const msg = s.maybeDiscover('shelter', true);
      if (msg) this.announce('shelter', '!', 'The birds shelter; the deer stand still');
    }

    // 9) regrowth after fire
    if (s.scorched > 0.02 && s.maxScorch > 0.1 && s.growth > 0.5) {
      const msg = s.maybeDiscover('recover', true);
      if (msg) this.announce('recover', '*', 'Green returns to the burnt slope');
      s.maxScorch = 0;
    }

    // 10) waterfall glimpse when the water is high
    if (s.waterLevel > 0.5 && s.rain > 0.6) {
      const msg = s.maybeDiscover('waterfall', true);
      if (msg) this.announce('waterfall', '\u2248', 'The waterfall pours louder at the island\u2019s edge');
    }

    // 11) snow
    if (s.temp < 0.18 && s.rain > 0.3) {
      const msg = s.maybeDiscover('snow', true);
      if (msg) this.announce('snow', '*', 'Snow settles on the peaks');
    }

    // ---- occasional ambient observations while idle ---------------------
    if (!this.modalOpen) {
      this.ambientTimer -= dt;
      if (this.ambientTimer <= 0) {
        this.ambientTimer = 26 + Math.random() * 40;
        this.ambientObservation(state);
      }
    }
  }

  ambientObservation(s) {
    const pool = [];
    if (s.time > 5 && s.time < 8) pool.push(['dawn', 'o', 'Dawn settles over the island']);
    if (s.time > 11 && s.time < 13) pool.push(['noon', 'o', 'Midday warms the shallows']);
    if (s.time > 19.5 && s.time < 22) pool.push(['nightfall', 'c', 'The island quiets for the night']);
    if (s.birds > 0.75) pool.push(['flock', '*', 'A flock wheels over the ridge']);
    if (s.fish > 0.7) pool.push(['rise', '~', 'Something stirs beneath the water']);
    if (s.deer > 0.7) pool.push(['deer', '*', 'Deer browse the southern meadow']);
    if (s.soilMoisture > 0.8) pool.push(['soggy', '~', 'The soil is soaked through']);
    if (s.growth > 0.9) pool.push(['lush', '*', 'The island is at its fullest']);
    if (s.health < 0.4) pool.push(['struggle', '!', 'The ecosystem is under strain']);
    if (pool.length) {
      const p = pool[Math.floor(Math.random() * pool.length)];
      // do not spam the same one
      if (this.lastAmbient !== p[0] || Math.random() < 0.3) {
        this.lastAmbient = p[0];
        this.announce('amb-' + p[0] + Math.random().toFixed(2), p[1], p[2], 4.5);
      }
    }
  }

  bloomBurst() {
    // a short-lived shimmer of petals over the meadow
    const geom = new THREE.BufferGeometry();
    const N = 200;
    const pos = new Float32Array(N * 3);
    for (let i = 0; i < N; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = Math.sqrt(Math.random()) * 7;
      const x = Math.cos(a) * r, z = Math.sin(a) * r;
      const y = sampleHeight(this.state.terrain, x, z);
      pos[i * 3] = x; pos[i * 3 + 1] = y + 0.4 + Math.random() * 1.2; pos[i * 3 + 2] = z;
    }
    geom.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const mat = new THREE.PointsMaterial({
      color: 0xfff0c0, size: 0.09, transparent: true, opacity: 0.9,
      blending: THREE.AdditiveBlending, depthWrite: false,
    });
    const pts = new THREE.Points(geom, mat);
    this.app.scene.add(pts);
    let t = 0;
    const fade = () => {
      t += 1 / 60;
      mat.opacity = Math.max(0, 0.9 - t * 0.35);
      pts.position.y += 0.004;
      if (t < 2.6) requestAnimationFrame(fade);
      else { this.app.scene.remove(pts); geom.dispose(); mat.dispose(); }
    };
    fade();
  }

  // clicking the terrain inspects what is there
  inspect(p, s) {
    const x = p.x, z = p.z;
    const y = p.y;
    const aboveWater = y - s.waterLevel;
    const burn = this.fieldAt(s.burn, x, z);
    const grass = this.fieldAt(s.grass, x, z);
    const trees = this.fieldAt(s.trees, x, z);
    const flowers = this.fieldAt(s.wildflowers, x, z);
    const slopeUp = sampleHeight(s.terrain, x + 0.5, z) - y;
    const steep = Math.abs(slopeUp) > 0.28;

    let icon = '*';
    let msg = '';
    if (aboveWater < 0.02) {
      icon = '~';
      msg = s.waterLevel < 0.12
        ? 'Dry lakebed · cracked silt'
        : `Water · ${(s.waterLevel * 10).toFixed(1)} cm deep · ${s.soilMoisture > 0.5 ? 'cold and clear' : 'warm and still'}`;
    } else if (aboveWater < 0.14) {
      icon = '~';
      msg = `Shoreline · ${s.flooding > 0.4 ? 'flooded' : 'damp'} mud, ${s.wildflowers > 0.4 ? 'reeds and blossoms' : 'bare wet stone'}`;
    } else if (y > 4.0) {
      icon = '^';
      msg = `Peak · ${s.temp < 0.25 ? 'snow and bare rock' : 'wind-scoured stone'}`;
    } else if (burn > 0.12) {
      icon = '!';
      msg = `Scorched ground · ${Math.round(burn * 100)}% charred · ${s.growth > 0.4 ? 'green shoots returning' : 'still bare'}`;
    } else if (trees > 0.55) {
      icon = '*';
      msg = `Forest · ${s.season === 'autumn' ? 'amber canopy' : s.season === 'winter' ? 'bare branches' : 'dense canopy'} · ${s.birds > 0.5 ? 'birdsong above' : 'quiet'}`;
    } else if (flowers > 0.4) {
      icon = '*';
      msg = `Meadow · ${Math.round(s.soilMoisture * 100)}% soil moisture · wildflowers in bloom`;
    } else if (steep) {
      icon = '^';
      msg = `Rock face · ${s.soilMoisture < 0.3 ? 'dry and loose' : 'mossy and damp'}`;
    } else if (grass > 0.3) {
      icon = '*';
      msg = `Grassland · ${s.soilMoisture < 0.25 ? 'parched and yellowing' : s.growth > 0.7 ? 'lush and green' : 'thin and dry'}`;
    } else {
      icon = '·';
      msg = `Bare earth · ${s.soilMoisture < 0.3 ? 'dusty' : 'damp soil'}`;
    }
    // add a wildlife note when relevant
    if (s.birds > 0.6 && Math.random() < 0.4) msg += ' · a bird calls nearby';
    else if (s.deer > 0.6 && Math.random() < 0.35) msg += ' · deer tracks in the mud';

    this.announce('inspect-' + Date.now(), icon, msg, 4.2);

    // sparkle at the click point
    this.sparkle(p);
  }

  sparkle(p) {
    const geo = new THREE.SphereGeometry(0.05, 6, 5);
    const mat = new THREE.MeshBasicMaterial({ color: 0xffe8a0, transparent: true, opacity: 0.9 });
    const m = new THREE.Mesh(geo, mat);
    m.position.copy(p);
    this.app.scene.add(m);
    let t = 0;
    const tick = () => {
      t += 1 / 60;
      m.scale.setScalar(1 + t * 4);
      mat.opacity = Math.max(0, 0.9 - t * 1.6);
      if (t < 0.6) requestAnimationFrame(tick);
      else { this.app.scene.remove(m); geo.dispose(); mat.dispose(); }
    };
    tick();
  }

  fieldAt(arr, x, z) {
    const n = 120, half = 11;
    const fx = clamp((x + half) / 22, 0, 1) * (n - 1);
    const fz = clamp((z + half) / 22, 0, 1) * (n - 1);
    const i0 = Math.floor(fx), j0 = Math.floor(fz);
    const i1 = Math.min(n - 1, i0 + 1), j1 = Math.min(n - 1, j0 + 1);
    const tx = fx - i0, tz = fz - j0;
    const a = arr[j0 * n + i0], b = arr[j0 * n + i1];
    const c = arr[j1 * n + i0], d = arr[j1 * n + i1];
    return lerp(lerp(a, b, tx), lerp(c, d, tx), tz);
  }
}
