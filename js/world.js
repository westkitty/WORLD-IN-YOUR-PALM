// World simulation: pure-ish data + ecology, no rendering.
// All state lives in here; renderer reads it and reflects it visually.

export const WORLD_SIZE = 22;      // world spans -WORLD_SIZE/2 .. +WORLD_SIZE/2 (radius)
export const GRID = 120;           // terrain grid resolution
export const WATER_BASE = 0.30;    // water level in WORLD Y units (0 = sea level)

export const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
export const lerp = (a, b, t) => a + (b - a) * t;
export const smoothstep = (e0, e1, x) => {
  const t = clamp((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
};

// Seasons driven by temperature + time-of-year (we fold temp into a "season phase")
export function seasonFor(temp, day) {
  // temp 0..1 -> winter..summer.  Also gently drift with day for long-run variety.
  const t = clamp(temp + Math.sin(day * 0.03) * 0.06);
  if (t < 0.22) return 'winter';
  if (t < 0.42) return 'spring';
  if (t < 0.68) return 'summer';
  return 'autumn';
}

export function seasonLabel(season) {
  return { winter: 'Winter', spring: 'Spring', summer: 'Summer', autumn: 'Autumn' }[season];
}

// ---------------------------------------------------------------------------
// Terrain generation  (heights are ABSOLUTE WORLD Y; sea level = 0)
// ---------------------------------------------------------------------------
export const WATER_Y = 0.0;

// River centreline: x as a function of z. Springs in the northern mountains,
// meanders south through the lake, then pours off the southern rim as a waterfall.
export const riverCurve = (z) =>
  Math.sin(z * 0.30 + 0.6) * 0.9 + Math.sin(z * 0.12) * 1.4 - 0.4;

// Peaks: [x, z, height, radius]
export const PEAKS = [
  [-3.4, -5.4, 2.9, 3.4],
  [ 1.4, -6.2, 3.4, 3.1],
  [ 5.6, -4.6, 2.2, 2.7],
  [-6.2, -2.0, 1.1, 2.6],
  [ 6.4,  1.6, 0.8, 2.3],
  [-5.2,  4.6, 0.6, 2.4],
  [ 0.8,  6.6, 0.4, 2.2],
];

const TAU = Math.PI * 2;
const angDiff = (a, b) => {
  let d = (a - b) % TAU;
  if (d > Math.PI) d -= TAU;
  if (d < -Math.PI) d += TAU;
  return d;
};

export const CLIFF_RINGS = 240;

export function generateTerrain(noise) {
  const n = GRID;
  const heights = new Float32Array(n * n);
  const half = WORLD_SIZE / 2;

  // ---- the rim: a lobed, noise-warped coastline in polar space -----------
  const cliffRadius = new Float32Array(CLIFF_RINGS);
  for (let k = 0; k < CLIFF_RINGS; k++) {
    const a = (k / CLIFF_RINGS) * TAU;
    const lobe = 0.30 * Math.sin(3 * a + 0.7) + 0.17 * Math.sin(5 * a + 2.4)
               + 0.09 * Math.sin(8 * a - 1.1) + 0.05 * Math.sin(13 * a + 0.3);
    const warp = noise.fbm(Math.cos(a) * 2.1 + 4.0, Math.sin(a) * 2.1 - 3.0, 3) * 0.42;
    cliffRadius[k] = 8.45 + lobe + warp;
  }
  const radiusAt = (ang) => {
    let k = ((ang / TAU) % 1 + 1) % 1 * CLIFF_RINGS;
    const k0 = Math.floor(k), k1 = (k0 + 1) % CLIFF_RINGS, f = k - k0;
    return cliffRadius[k0] * (1 - f) + cliffRadius[k1] * f;
  };

  // where the river leaves the island (the waterfall notch)
  const notchAng = Math.atan2(7.4, riverCurve(7.4));
  const notchAng2 = notchAng;

  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const wx = (i / (n - 1) * 2 - 1) * half;
      const wz = (j / (n - 1) * 2 - 1) * half;
      const r = Math.hypot(wx, wz);
      const ang = Math.atan2(wz, wx);
      const R = radiusAt(ang);
      const t = r / R;                       // 0 centre .. 1 rim

      // ---- interior landform --------------------------------------------
      let y = 0.95;
      y += noise.fbm(wx * 0.085 + 7.5, wz * 0.085 + 2.2, 5, 2.0, 0.50) * 1.05;
      y += noise.fbm(wx * 0.21 - 3.9, wz * 0.21 + 9.1, 4, 2.3, 0.48) * 0.34;
      y += noise.fbm(wx * 0.55 + 1.3, wz * 0.55 - 5.5, 2, 2.0, 0.5) * 0.07;

      // a raised plateau toward the middle keeps land above the waterline
      y += smoothstep(0.98, 0.34, t) * 1.25;

      // ---- mountains -----------------------------------------------------
      let mount = 0;
      for (const [px, pz, ph, pr] of PEAKS) {
        const d = Math.hypot(wx - px, wz - pz) / pr;
        mount = Math.max(mount, Math.pow(Math.max(0, 1 - d * d), 1.6) * ph);
      }
      mount *= 1 + noise.fbm(wx * 0.46 + 12, wz * 0.46 - 8, 3) * 0.26;
      y += mount;

      // ---- basins --------------------------------------------------------
      // The main lake is carved to a designed profile: a wide, gently shelving
      // beach ring, then a real bowl that holds about two units of water.
      const lakeR = Math.hypot((wx - 1.3) * 0.90, (wz + 0.9) * 1.05);
      const lakeCtrl = smoothstep(5.60, 4.30, lakeR);
      // radial bed profile: deep bowl -> sloping sides -> a wide flat bench that
      // only floods when the lake rises -> land climbing away behind it
      const lakeBed = -1.72
        + smoothstep(0.00, 2.05, lakeR) * 0.88
        + smoothstep(0.30, 2.60, lakeR) * 0.62
        + smoothstep(3.20, 3.80, lakeR) * 0.32
        + smoothstep(4.98, 5.32, lakeR) * 2.60
        + noise.fbm(wx * 0.62 + 4.1, wz * 0.62 - 2.2, 2) * 0.065 * smoothstep(4.7, 3.1, lakeR);
      y = lerp(y, lakeBed, lakeCtrl);

      // a low rocky islet breaking the surface off the north-east shore
      const isl = Math.hypot(wx - 2.55, wz + 1.55);
      const islet = smoothstep(1.15, 0.15, isl);
      const isleTop = 0.58 + 0.30 * (1 - isl / 1.15) + noise.fbm(wx * 2.2, wz * 2.2, 2) * 0.10;
      y = Math.max(y, lerp(y, isleTop, smoothstep(1.05, 0.45, isl)));

      // river channel from the lake to the rim
      const rd = Math.abs(wx - riverCurve(wz));
      const rw = 0.78 + noise.fbm(wz * 0.28 + 3, 0.7, 2) * 0.26;
      const riverBand = smoothstep(1.75, 0.0, rd - rw);
      const riverSpan = smoothstep(-0.6, 0.8, wz);
      y -= riverBand * riverSpan * 1.55;

      // northern brook feeding the lake
      const brook = Math.abs(wx + 1.9 + Math.sin(wz * 0.55) * 0.75);
      const brookMask = smoothstep(-1.4, -2.8, wz) * smoothstep(-7.4, -5.8, wz) * smoothstep(0.95, 0.0, brook);
      y -= brookMask * 0.8;

      // western pond
      y -= smoothstep(1.95, 0.55, Math.hypot(wx + 5.0, wz - 0.6)) * 1.6;

      // ---- shore shelf: a slim beach ring, then the cliff edge -----------
      const shelf = smoothstep(0.975, 0.90, t);

      // ---- cliff: the island falls away under its own edge ---------------
      const cliff = smoothstep(0.958, 1.028, t);
      y = lerp(y, -3.38, cliff);

      // A low earthen lip around the whole interior holds the lake in, except
      // at the spillway where the ground stays low so water pours off the rim.
      const lip = smoothstep(0.985, 0.905, t) * smoothstep(0.72, 0.87, t);
      const spillCut = 1 - smoothstep(0.075, 0.012, Math.abs(angDiff(ang, notchAng2)));
      y -= spillCut * smoothstep(0.70, 0.95, t) * 0.55;
      y += lip * 0.34;

      // ---- waterfall notch: a spillway cut through the southern rim ------
      const nearNotch = smoothstep(0.115, 0.02, Math.abs(angDiff(ang, notchAng2)));
      const notchDepth = nearNotch * smoothstep(0.74, 0.93, t);
      y -= notchDepth * 1.35;
      // a shallow notch also where the brook leaves the northern rim
      const notchN = smoothstep(0.075, 0.015, Math.abs(angDiff(ang, Math.atan2(-8.0, -1.9))));
      y -= notchN * smoothstep(0.93, 1.0, t) * 0.55;

      heights[j * n + i] = y;
    }
  }

  // ---- light smoothing (kills grid artefacts on the cliffs) --------------
  const tmp = new Float32Array(heights.length);
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      let sum = 0, cnt = 0;
      for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
        const ii = i + di, jj = j + dj;
        if (ii < 0 || jj < 0 || ii >= n || jj >= n) continue;
        const w = (di === 0 && dj === 0) ? 2.5 : 1;
        sum += heights[jj * n + ii] * w; cnt += w;
      }
      tmp[j * n + i] = sum / cnt;
    }
  }
  heights.set(tmp);

  let mn = Infinity, mx = -Infinity;
  for (let k = 0; k < heights.length; k++) { mn = Math.min(mn, heights[k]); mx = Math.max(mx, heights[k]); }

  return {
    heights, n, min: mn, max: mx,
    cliffRadius, radiusAt, radius: 8.45,
    notchAng, fill: 1.10,     // terrain mesh is built out to t = fill
  };
}

// Sample the height field bilinearly. x,z in world units. Returns world Y.
export function sampleHeight(terrain, x, z) {
  const { heights, n } = terrain;
  const half = WORLD_SIZE / 2;
  const fx = clamp((x + half) / WORLD_SIZE) * (n - 1);
  const fz = clamp((z + half) / WORLD_SIZE) * (n - 1);
  const i0 = Math.floor(fx), j0 = Math.floor(fz);
  const i1 = Math.min(n - 1, i0 + 1), j1 = Math.min(n - 1, j0 + 1);
  const tx = fx - i0, tz = fz - j0;
  const h00 = heights[j0 * n + i0], h10 = heights[j0 * n + i1];
  const h01 = heights[j1 * n + i0], h11 = heights[j1 * n + i1];
  return lerp(lerp(h00, h10, tx), lerp(h01, h11, tx), tz);
}

// Walk outward from the lake centre along a bearing and return the last point
// that is still under water plus the first point that is dry. Used to place
// shoreline props that must sit exactly where the water meets the beach.
export function findShore(terrain, level, bearing, startR = 0.4, maxR = 9.2) {
  const cx = 1.3, cz = -0.9;
  const dx = Math.cos(bearing), dz = Math.sin(bearing);
  let lastWet = null;
  for (let r = startR; r <= maxR; r += 0.035) {
    const x = cx + dx * r, z = cz + dz * r;
    const y = sampleHeight(terrain, x, z);
    if (y < level - 0.005) lastWet = { x, z, y };
    else if (lastWet) return { x, z, y, wet: lastWet };
  }
  return null;
}

// Height -> water-depth style normalization used by shaders/species
export const Y_SCALE = 1;
export const Y_OFFSET = 0;
export function heightToY(h) { return h * Y_SCALE + Y_OFFSET; }
export function yToHeight(y) { return (y - Y_OFFSET) / Y_SCALE; }

// ---------------------------------------------------------------------------
// The ecology model
// ---------------------------------------------------------------------------
export class WorldState {
  constructor(terrain) {
    this.terrain = terrain;
    this.reset();
  }

  reset() {
    this.time = 7.4;          // in-world hours
    this.timeScale = 1;       // set by the UI: faster clocks reach deeper into the day
    this.day = 0;             // day counter
    this.rain = 0.22;
    this.temp = 0.56;
    this.wind = 0.25;
    this.targetRain = this.rain;
    this.targetTemp = this.temp;
    this.targetWind = this.wind;

    // Water system — waterLevel is world Y
    this.waterLevel = WATER_BASE;
    this.soilMoisture = 0.56;
    this.riverFlow = 0.5;
    this.flooding = 0;

    // Vegetation fields
    const N = GRID * GRID;
    this.grass = new Float32Array(N).fill(0.7);
    this.trees = new Float32Array(N).fill(0.8);
    this.wildflowers = new Float32Array(N).fill(0.4);
    this.burn = new Float32Array(N).fill(0);
    this.growth = 0.78;
    this.scorched = 0;

    // Wildlife populations 0..1
    this.birds = 0.72;
    this.fish = 0.7;
    this.deer = 0.72;
    this.fireflies = 0.5;

    // Disturbances
    this.storm = 0;
    this.stormTimer = 0;
    this.stormPeak = 0;
    this.fireActive = 0;
    this.flash = 0;
    this.emptyLakeDays = 0;

    // hydrological connectivity mask (recomputed as the water level moves)
    this.waterMask = new Uint8Array(GRID * GRID);
    this.waterMaskLevel = -999;
    this.waterMaskDirty = true;

    this.season = seasonFor(this.temp, 0);
    this.weather = 'calm';
    this.health = 0.8;
    this.discoveries = new Set();
    this.maxScorch = 0;
    this.droughtDays = 0;
    this.wetDays = 0;
    this._vegAcc = 0;
    this.recovering = 0;
  }

  setTarget(field, value) {
    if (field === 'rain') this.targetRain = value;
    if (field === 'temp') this.targetTemp = value;
    if (field === 'wind') this.targetWind = value;
  }

  triggerStorm() {
    this.stormTimer = 26;
    this.stormPeak = 1;
    this.targetRain = 0.94;
    this.targetWind = 0.88;
  }

  triggerDrought() {
    this.targetRain = 0.03;
    this.targetTemp = Math.min(1, this.targetTemp + 0.30);
    this.targetWind = Math.max(this.targetWind, 0.45);
    this.stormTimer = 0;
  }

  triggerFire() {
    if (this.soilMoisture > 0.55) return 'damp';
    if (this.fireActive > 0.05) return 'burning';
    this.fireActive = 0.85;
    this.targetRain = 0.03;
    return 'ignited';
  }

  update(dt, speed) {
    const sdt = dt * speed;
    // timeScale: the idle clock runs the sun a little faster at high speeds so
    // a patient viewer actually sees dusk, night and the turning seasons
    this.time += sdt * 0.75 * (this.timeScale || 1);
    while (this.time >= 24) { this.time -= 24; this.day++; }

    const ease = (cur, tgt, rate) => cur + (tgt - cur) * Math.min(1, dt * rate);
    this.rain = ease(this.rain, this.targetRain, 0.9);
    this.temp = ease(this.temp, this.targetTemp, 0.7);
    this.wind = ease(this.wind, this.targetWind, 1.1);

    // --- storm lifecycle
    if (this.stormTimer > 0) {
      this.stormTimer -= dt;
      this.storm = clamp(this.storm + dt * 1.1, 0, 1);
      this.targetRain = Math.max(this.targetRain, 0.9);
      this.targetWind = Math.max(this.targetWind, 0.82);
      if (this.stormTimer <= 0) { this.stormTimer = 0; this.stormPeak = 0; }
      this.flash = Math.max(0, this.flash - dt * 5);
      if (Math.random() < dt * 0.30) this.flash = 1;
    } else {
      this.storm = clamp(this.storm - dt * 0.55, 0, 1);
      this.flash = Math.max(0, this.flash - dt * 6);
    }

    const effRain = clamp(this.rain + this.storm * 0.30);

    // --- WATER BALANCE (world Y units)
    // calibrated so calm rain settles near the riverbanks, storms flood, and
    // a long dry spell nearly empties the lake
    const evap = (0.004 + this.temp * 0.011 + this.wind * 0.004) * (1 - this.storm * 0.6);
    const lakeArea = 1 + (this.waterLevel - WATER_BASE) * 1.1;
    const inflow = Math.pow(effRain, 0.8) * 0.0220 / Math.max(0.7, lakeArea);
    // ground water drains away toward the natural low stand
    const drain = Math.max(0, this.waterLevel - 0.06) * 0.030;
    this.waterLevel = clamp(this.waterLevel + (inflow - drain - evap * 0.020) * sdt, 0.02, 0.78);

    // soil moisture
    // Soil moisture relaxes toward an equilibrium set by rain, heat and wind.
    const soilTarget = clamp(
      0.25 + effRain * 1.05
      - Math.max(0, this.temp - 0.5) * 0.9
      + Math.max(0, 0.5 - this.temp) * 0.35
      - this.wind * 0.15,
      0.01, 1.0
    );
    this.soilTarget = soilTarget;
    this.soilMoisture = clamp(
      this.soilMoisture + (soilTarget - this.soilMoisture) * Math.min(1, sdt * 0.55), 0.01, 1.0);

    this.updateWaterMask();
    this.riverFlow = clamp(0.28 + this.waterLevel * 0.7 + effRain * 0.3);
    this.flooding = smoothstep(0.40, 0.66, this.waterLevel);

    // --- season & growth
    this.season = seasonFor(this.temp, this.day * 24 + this.time);
    const seasonGrow = { winter: 0.22, spring: 1.0, summer: 0.92, autumn: 0.5 }[this.season];

    const growthRate = (this.soilMoisture * 0.55 + 0.10) * seasonGrow * 0.045;
    const senescence = 0.010 + (this.season === 'winter' ? 0.028 : 0) + (this.soilMoisture < 0.18 ? 0.05 : 0);
    this.growth = clamp(this.growth + (growthRate - senescence) * sdt * 0.45, 0, 1);

    // --- wildfire
    if (this.fireActive > 0) {
      const spread = 0.55 * (1 - this.soilMoisture) * (0.25 + this.wind) * (0.15 + this.growth);
      const doused = effRain * 0.30;
      this.fireActive = clamp(this.fireActive + (spread - doused) * sdt * 0.7, 0, 1);
      const burnDelta = this.fireActive * 0.14 * sdt;
      this.growth = clamp(this.growth - burnDelta * 0.9, 0, 1);
      this.scorched = clamp(this.scorched + burnDelta * (0.42 * Math.max(0, 1 - this.scorched / 0.34)));
      this.deer = clamp(this.deer - burnDelta * 0.02, 0.03, 1);
      this.birds = clamp(this.birds - burnDelta * 0.014, 0.03, 1);
      // burn the field near the fire front
      this._applyBurn(burnDelta * 0.55);
      if (this.fireActive <= 0.02) { this.fireActive = 0; this.recovering = 8; }
    }

    this.maxScorch = Math.max(this.maxScorch, this.scorched);
    this.scorched = clamp(this.scorched - 0.0035 * sdt * (this.season === 'spring' ? 3 : this.season === 'summer' ? 1.6 : 0.8));
    if (this.maxScorch > 0.08) {
      this.recovering = Math.max(0, this.recovering - sdt * 0.3);
    }

    // bookkeeping for discovery hooks
    if (this.soilMoisture < 0.16) this.droughtDays += dt / 8; else this.droughtDays = Math.max(0, this.droughtDays - dt * 0.2);
    if (this.rain > 0.7) this.wetDays += dt / 8; else this.wetDays = Math.max(0, this.wetDays - dt * 0.2);
    if (this.waterLevel < 0.06) this.emptyLakeDays += dt / 8; else this.emptyLakeDays = Math.max(0, this.emptyLakeDays - dt * 0.4);

    // --- vegetation field
    this._vegAcc += sdt;
    if (this._vegAcc > 0.30) { this._vegAcc = 0; this.updateVegetationField(seasonGrow); }

    // --- wildlife
    const birdIdeal = this.growth * (1 - this.wind * 0.55) * (1 - this.storm * 0.9) * (0.25 + this.temp * 0.85);
    const fishIdeal = smoothstep(0.06, 0.26, this.waterLevel) * (1 - this.storm * 0.45) * (0.3 + this.temp * 0.65) * (1 - this.flooding * 0.3);
    const deerIdeal = this.growth * (1 - this.soilMoisture * 0.1) * (0.18 + this.temp * 0.9) * (1 - this.storm * 0.65);
    this.birds = clamp(lerp(this.birds, birdIdeal * 1.1, dt * 0.30), 0, 1);
    this.fish = clamp(lerp(this.fish, fishIdeal * 1.05, dt * 0.22), 0, 1);
    this.deer = clamp(lerp(this.deer, deerIdeal * 1.12, dt * 0.18), 0.02, 1);

    const dusk = this.time > 18.0 && this.time < 22.5;
    const ffIdeal = dusk ? (0.35 + this.growth * 0.55) * (1 - this.rain * 0.85) * (0.45 + this.temp * 0.55) : 0;
    this.fireflies = clamp(lerp(this.fireflies, ffIdeal, dt * 0.55), 0, 1);

    const h = this.growth * 0.42 + smoothstep(0.05, 0.3, this.waterLevel) * 0.18 +
      this.birds * 0.13 + this.deer * 0.13 + this.fish * 0.08 + (1 - this.scorched) * 0.06;
    this.health = clamp(lerp(this.health, h, dt * 0.6));

    if (this.storm > 0.4) this.weather = 'storm';
    else if (this.fireActive > 0.15) this.weather = 'fire';
    else if (this.rain > 0.6) this.weather = 'rain';
    else if (this.soilMoisture < 0.18) this.weather = 'drought';
    else if (this.temp < 0.22) this.weather = 'frost';
    else this.weather = 'calm';
  }

  _applyBurn(amount) {
    const n = GRID;
    const terr = this.terrain;
    // Spread from a random dry land seed each tick — simple but reads as a front
    for (let t = 0; t < 26; t++) {
      const idx = Math.floor(Math.random() * n * n);
      const h = terr.heights[idx];
      if (h < this.waterLevel + 0.05) continue;
      this.burn[idx] = Math.min(1, this.burn[idx] + amount * 7);
      this.trees[idx] *= Math.max(0, 1 - amount * 1.4);
      this.grass[idx] *= Math.max(0, 1 - amount * 1.1);
      this.wildflowers[idx] *= Math.max(0, 1 - amount * 1.6);
    }
  }

  updateVegetationField(seasonGrow) {
    const n = GRID;
    const terr = this.terrain;
    const step = 3;
    const moisture = this.soilMoisture;
    const growth = this.growth;
    const isWinter = this.season === 'winter';
    const waterY = this.waterLevel;

    for (let j = 0; j < n; j += step) {
      for (let i = 0; i < n; i += step) {
        const idx = j * n + i;
        const h = terr.heights[idx];
        const aboveWater = h - waterY;
        const burnFactor = 1 - this.burn[idx] * 0.92;

        const land = smoothstep(0.04, 0.30, aboveWater);
        const notPeak = smoothstep(4.6, 2.6, h);

        const treeTarget = land * notPeak * smoothstep(0.0, 0.45, growth) * (isWinter ? 0.55 : 1) * 0.95;
        this.trees[idx] = lerp(this.trees[idx], treeTarget * burnFactor, 0.12);

        const grassTarget = land * (0.3 + growth * 0.8) * (isWinter ? 0.45 : 1);
        this.grass[idx] = lerp(this.grass[idx], grassTarget * burnFactor, 0.14);

        const bloom = (isWinter ? 0.04 : 1) * moisture * growth * (this.season === 'autumn' ? 0.45 : 1);
        const wfTarget = land * notPeak * bloom * (this.season === 'spring' ? 1.2 : 1);
        this.wildflowers[idx] = lerp(this.wildflowers[idx], wfTarget * burnFactor, 0.10);

        this.burn[idx] = Math.max(0, this.burn[idx] - 0.0008 * (isWinter ? 0.4 : 1));
      }
    }
  }

  // -----------------------------------------------------------------------
  // Flood connectivity: water is whatever below-level ground is connected to
  // the lake. Rising water spills into new basins; falling water strands and
  // dries them. This is what makes floods and drought legible.
  // -----------------------------------------------------------------------
  updateWaterMask() {
    if (Math.abs(this.waterLevel - this.waterMaskLevel) < 0.0035 && !this.waterMaskDirty) return;
    this.waterMaskLevel = this.waterLevel;
    this.waterMaskDirty = false;

    const n = GRID;
    const h = this.terrain.heights;
    const level = this.waterLevel + 0.004;
    const mask = this.waterMask;
    mask.fill(0);

    // seeds: lake centre, pond centre and the river mouth
    const toCell = (x, z) => {
      const half = WORLD_SIZE / 2;
      const i = Math.round((x + half) / WORLD_SIZE * (n - 1));
      const j = Math.round((z + half) / WORLD_SIZE * (n - 1));
      if (i < 0 || j < 0 || i >= n || j >= n) return -1;
      return j * n + i;
    };
    const seeds = [
      toCell(1.5, -0.6), toCell(-5.0, 0.6), toCell(1.1, 4.2), toCell(0.9, 7.2),
    ].filter(k => k >= 0 && h[k] < level);

    const half = WORLD_SIZE / 2;
    const notch = this.terrain.notchAng;
    const insideIsland = (i, j) => {
      const x = (i / (n - 1) * 2 - 1) * half;
      const z = (j / (n - 1) * 2 - 1) * half;
      const r = Math.hypot(x, z);
      const ang = Math.atan2(z, x);
      const R = this.terrain.radiusAt(ang);
      // water is confined to the interior; only the spillway notch reaches the rim
      let d = Math.abs(ang - notch) % (Math.PI * 2);
      if (d > Math.PI) d = Math.PI * 2 - d;
      const limit = d < 0.10 ? 0.905 : 0.875;
      return r < R * limit;
    };

    const stack = seeds.slice();
    for (const k of seeds) mask[k] = 1;
    while (stack.length) {
      const k = stack.pop();
      const i = k % n, j = (k / n) | 0;
      for (let d = 0; d < 4; d++) {
        const ni = i + (d === 0 ? 1 : d === 1 ? -1 : 0);
        const nj = j + (d === 2 ? 1 : d === 3 ? -1 : 0);
        if (ni < 0 || nj < 0 || ni >= n || nj >= n) continue;
        const nk = nj * n + ni;
        if (mask[nk]) continue;
        if (h[nk] >= level) continue;
        if (!insideIsland(ni, nj)) continue;
        mask[nk] = 1;
        stack.push(nk);
      }
    }
    this.waterCellCount = 0;
    for (let k = 0; k < mask.length; k++) this.waterCellCount += mask[k];
  }

  isSubmerged(x, z) {
    return sampleHeight(this.terrain, x, z) < this.waterLevel;
  }

  timeOfDayLabel() {
    const t = this.time;
    if (t < 4.5) return 'Night';
    if (t < 6.5) return 'Dawn';
    if (t < 11) return 'Morning';
    if (t < 14.5) return 'Midday';
    if (t < 17) return 'Afternoon';
    if (t < 19.5) return 'Dusk';
    return 'Night';
  }

  maybeDiscover(id, text) {
    if (this.discoveries.has(id)) return null;
    this.discoveries.add(id);
    return text;
  }
}
