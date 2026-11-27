// Procedural ambient audio that responds to ecosystem state.
// Uses Web Audio API directly — no external samples.

export class AmbientAudio {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.windNode = null;
    this.windGain = null;
    this.rainNode = null;
    this.rainGain = null;
    this.waterNode = null;
    this.waterGain = null;
    this.birdNodes = [];
    this.cricketNode = null;
    this.cricketGain = null;
    this.thunderTimer = 0;
    this.enabled = false;
    this.state = { wind: 0.25, rain: 0.2, time: 0.25, storm: 0 };
  }

  start() {
    if (this.ctx) return;
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      this.ctx = new Ctx();
    } catch (e) { return; }
    this.master = this.ctx.createGain();
    this.master.gain.value = 0.35;
    // Soft compressor to keep ambience gentle
    const comp = this.ctx.createDynamicsCompressor();
    comp.threshold.value = -18; comp.knee.value = 20;
    comp.ratio.value = 3; comp.attack.value = 0.05; comp.release.value = 0.3;
    this.master.connect(comp);
    comp.connect(this.ctx.destination);
    this.buildWind();
    this.buildRain();
    this.buildWater();
    this.buildCrickets();
    this.enabled = true;
  }

  resume() {
    if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume();
  }

  buildWind() {
    // Pinkish noise through a low-pass with modulated frequency
    const bufSize = 2 * this.ctx.sampleRate;
    const buf = this.ctx.createBuffer(1, bufSize, this.ctx.sampleRate);
    const data = buf.getChannelData(0);
    let b0 = 0, b1 = 0, b2 = 0;
    for (let i = 0; i < bufSize; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.99765 * b0 + white * 0.0990460;
      b1 = 0.96300 * b1 + white * 0.2965164;
      b2 = 0.57000 * b2 + white * 1.0526913;
      data[i] = (b0 + b1 + b2 + white * 0.1848) * 0.15;
    }
    const src = this.ctx.createBufferSource();
    src.buffer = buf; src.loop = true; src.start();
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass'; filter.frequency.value = 600; filter.Q.value = 0.8;
    const lfo = this.ctx.createOscillator();
    lfo.frequency.value = 0.15;
    const lfoGain = this.ctx.createGain(); lfoGain.gain.value = 300;
    lfo.connect(lfoGain); lfoGain.connect(filter.frequency); lfo.start();
    const gain = this.ctx.createGain(); gain.gain.value = 0;
    src.connect(filter); filter.connect(gain); gain.connect(this.master);
    this.windNode = { src, filter, lfo, lfoGain };
    this.windGain = gain;
  }

  buildRain() {
    const bufSize = 1 * this.ctx.sampleRate;
    const buf = this.ctx.createBuffer(1, bufSize, this.ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < bufSize; i++) data[i] = (Math.random() * 2 - 1) * 0.3;
    const src = this.ctx.createBufferSource();
    src.buffer = buf; src.loop = true; src.start();
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'highpass'; filter.frequency.value = 800;
    const gain = this.ctx.createGain(); gain.gain.value = 0;
    src.connect(filter); filter.connect(gain); gain.connect(this.master);
    this.rainNode = { src, filter };
    this.rainGain = gain;
  }

  buildWater() {
    // Gentle babble: modulated noise
    const bufSize = 1 * this.ctx.sampleRate;
    const buf = this.ctx.createBuffer(1, bufSize, this.ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < bufSize; i++) data[i] = Math.random() * 2 - 1;
    const src = this.ctx.createBufferSource();
    src.buffer = buf; src.loop = true; src.start();
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass'; bp.frequency.value = 500; bp.Q.value = 1.2;
    const lfo = this.ctx.createOscillator();
    lfo.frequency.value = 0.3;
    const lfoGain = this.ctx.createGain(); lfoGain.gain.value = 180;
    lfo.connect(lfoGain); lfoGain.connect(bp.frequency); lfo.start();
    const gain = this.ctx.createGain(); gain.gain.value = 0.08;
    src.connect(bp); bp.connect(gain); gain.connect(this.master);
    this.waterNode = { src, bp, lfo };
    this.waterGain = gain;
  }

  buildCrickets() {
    // Evenings: cricket-like pulse (fast triangle chirps)
    const gain = this.ctx.createGain(); gain.gain.value = 0;
    gain.connect(this.master);
    this.cricketGain = gain;
    this.cricketNode = { gain, active: false, lastChirp: 0 };
  }

  chirp(freq, dur, vol) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = 'triangle';
    const g = this.ctx.createGain();
    osc.frequency.setValueAtTime(freq * 1.6, t);
    osc.frequency.exponentialRampToValueAtTime(freq, t + dur);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    osc.connect(g); g.connect(this.master);
    osc.start(t); osc.stop(t + dur + 0.05);
  }

  birdCall() {
    if (!this.ctx || Math.random() > 0.3) return;
    const t = this.ctx.currentTime;
    const base = 1200 + Math.random() * 800;
    const osc = this.ctx.createOscillator();
    osc.type = 'sine';
    const g = this.ctx.createGain();
    const lfo = this.ctx.createOscillator();
    lfo.frequency.value = 12; const lfoG = this.ctx.createGain(); lfoG.gain.value = 180;
    lfo.connect(lfoG); lfoG.connect(osc.frequency); lfo.start(t);
    osc.frequency.setValueAtTime(base, t);
    for (let i = 0; i < 3 + Math.random() * 3; i++) {
      const ti = t + i * 0.12 + Math.random() * 0.05;
      osc.frequency.linearRampToValueAtTime(base + (Math.random() - 0.3) * 400, ti + 0.08);
    }
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.08, t + 0.05);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.7);
    osc.connect(g); g.connect(this.master);
    osc.start(t); osc.stop(t + 0.8);
    lfo.stop(t + 0.8);
  }

  thunder() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const bufSize = Math.floor(this.ctx.sampleRate * 2.5);
    const buf = this.ctx.createBuffer(1, bufSize, this.ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < bufSize; i++) {
      const env = Math.pow(1 - i / bufSize, 2);
      data[i] = (Math.random() * 2 - 1) * env * 0.8;
    }
    const src = this.ctx.createBufferSource(); src.buffer = buf;
    const lp = this.ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 120;
    const g = this.ctx.createGain(); g.gain.value = 0.6;
    src.connect(lp); lp.connect(g); g.connect(this.master);
    src.start(t);
  }

  update(s, dt) {
    if (!this.enabled) return;
    // Wind volume: scales with wind slider, louder in storms
    const windVol = Math.min(0.35, Math.pow(s.wind, 1.5) * 0.35 + s.storm * 0.25);
    this.windGain.gain.setTargetAtTime(windVol, this.ctx.currentTime, 0.5);
    this.windNode.filter.frequency.setTargetAtTime(300 + s.wind * 900 + s.storm * 400, this.ctx.currentTime, 0.5);

    // Rain volume
    const rainVol = Math.min(0.25, Math.pow(s.rain, 1.2) * 0.22 + s.storm * 0.2);
    this.rainGain.gain.setTargetAtTime(rainVol, this.ctx.currentTime, 0.4);

    // Water: constant gentle, louder with more water/rain
    this.waterGain.gain.setTargetAtTime(0.05 + s.waterLevel * 0.1 + s.rain * 0.06, this.ctx.currentTime, 0.8);

    // Crickets/birds depend on time of day and weather
    // s.time is 0..1: 0=midnight, 0.25=dawn, 0.5=noon, 0.75=dusk
    const isDay = s.time > 0.2 && s.time < 0.8;
    const isDawn = s.time > 0.2 && s.time < 0.35;
    const isDusk = s.time > 0.7 && s.time < 0.85;
    const isNight = s.time < 0.2 || s.time > 0.85;
    const calmForBirds = s.rain < 0.4 && s.storm < 0.3;

    // Crickets at night
    const cricketVol = isNight && s.rain < 0.5 ? 0.12 : 0;
    this.cricketGain.gain.setTargetAtTime(cricketVol, this.ctx.currentTime, 2);
    if (cricketVol > 0.05) {
      const now = performance.now() / 1000;
      if (now - this.cricketNode.lastChirp > 0.08 + Math.random() * 0.15) {
        this.chirp(4000 + Math.random() * 800, 0.04, 0.1);
        this.cricketNode.lastChirp = now;
      }
    }

    // Birds during daytime, especially dawn/dusk, when not storming
    if ((isDawn || isDusk || (isDay && calmForBirds)) && Math.random() < 0.008 + (isDawn ? 0.01 : 0)) {
      this.birdCall();
    }

    // Thunder during storms
    if (s.storm > 0.5) {
      this.thunderTimer -= dt;
      if (this.thunderTimer <= 0) {
        this.thunder();
        this.thunderTimer = 3 + Math.random() * 6;
      }
    } else this.thunderTimer = 1;
  }
}
