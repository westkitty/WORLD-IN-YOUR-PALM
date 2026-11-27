// Sky dome, celestial bodies, atmosphere and lighting rig.
import * as THREE from '../vendor/three.module.min.js';

const TAU = Math.PI * 2;

const SKY_VERT = /* glsl */`
varying vec3 vDir;
void main() {
  vDir = normalize(position);
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
}
`;

const SKY_FRAG = /* glsl */`
precision highp float;
varying vec3 vDir;
uniform vec3 uZenith, uHorizon, uGround;
uniform vec3 uSunDir, uSunColor, uMoonDir;
uniform float uSunIntensity, uNight, uTime, uStorm, uHaze, uCloud;

float hash(vec3 p){ p = fract(p * 0.3183099 + vec3(0.71,0.113,0.419)); p *= 17.0; return fract(p.x*p.y*p.z*(p.x+p.y+p.z)); }
float hash2(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x*p.y); }
float vnoise(vec2 p){
  vec2 i = floor(p), f = fract(p);
  f = f*f*(3.0-2.0*f);
  float a=hash2(i), b=hash2(i+vec2(1,0)), c=hash2(i+vec2(0,1)), d=hash2(i+vec2(1,1));
  return mix(mix(a,b,f.x), mix(c,d,f.x), f.y);
}
float fbm2(vec2 p){
  float s=0.0, a=0.55;
  for(int i=0;i<5;i++){ s += a*vnoise(p); p = p*2.03 + 11.7; a *= 0.5; }
  return s;
}

void main() {
  vec3 d = normalize(vDir);
  float h = d.y;

  // --- vertical gradient -------------------------------------------------
  vec3 col = mix(uHorizon, uZenith, pow(smoothstep(-0.02, 0.55, h), 0.72));

  // --- sun: broad scattering, tight glow, disc ---------------------------
  float sunDot = max(dot(d, uSunDir), 0.0);
  float glow = pow(sunDot, 8.0) * 0.16 + pow(sunDot, 60.0) * 0.55 + pow(sunDot, 500.0) * 1.2;
  col += uSunColor * glow * uSunIntensity;
  float disc = smoothstep(0.99930, 0.99975, sunDot);
  col += uSunColor * disc * 6.0 * uSunIntensity;

  // --- moon --------------------------------------------------------------
  float moonDot = max(dot(d, uMoonDir), 0.0);
  float moonDisc = smoothstep(0.99935, 0.99980, moonDot);
  col += vec3(0.80, 0.86, 1.0) * moonDisc * 2.6 * uNight;
  col += vec3(0.30, 0.40, 0.62) * pow(moonDot, 120.0) * 0.55 * uNight;

  // --- stars -------------------------------------------------------------
  if (uNight > 0.01) {
    vec3 sp = d * 260.0;
    float s = hash(floor(sp));
    float star = pow(s, 60.0) * 5.0;
    float tw = 0.60 + 0.40 * sin(uTime * 2.0 + s * 90.0);
    col += vec3(0.86, 0.92, 1.0) * star * tw * uNight * smoothstep(-0.02, 0.22, h) * (1.0 - uStorm * 0.9);
    // faint milky band
    float band = smoothstep(0.06, 0.0, abs(d.y - 0.35 + d.x * 0.25));
    col += vec3(0.16, 0.18, 0.26) * band * uNight * 0.5 * (1.0 - uStorm);
  }

  // --- high cirrus, projected onto the dome ------------------------------
  if (h > 0.015) {
    vec2 cp = d.xz / max(0.05, h) * 0.55;
    cp += vec2(uTime * 0.006, uTime * 0.0035);
    float c1 = fbm2(cp * 0.9);
    float c2 = fbm2(cp * 2.4 + 7.0);
    float cirrus = smoothstep(0.52, 0.92, c1 * 0.72 + c2 * 0.28);
    cirrus *= smoothstep(0.02, 0.30, h) * (1.0 - uNight * 0.75);
    float lit = pow(max(dot(d, uSunDir), 0.0), 3.0);
    vec3 cloudCol = mix(uHorizon * 1.12, uSunColor, 0.30 + lit * 0.5);
    col = mix(col, cloudCol, cirrus * (0.16 + uCloud * 0.55) * uHaze);
  }

  // --- below the horizon: a deep atmospheric void ------------------------
  vec3 below = mix(uGround * 1.45, uGround * 0.30, smoothstep(-0.05, -0.95, h));
  col = mix(col, below, smoothstep(0.012, -0.32, h));
  // a soft pool of warm light beneath the floating island
  float under = smoothstep(0.05, -0.55, h);
  col += uSunColor * under * 0.06 * uSunIntensity;
  col += vec3(0.10, 0.20, 0.32) * under * uNight * 0.5;

  // --- storm / haze ------------------------------------------------------
  col = mix(col, vec3(0.26, 0.28, 0.32), uStorm * 0.62 * smoothstep(0.9, -0.1, abs(h)));
  col = mix(col, uHorizon * 1.02, smoothstep(0.10, -0.03, abs(h)) * 0.22 * uHaze);

  gl_FragColor = vec4(col, 1.0);
}
`;

export class Sky {
  constructor(scene, renderer) {
    this.scene = scene;
    this.uniforms = {
      uZenith: { value: new THREE.Color('#2a4d7a') },
      uHorizon: { value: new THREE.Color('#9fc0d8') },
      uGround: { value: new THREE.Color('#1b1c22') },
      uSunDir: { value: new THREE.Vector3(0.4, 0.7, 0.3) },
      uSunColor: { value: new THREE.Color('#fff2d6') },
      uMoonDir: { value: new THREE.Vector3(-0.4, 0.6, -0.5) },
      uSunIntensity: { value: 1 },
      uNight: { value: 0 },
      uTime: { value: 0 },
      uStorm: { value: 0 },
      uHaze: { value: 1 },
      uCloud: { value: 0.35 },
    };
    const mat = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      vertexShader: SKY_VERT,
      fragmentShader: SKY_FRAG,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
    });
    this.dome = new THREE.Mesh(new THREE.SphereGeometry(160, 48, 32), mat);
    this.dome.frustumCulled = false;
    this.dome.renderOrder = -1000;
    scene.add(this.dome);

    // --- lights ---------------------------------------------------------
    this.sun = new THREE.DirectionalLight(0xfff0d8, 2.1);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(1536, 1536);
    this.sun.shadow.camera.near = 1;
    this.sun.shadow.camera.far = 52;
    const d = 13;
    this.sun.shadow.camera.left = -d;
    this.sun.shadow.camera.right = d;
    this.sun.shadow.camera.top = d;
    this.sun.shadow.camera.bottom = -d;
    this.sun.shadow.bias = -0.0009;
    this.sun.shadow.normalBias = 0.09;
    this.sun.shadow.radius = 3;
    scene.add(this.sun);
    scene.add(this.sun.target);

    this.hemi = new THREE.HemisphereLight(0xa8c8e8, 0x4a3f33, 0.85);
    scene.add(this.hemi);

    this.fill = new THREE.DirectionalLight(0x88a8d0, 0.35);
    this.fill.position.set(-6, 5, -8);
    scene.add(this.fill);

    // warm counter-light for the handcrafted-diorama look
    this.bounce = new THREE.PointLight(0xffb060, 0, 12, 2.2);
    this.bounce.position.set(3, -5.5, 7);
    scene.add(this.bounce);

    this.fog = new THREE.FogExp2(0x8fa8bd, 0.012);
    scene.fog = this.fog;

    // palette keyframes through the day
    this.palette = {
      night:   { zen: '#0a1430', hor: '#22314f', gnd: '#1a2842', sun: '#b6cce8', hemiSky: '#4a6088', hemiGnd: '#3a3038', light: 0.62, fog: '#1e2a40' },
      dawn:    { zen: '#3b4a72', hor: '#e0a175', gnd: '#2b2836', sun: '#ffc48a', hemiSky: '#7b8ab0', hemiGnd: '#3a2c22', light: 1.35, fog: '#8b7a80' },
      day:     { zen: '#1d4f8c', hor: '#a9c8de', gnd: '#33405a', sun: '#fff4dc', hemiSky: '#a8c8e8', hemiGnd: '#7a6248', light: 2.25, fog: '#a2bdd2' },
      dusk:    { zen: '#2b3560', hor: '#e8875c', gnd: '#282438', sun: '#ff9a5e', hemiSky: '#6a7098', hemiGnd: '#3a2a20', light: 1.1, fog: '#8a6f74' },
    };
  }

  // deterministic time-of-day lighting
  update(state, dt, camera) {
    const u = this.uniforms;
    const hour = state.time;
    // sun angle: 06:00 sunrise at +X horizon, 18:00 sunset at -X
    const theta = ((hour - 6) / 12) * Math.PI;
    const sunDir = new THREE.Vector3(Math.cos(theta) * 0.85, Math.sin(theta), 0.32).normalize();
    const moonDir = sunDir.clone().multiplyScalar(-1);
    moonDir.y = Math.abs(moonDir.y) * 0.8 + 0.15;
    moonDir.normalize();

    const elev = sunDir.y;
    const night = THREE.MathUtils.smoothstep(-elev, -0.02, 0.22);
    const dayness = THREE.MathUtils.smoothstep(elev, -0.12, 0.25);
    const duskness = Math.max(0, 1 - Math.abs(elev) * 4.5) * (elev > -0.25 ? 1 : 0);

    // blend palette by sun elevation
    const P = this.palette;
    const blend = (a, b, t, key, isColor) => {
      if (isColor) return new THREE.Color(a[key]).lerp(new THREE.Color(b[key]), t);
      return a[key] + (b[key] - a[key]) * t;
    };
    let zen, hor, gnd, sunCol, hemiSky, hemiGnd, lightI, fogCol;
    if (elev > 0.30) {
      zen = blend(P.day, P.day, 0, 'zen', true);
      hor = blend(P.day, P.day, 0, 'hor', true);
      gnd = blend(P.day, P.day, 0, 'gnd', true);
      sunCol = new THREE.Color(P.day.sun);
      hemiSky = new THREE.Color(P.day.hemiSky);
      hemiGnd = new THREE.Color(P.day.hemiGnd);
      lightI = P.day.light;
      fogCol = new THREE.Color(P.day.fog);
    } else if (elev > 0.02) {
      const t = THREE.MathUtils.smoothstep(elev, 0.02, 0.30);
      zen = new THREE.Color(P.dawn.zen).lerp(new THREE.Color(P.day.zen), t);
      hor = new THREE.Color(P.dawn.hor).lerp(new THREE.Color(P.day.hor), t);
      gnd = new THREE.Color(P.dawn.gnd).lerp(new THREE.Color(P.day.gnd), t);
      sunCol = new THREE.Color(P.dawn.sun).lerp(new THREE.Color(P.day.sun), t);
      hemiSky = new THREE.Color(P.dawn.hemiSky).lerp(new THREE.Color(P.day.hemiSky), t);
      hemiGnd = new THREE.Color(P.dawn.hemiGnd).lerp(new THREE.Color(P.day.hemiGnd), t);
      lightI = P.dawn.light + (P.day.light - P.dawn.light) * t;
      fogCol = new THREE.Color(P.dawn.fog).lerp(new THREE.Color(P.day.fog), t);
    } else if (elev > -0.16) {
      const t = THREE.MathUtils.smoothstep(elev, -0.16, 0.02);
      zen = new THREE.Color(P.dusk.zen).lerp(new THREE.Color(P.dawn.zen), t);
      hor = new THREE.Color(P.dusk.hor).lerp(new THREE.Color(P.dawn.hor), t);
      gnd = new THREE.Color(P.dusk.gnd).lerp(new THREE.Color(P.dawn.gnd), t);
      sunCol = new THREE.Color(P.dusk.sun).lerp(new THREE.Color(P.dawn.sun), t);
      hemiSky = new THREE.Color(P.dusk.hemiSky).lerp(new THREE.Color(P.dawn.hemiSky), t);
      hemiGnd = new THREE.Color(P.dusk.hemiGnd).lerp(new THREE.Color(P.dawn.hemiGnd), t);
      lightI = P.dusk.light + (P.dawn.light - P.dusk.light) * t;
      fogCol = new THREE.Color(P.dusk.fog).lerp(new THREE.Color(P.dawn.fog), t);
    } else {
      const t = THREE.MathUtils.smoothstep(elev, -0.5, -0.16);
      zen = new THREE.Color(P.night.zen).lerp(new THREE.Color(P.dusk.zen), t);
      hor = new THREE.Color(P.night.hor).lerp(new THREE.Color(P.dusk.hor), t);
      gnd = new THREE.Color(P.night.gnd).lerp(new THREE.Color(P.dusk.gnd), t);
      sunCol = new THREE.Color(P.night.sun).lerp(new THREE.Color(P.dusk.sun), t);
      hemiSky = new THREE.Color(P.night.hemiSky).lerp(new THREE.Color(P.dusk.hemiSky), t);
      hemiGnd = new THREE.Color(P.night.hemiGnd).lerp(new THREE.Color(P.dusk.hemiGnd), t);
      lightI = P.night.light + (P.dusk.light - P.night.light) * t;
      fogCol = new THREE.Color(P.night.fog).lerp(new THREE.Color(P.dusk.fog), t);
    }

    // storm desaturates and darkens everything
    const storm = state.storm;
    const stormCol = new THREE.Color('#3a4048');
    gnd.lerp(new THREE.Color('#2a3444'), storm * 0.5);
    zen.lerp(stormCol, storm * 0.65);
    hor.lerp(stormCol, storm * 0.75);
    fogCol.lerp(stormCol, storm * 0.7);
    lightI *= 1 - storm * 0.62;

    // frost / winter cools the palette
    const cold = THREE.MathUtils.smoothstep(state.temp, 0.42, 0.10);
    zen.lerp(new THREE.Color('#4a5f80'), cold * 0.25);
    hor.lerp(new THREE.Color('#c8d6e4'), cold * 0.25);

    u.uZenith.value.copy(zen);
    u.uHorizon.value.copy(hor);
    u.uGround.value.copy(gnd);
    u.uSunDir.value.copy(sunDir);
    u.uMoonDir.value.copy(moonDir);
    u.uSunColor.value.copy(sunCol);
    u.uSunIntensity.value = dayness;
    u.uNight.value = night;
    u.uTime.value += dt;
    u.uStorm.value = storm;
    u.uHaze.value = 1;
    u.uCloud.value = 0.20 + state.rain * 0.55 + storm * 0.25;

    // lights
    const lightDir = elev > -0.02 ? sunDir : moonDir;
    const isMoon = elev <= -0.02;
    if (isMoon && camera) {
      // sun light becomes soft moonlight
    }
    this.sun.position.copy(lightDir).multiplyScalar(26);
    this.sun.target.position.set(0, 0, 0);
    this.sun.color.copy(isMoon ? new THREE.Color('#9fbae0') : sunCol);
    // storms knock the sun down so the land reads as lit, not silhouetted
    this.sun.intensity = isMoon ? 1.45 * night : lightI * (0.46 + 0.72 * dayness) * (1 - storm * 0.35);
    this.sun.castShadow = true;
    this.sun.shadow.camera.updateProjectionMatrix();

    this.hemi.color.copy(hemiSky);
    this.hemi.groundColor.copy(hemiGnd);
    // overcast fills the scene with soft skylight and lifts the shadows
    this.hemi.intensity = (isMoon ? 0.86 : 0.34 + 0.32 * dayness) * (1 + storm * 0.85);
    this.hemi.color.lerp(new THREE.Color('#d8dde4'), storm * 0.6);
    this.fill.color.copy(hemiSky).lerp(new THREE.Color('#ffd9a8'), 0.35).lerp(new THREE.Color('#cdd8e4'), storm * 0.7);
    this.fill.intensity = (0.20 + 0.30 * dayness) * (1 + storm * 0.9);

    // light up from below to sell the floating island (bounce off nothing)
    this.bounce.intensity = 0.55 + 0.55 * dayness;
    this.bounce.color.copy(sunCol).lerp(new THREE.Color('#ff8a3c'), 0.40);

    // fog density & color
    this.fog.color.copy(fogCol);
    this.fog.density = 0.0055 + storm * 0.015 + cold * 0.003;

    // lightning flash
    if (state.flash > 0.02) {
      const f = state.flash * state.flash;
      this.sun.intensity += f * 6;
      this.hemi.intensity += f * 2.5;
      u.uHorizon.value.lerp(new THREE.Color('#dfe8ff'), f * 0.7);
      u.uZenith.value.lerp(new THREE.Color('#c8d4f0'), f * 0.5);
    }

    this.dayness = dayness;
    this.night = night;
    this.sunDir = sunDir;
  }
}
