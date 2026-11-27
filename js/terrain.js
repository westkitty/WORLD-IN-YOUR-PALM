// Terrain rendering: the island surface, its cliff, the hanging underside,
// the shader-driven lake/river water, and the waterfall.
import * as THREE from '../vendor/three.module.min.js';
import { sampleHeight, WORLD_SIZE, GRID, WATER_BASE } from './world.js';

const TAU = Math.PI * 2;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const smoothstep = (e0, e1, x) => { const t = clamp((x - e0) / (e1 - e0), 0, 1); return t * t * (3 - 2 * t); };
const lerp = (a, b, t) => a + (b - a) * t;

// palette
const COL = {
  deepRock: new THREE.Color('#3b3a3f'),
  rock: new THREE.Color('#6b6152'),
  scree: new THREE.Color('#8a7e6c'),
  sand: new THREE.Color('#d4c193'),
  grassSummer: new THREE.Color('#7ba046'),
  grassSpring: new THREE.Color('#93b950'),
  grassAutumn: new THREE.Color('#b1833a'),
  grassWinter: new THREE.Color('#8a8f77'),
  dryGrass: new THREE.Color('#a89a63'),
  forest: new THREE.Color('#3f6028'),
  snow: new THREE.Color('#f2f6f8'),
  char: new THREE.Color('#241c16'),
  wetland: new THREE.Color('#7a6b4a'),
};

export class TerrainView {
  constructor(scene, state) {
    this.scene = scene;
    this.state = state;
    this.group = new THREE.Group();
    scene.add(this.group);

    this.buildHeightTexture();
    this.buildSurface();
    this.buildUnderside();
    this.buildWater();
    this.buildWaterfall();
    this.colorsDirty = true;
    this.colorTimer = 0;
  }

  // -------------------------------------------------------------------------
  buildHeightTexture() {
    const t = this.state.terrain;
    const data = new Uint8Array(GRID * GRID);
    for (let k = 0; k < data.length; k++) {
      // encode -8..6 into 0..255
      data[k] = clamp(Math.round((t.heights[k] + 8) / 14 * 255), 0, 255);
    }
    const tex = new THREE.DataTexture(data, GRID, GRID, THREE.RedFormat, THREE.UnsignedByteType);
    tex.unpackAlignment = 1;
    tex.needsUpdate = true;
    tex.minFilter = THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
    this.heightTex = tex;
    this.heightMin = -8;
    this.heightRange = 14;

    // rim radius (polar) texture
    const rdata = new Float32Array(512);
    for (let i = 0; i < 512; i++) rdata[i] = this.state.terrain.radiusAt((i / 512) * TAU);
    const rtex = new THREE.DataTexture(rdata, 512, 1, THREE.RedFormat, THREE.FloatType);
    rtex.unpackAlignment = 1;
    rtex.needsUpdate = true;
    rtex.minFilter = rtex.magFilter = THREE.LinearFilter;
    rtex.wrapS = THREE.RepeatWrapping;
    this.rimTex = rtex;

    // water connectivity mask (updated live)
    const mdata = new Uint8Array(GRID * GRID);
    const mtex = new THREE.DataTexture(mdata, GRID, GRID, THREE.RedFormat, THREE.UnsignedByteType);
    mtex.unpackAlignment = 1;
    mtex.needsUpdate = true;
    mtex.minFilter = THREE.LinearFilter;
    mtex.magFilter = THREE.LinearFilter;
    mtex.wrapS = mtex.wrapT = THREE.ClampToEdgeWrapping;
    this.maskTex = mtex;
    this.maskData = mdata;
  }

  // -------------------------------------------------------------------------
  buildSurface() {
    const terrain = this.state.terrain;
    const RINGS = 168;
    const SECTORS = 208;
    const FILL = 1.045;

    const nv = (RINGS + 1) * (SECTORS + 1);
    const pos = new Float32Array(nv * 3);
    const col = new Float32Array(nv * 3);
    const uv = new Float32Array(nv * 2);
    const vegAttr = new Float32Array(nv);
    const burnAttr = new Float32Array(nv);
    const wetAttr = new Float32Array(nv);
    const wallAttr = new Float32Array(nv);

    this.ringT = [];
    for (let i = 0; i <= RINGS; i++) {
      const u = i / RINGS;
      // raw radius fraction is stored; a later pass normalises it to the rim
      if (u < 0.78) this.ringT.push(((u / 0.78) * 0.90) * 1.0);
      else this.ringT.push(0.90 + ((u - 0.78) / 0.22) * (1.045 - 0.90));
    }

    // ---- the outer wall is analytic -------------------------------------
    // A heightmap cannot describe a near-vertical face: sampling a 120² field at
    // 168 rings makes the cliff stair-step. Past `WALL_T` the profile is defined
    // directly in (angle, fall) space, so the face and the rim lip stay smooth.
    const WALL_T = 0.82;
    const wallRadius = (a) => terrain.radiusAt(a);
    const profileY = (terrain, x, z, r, R, a) => {
      const t = r / R;
      if (t <= WALL_T) return sampleHeight(terrain, x, z);
      const uu = Math.min(1.6, (t - WALL_T) / (1.0 - WALL_T));   // 0 at the lip
      const lipY = sampleHeight(terrain, Math.cos(a) * R * (WALL_T - 1e-3), Math.sin(a) * R * (WALL_T - 1e-3));
      // a soft shoulder, then a long fall to the point where the underside begins
      const shoulder = uu < 0.16 ? -uu * 0.55 : -0.088;
      const fall = uu < 0.16 ? 0 : Math.pow((uu - 0.16) / 0.84, 1.55) * 3.30;
      const notch = 1 - Math.abs(((a - terrain.notchAng + Math.PI) % TAU + TAU) % TAU - Math.PI) / 0.14;
      const notchCut = notch > 0 ? Math.pow(Math.max(0, notch), 2) * uu * 2.2 : 0;
      return lipY + shoulder - fall - notchCut;
    };

    let v = 0;
    for (let i = 0; i <= RINGS; i++) {
      const t = this.ringT[i];
      for (let s = 0; s <= SECTORS; s++) {
        const a = (s / SECTORS) * TAU;
        const R = terrain.radiusAt(a);
        let r = t * R;
        // carved relief on the outer wall: rounded buttresses and gullies
        if (t > WALL_T) {
          const wu = Math.min(1.4, (t - WALL_T) / (1.0 - WALL_T));
          const buttress = Math.sin(a * 11.0 + Math.sin(a * 4.0) * 1.3) * 0.5 + 0.5;
          const gully = Math.sin(a * 23.0 + Math.sin(wu * 5.0) * 2.0) * 0.5 + 0.5;
          r *= 1 + (buttress * 0.030 + gully * 0.014 - 0.016) * smoothstep(0.0, 0.35, wu);
        }
        const x = Math.cos(a) * r;
        const z = Math.sin(a) * r;
        const y = profileY(terrain, x, z, r, R, a);
        pos[v * 3] = x; pos[v * 3 + 1] = y; pos[v * 3 + 2] = z;
        uv[v * 2] = s / SECTORS; uv[v * 2 + 1] = t / FILL;
        vegAttr[v] = 0; burnAttr[v] = 0; wetAttr[v] = 0;
        wallAttr[v] = t > WALL_T ? Math.min(1, (t - WALL_T) / 0.02) : 0;
        v++;
      }
    }

    const idx = [];
    const stride = SECTORS + 1;
    for (let i = 0; i < RINGS; i++) {
      for (let s = 0; s < SECTORS; s++) {
        const a = i * stride + s;
        const b = a + 1;
        const c = a + stride;
        const d = c + 1;
        idx.push(a, b, c, b, d, c);
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geo.setAttribute('aVeg', new THREE.BufferAttribute(vegAttr, 1));
    geo.setAttribute('aWall', new THREE.BufferAttribute(wallAttr, 1));
    geo.setAttribute('aBurn', new THREE.BufferAttribute(burnAttr, 1));
    geo.setAttribute('aWet', new THREE.BufferAttribute(wetAttr, 1));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    geo.computeBoundingSphere();

    this.surfaceGeo = geo;
    this.surfaceRings = { RINGS, SECTORS, stride };

    const mat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.92,
      metalness: 0.0,
      flatShading: false,
    });

    this.uniforms = {
      uTime: { value: 0 },
      uSnow: { value: 0 },
      uWet: { value: 0 },
      uBurnGlow: { value: 0 },
      uWind: { value: 0 },
      uSunDir: { value: new THREE.Vector3(0, 1, 0) },
    };

    mat.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, this.uniforms);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>
          attribute float aVeg;
          attribute float aWall;
          varying float vWall;
          attribute float aBurn;
          attribute float aWet;
          varying float vVeg; varying float vBurn; varying float vWet;
          varying vec3 vWPos; varying vec3 vWNrm;
        `)
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          vVeg = aVeg; vBurn = aBurn; vWet = aWet; vWall = aWall;
          vWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
          vWNrm = normalize(mat3(modelMatrix) * objectNormal);
        `);

      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>
          uniform float uTime, uSnow, uWet, uBurnGlow, uWind;
          varying float vVeg; varying float vBurn; varying float vWet; varying float vWall;
          varying vec3 vWPos; varying vec3 vWNrm;
          float hash21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
          float vnoise(vec2 p){
            vec2 i = floor(p), f = fract(p);
            f = f*f*(3.0-2.0*f);
            float a = hash21(i), b = hash21(i+vec2(1,0)), c = hash21(i+vec2(0,1)), d = hash21(i+vec2(1,1));
            return mix(mix(a,b,f.x), mix(c,d,f.x), f.y);
          }
        `)
        .replace('#include <color_fragment>', `#include <color_fragment>
          float slope = 1.0 - clamp(vWNrm.y, 0.0, 1.0);
          // ---- exposed rock strata where the ground is steep -------------
          float ang = atan(vWPos.z, vWPos.x);
          // noise in (angle, height) space so the face actually varies as it falls
          float nA = vnoise(vec2(ang * 4.5, vWPos.y * 0.55));
          float nB = vnoise(vec2(ang * 12.0, vWPos.y * 1.30));
          float nC = vnoise(vec2(ang * 31.0, vWPos.y * 3.10));
          float rockTone = nA * 0.46 + nB * 0.34 + nC * 0.20;
          // cool basalt fading to warm sandstone near the top
          vec3 deep = vec3(0.040, 0.040, 0.045);
          vec3 mid  = vec3(0.135, 0.118, 0.102);
          vec3 warm = vec3(0.285, 0.238, 0.182);
          vec3 cliffRock = mix(deep, mid, smoothstep(0.15, 0.72, rockTone));
          cliffRock = mix(cliffRock, warm, smoothstep(0.60, 0.98, rockTone) * 0.85);
          // sediment seams: thin ledges, evenly spaced like real strata
          // strata: broken, irregular, never a set of even rings
          float seamPhase = vWPos.y * (5.5 + nA * 3.0) + nA * 7.0 + ang * 2.0;
          float seam = smoothstep(0.86, 1.0, sin(seamPhase) * 0.5 + 0.5);
          seam *= smoothstep(0.35, 0.75, vnoise(vec2(ang * 5.0, vWPos.y * 2.2)));
          cliffRock = mix(cliffRock, warm * 1.06, seam * 0.55);
          // vertical gullies scoured by run-off
          float gully = smoothstep(0.55, 0.95, vnoise(vec2(ang * 16.0, vWPos.y * 0.09)));
          cliffRock *= 1.0 - gully * 0.42;
          // turf and moss spilling just over the lip
          float lipAmt = smoothstep(-0.15, 0.45, vWPos.y);
          cliffRock = mix(cliffRock, vec3(0.115, 0.145, 0.062), lipAmt * 0.60);
          // the underside falls into shadow
          cliffRock *= 0.62 + 0.38 * smoothstep(-4.2, 1.2, vWPos.y);
          // vertical flutes running down the outer wall
          float flute = 0.5 + 0.5 * sin(atan(vWPos.z, vWPos.x) * 17.0 + vnoise(vWPos.xz * 1.3) * 5.0);
          cliffRock *= 0.90 + flute * 0.20;
          float steepness = max(smoothstep(0.26, 0.52, slope), vWall);
          diffuseColor.rgb = mix(diffuseColor.rgb, cliffRock, steepness * 0.97);
          // fine grain so flat areas do not look like plastic
          float grain = vnoise(vWPos.xz * 1.7) * 0.6 + vnoise(vWPos.xz * 6.0) * 0.3;
          diffuseColor.rgb *= 0.94 + grain * 0.14;
          // wet ground darkens and sheens
          diffuseColor.rgb *= (1.0 - vWet * 0.18);
          // snow settles on flat, high ground
          float snowMask = uSnow * smoothstep(0.55, 0.16, slope) * smoothstep(0.2, 1.1, vWPos.y);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.80, 0.86, 0.93), clamp(snowMask, 0.0, 0.80));
          // burn scars: char with faint ember floor
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.09, 0.075, 0.065), clamp(vBurn, 0.0, 0.92));
          diffuseColor.rgb += vec3(0.55, 0.16, 0.03) * pow(vBurn, 5.0) * uBurnGlow;
        `)
        .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
          roughnessFactor = mix(roughnessFactor, 0.42, vWet * 0.7);
          roughnessFactor = mix(roughnessFactor, 0.35, snowMask * 0.8);
        `);
    };
    mat.customProgramCacheKey = () => 'terrain-v1';

    const mesh = new THREE.Mesh(geo, mat);
    mesh.castShadow = true;
    // the ground casts onto the props but must not sample its own shadow map:
    // the near-vertical wall is exactly where self-shadow acne shows up
    mesh.receiveShadow = false;
    mesh.name = 'terrain';
    this.group.add(mesh);
    this.surface = mesh;

    this.updateColors(true);
  }

  // -------------------------------------------------------------------------
  buildUnderside() {
    const terrain = this.state.terrain;
    const RINGS = 44;
    const SECTORS = 168;
    const nv = (RINGS + 1) * (SECTORS + 1);
    const pos = new Float32Array(nv * 3);
    const col = new Float32Array(nv * 3);
    const topRingY = -3.36;

    const rockTop = new THREE.Color('#4a3f33');
    const rockMid = new THREE.Color('#3a3028');
    const rockLow = new THREE.Color('#241d18');
    const rockTip = new THREE.Color('#150f0c');

    let v = 0;
    for (let i = 0; i <= RINGS; i++) {
      const u = i / RINGS;
      // taper: hold near full width briefly, then narrow into a root
      const taper = Math.pow(1 - u, 0.55) * (1 - 0.10 * u);
      for (let s = 0; s <= SECTORS; s++) {
        const a = (s / SECTORS) * TAU;
        const R = terrain.radiusAt(a) * 1.055;
        const groove = 0.5 + 0.5 * Math.sin(a * 19.0) * Math.sin(a * 8.0 + 1.2);
        const wobble = 0.5 + 0.5 * Math.sin(a * 5.0 + u * 9.0);
        // deep vertical fluting + a few protruding rock spurs
        const fluting = Math.sin(a * 26.0 + Math.sin(u * 6.0) * 1.4) * 0.5 + 0.5;
        const spur = Math.pow(0.5 + 0.5 * Math.sin(a * 3.0 + 0.6), 6.0) * smoothstep(0.02, 0.30, u) * 0.16;
        const detail = smoothstep(0.0, 0.16, u);   // no radial noise at the very top
        const rad = R * (0.46 + taper * 0.54)
                  * (1.0 + (groove * 0.10 + wobble * 0.09 + fluting * 0.11 + spur - 0.16) * detail
                         + Math.sin(a * 2.0 + u * 3.0) * 0.045 * detail);
        const x = Math.cos(a) * rad;
        const z = Math.sin(a) * rad;
        // stepped strata: soft platforms every ~0.55 units
        const drop = Math.pow(u, 1.18) * 10.0;
        // irregular ledges: a little terracing, never a regular ladder
        const lw = 1.15 + Math.sin(a * 3.0 + 0.7) * 0.45 + Math.sin(a * 7.0 + 2.1) * 0.22;
        const ledge = Math.floor(drop / lw + Math.sin(a * 2.0) * 0.4) * 0.045;
        const y = topRingY - drop + ledge * (1 - u * 0.6) + fluting * 0.20 * (1 - u) * detail
                + Math.sin(a * 4.0 + 2.0) * 0.18 * (1 - u)
                + Math.sin(u * 11.0 + a * 3.0) * 0.14 * (1 - u) * (0.4 + wobble);
        pos[v * 3] = x; pos[v * 3 + 1] = y; pos[v * 3 + 2] = z;

        const shade = clamp(u * 1.15, 0, 1);
        const c = rockTop.clone().lerp(rockMid, Math.min(1, shade * 2.0));
        if (shade > 0.5) c.lerp(rockLow, (shade - 0.5) * 2.0);
        if (shade > 0.85) c.lerp(rockTip, (shade - 0.85) / 0.15);
        // strata banding
        const band = Math.sin(drop * 4.4 + Math.sin(a * 3.0) * 1.2) * 0.5 + 0.5;
        c.lerp(new THREE.Color('#6a5a46'), band * 0.16 * (1 - shade * 0.7));
        // mossy green near the top
        if (u < 0.10) c.lerp(new THREE.Color('#3d5230'), (0.10 - u) * 4.0 * 0.55);
        c.lerp(new THREE.Color('#0e0c0b'), Math.pow(fluting, 3) * 0.30 * (0.3 + u));
        col[v * 3] = c.r; col[v * 3 + 1] = c.g; col[v * 3 + 2] = c.b;
        v++;
      }
    }
    const idx = [];
    const stride = SECTORS + 1;
    for (let i = 0; i < RINGS; i++) {
      for (let s = 0; s < SECTORS; s++) {
        const a = i * stride + s, b = a + 1, c = a + stride, d = c + 1;
        idx.push(a, b, c, b, d, c);
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    geo.computeBoundingSphere();

    const mat = new THREE.MeshStandardMaterial({
      vertexColors: true, roughness: 0.99, metalness: 0.0,
      side: THREE.DoubleSide, flatShading: true,
      emissive: new THREE.Color('#1c150f'), emissiveIntensity: 0.30,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.name = 'underside';
    this.group.add(mesh);
  }

  // -------------------------------------------------------------------------
  buildWater() {
    const SECTORS = 190;
    const RINGS = 76;
    const geo = new THREE.BufferGeometry();
    const nv = (RINGS + 1) * (SECTORS + 1);
    const pos = new Float32Array(nv * 3);
    const uv = new Float32Array(nv * 2);
    const RMAX = this.state.terrain.radius * 1.02;

    let v = 0;
    for (let i = 0; i <= RINGS; i++) {
      const rr = (i / RINGS) * RMAX;
      for (let s = 0; s <= SECTORS; s++) {
        const a = (s / SECTORS) * TAU;
        pos[v * 3] = Math.cos(a) * rr;
        pos[v * 3 + 1] = 0;
        pos[v * 3 + 2] = Math.sin(a) * rr;
        uv[v * 2] = s / SECTORS;
        uv[v * 2 + 1] = i / RINGS;
        v++;
      }
    }
    const idx = [];
    const stride = SECTORS + 1;
    for (let i = 0; i < RINGS; i++) {
      for (let s = 0; s < SECTORS; s++) {
        const a = i * stride + s, b = a + 1, c = a + stride, d = c + 1;
        idx.push(a, b, c, b, d, c);
      }
    }
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geo.setIndex(idx);
    geo.computeBoundingSphere();

    this.waterUniforms = {
      uTime: { value: 0 },
      uLevel: { value: WATER_BASE },
      uWind: { value: 0.2 },
      uRain: { value: 0 },
      uIce: { value: 0 },
      uFlow: { value: 0.4 },
      uHeightTex: { value: this.heightTex },
      uHeightMin: { value: this.heightMin },
      uHeightRange: { value: this.heightRange },
      uRimTex: { value: this.rimTex },
      uMaskTex: { value: this.maskTex },
      uSunDir: { value: new THREE.Vector3(0, 1, 0) },
      uSunColor: { value: new THREE.Color('#fff4dc') },
      uSkyColor: { value: new THREE.Color('#a8c8e4') },
      uDeep: { value: new THREE.Color('#0a5e78') },
      uShallow: { value: new THREE.Color('#4fbdb0') },
      uFogColor: { value: new THREE.Color('#a8c4d8') },
      uFogDensity: { value: 0.01 },
      uNotchAngle: { value: this.state.terrain.notchAng },
      uRimRadius: { value: this.state.terrain.radius },
    };

    const mat = new THREE.ShaderMaterial({
      uniforms: this.waterUniforms,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      vertexShader: /* glsl */`
        uniform float uLevel;
        varying vec3 vWorld;
        varying vec2 vXZ;
        varying float vDepth;
        varying float vWet;
        varying float vR;
        varying float vAng;
        uniform sampler2D uHeightTex, uMaskTex;
        uniform float uHeightMin, uHeightRange, uRimRadius;
        uniform sampler2D uRimTex;
        const float PI2 = 6.28318530718;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          wp.y = uLevel;
          vWorld = wp.xyz;
          vXZ = wp.xz;
          float r = length(wp.xz);
          float ang = atan(wp.z, wp.x);
          vR = r;
          vAng = ang;
          float u = fract(ang / PI2);
          float rim = texture2D(uRimTex, vec2(u, 0.5)).r;
          vec2 huv = (wp.xz / ${WORLD_SIZE.toFixed(1)}) + 0.5;
          float hEnc = texture2D(uHeightTex, huv).r;
          float terr = uHeightMin + hEnc * uHeightRange;
          float wet = texture2D(uMaskTex, huv).r;
          vWet = wet;
          vDepth = uLevel - terr;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: /* glsl */`
        precision highp float;
        uniform float uTime, uWind, uRain, uIce, uFlow, uLevel, uRimRadius;
        uniform vec3 uSunDir, uSunColor, uSkyColor, uDeep, uShallow, uFogColor;
        uniform float uFogDensity;
        uniform sampler2D uHeightTex, uRimTex;
        uniform float uHeightMin, uHeightRange, uNotchAngle;
        varying vec3 vWorld;
        varying vec2 vXZ;
        varying float vDepth;
        varying float vWet;
        varying float vR;
        varying float vAng;
        const float PI2 = 6.28318530718;

        float hash21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
        float vnoise(vec2 p){
          vec2 i = floor(p), f = fract(p);
          f = f*f*(3.0-2.0*f);
          float a = hash21(i), b = hash21(i+vec2(1,0)), c = hash21(i+vec2(0,1)), d = hash21(i+vec2(1,1));
          return mix(mix(a,b,f.x), mix(c,d,f.x), f.y);
        }
        float fbm(vec2 p){
          float s = 0.0, a = 0.5;
          for (int i = 0; i < 4; i++) { s += a * vnoise(p); p *= 2.03; a *= 0.5; }
          return s;
        }

        void main() {
          // the lake has no visible underside
          if (!gl_FrontFacing) discard;
          // --- clip to the island rim (except at the waterfall notch) --------
          float u = fract(vAng / PI2);
          float rim = texture2D(uRimTex, vec2(u, 0.5)).r;
          float dAng = mod(vAng - uNotchAngle + PI2 + 3.14159265, PI2) - 3.14159265;
          float notch = smoothstep(0.11, 0.04, abs(dAng));
          // only water that is actually connected to the lake is visible
          if (vWet < 0.35) discard;
          if (vDepth <= 0.004) discard;
          if (vR > rim * 0.90 + notch * rim * 0.02) discard;

          float depth = vDepth;
          // gentle surface undulation
          float t = uTime;
          vec2 p = vXZ;
          float w1 = sin(p.x * 1.1 + t * 1.3) * cos(p.y * 1.3 - t * 0.9);
          float w2 = sin(p.x * 2.6 - t * 1.7) * cos(p.y * 2.2 + t * 1.4);
          float w3 = sin((p.x + p.y) * 4.4 + t * 2.3) * 0.5;
          float amp = 0.16 + uWind * 0.85;
          vec3 nrm = normalize(vec3(-(w1 * 0.10 + w2 * 0.075 + w3 * 0.03) * amp,
                                    1.0,
                                    -(w2 * 0.09 + w1 * 0.06) * amp));

          // fade wave detail in the shallows
          float shallowMix = smoothstep(0.0, 0.55, depth);
          vec3 n = normalize(mix(vec3(0.0, 1.0, 0.0), nrm, 0.35 + 0.65 * shallowMix));

          // --- rain rings ----------------------------------------------------
          if (uRain > 0.05) {
            vec2 cellP = vXZ * 1.7;
            vec2 cell = floor(cellP);
            vec2 f = fract(cellP) - 0.5;
            float seed = hash21(cell);
            float phase = fract(t * 0.55 + seed);
            float ring = smoothstep(0.06, 0.0, abs(length(f) - phase * 0.34));
            float fadeIn = smoothstep(0.55, 0.15, depth);
            n.xz += ring * 0.30 * uRain * fadeIn;
            n = normalize(n);
          }

          // --- lighting -------------------------------------------------------
          vec3 viewDir = normalize(cameraPosition - vWorld);
          vec3 lightDir = normalize(uSunDir);
          float fres = pow(1.0 - clamp(dot(viewDir, n), 0.0, 1.0), 3.0);
          vec3 V = reflect(-lightDir, n);
          float spec = pow(max(dot(V, viewDir), 0.0), 120.0) * 1.4;
          float glint = pow(max(dot(V, viewDir), 0.0), 24.0) * 0.28;

          // --- colour ---------------------------------------------------------
          float dm = smoothstep(0.0, 1.25, depth);
          vec3 body = mix(uShallow, uDeep, pow(dm, 0.60));
          // subsurface glow near the shoreline
          body = mix(body * 1.75 + vec3(0.04, 0.26, 0.20), body, smoothstep(0.02, 0.34, depth));
          // darken the very deep centre so the lake reads as having volume
          body *= 1.0 - smoothstep(1.0, 2.4, depth) * 0.22;
          vec3 col = body;
          col = mix(col, uSkyColor * 0.55, fres * 0.30);
          col += uSunColor * (spec * 0.85 + glint * 1.4);
          col += uSunColor * 0.05 * max(dot(n, lightDir), 0.0);

          // shallow rim gets a sandy glow so the basin reads as carved
          body = mix(body, vec3(0.34, 0.55, 0.50), smoothstep(0.18, 0.0, depth) * 0.35);
          col = body * 0.94;

          // shore foam: animated lace line at the waterline
          float foamBand = smoothstep(0.070, 0.004, depth) * smoothstep(-0.01, 0.012, depth);
          float lace = fbm(vXZ * 5.0 + vec2(t * 0.25, -t * 0.2));
          float foam = foamBand * smoothstep(0.52, 0.92, lace + 0.22 * uRain) * (0.7 + 0.3 * sin(t * 2.0 + vXZ.x)) * 0.7;
          col = mix(col, vec3(0.80, 0.90, 0.95), foam * (0.05 + 0.62 * uRain));

          // river current streaks
          float streak = smoothstep(0.62, 0.9, fbm(vec2(vXZ.x * 3.0, vXZ.y * 0.6 - t * 1.6)));
          col += vec3(0.05, 0.14, 0.13) * streak * smoothstep(0.16, 0.05, depth) * 0.7;

          // ice sheet
          float iceN = fbm(vXZ * 2.4) * 0.65;
          float iceAmt = smoothstep(0.46, 0.86, uIce + iceN * 0.30);
          vec3 iceCol = mix(vec3(0.44, 0.58, 0.70), vec3(0.30, 0.42, 0.55), fbm(vXZ * 6.0));
          col = mix(col, iceCol, iceAmt * 0.85);
          col += uSunColor * spec * iceAmt * 0.35;

          // fog
          float fogF = 1.0 - exp(-uFogDensity * uFogDensity * length(cameraPosition - vWorld) * length(cameraPosition - vWorld) * 0.55);
          col = mix(col, uFogColor, clamp(fogF, 0.0, 0.9));

          float alpha = mix(0.62, 0.94, dm);
          alpha = mix(alpha, 0.90, iceAmt);
          alpha = max(alpha, foam * (0.10 + 0.45 * uRain));
          gl_FragColor = vec4(col, alpha);
        }
      `,
    });

    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = 'water';
    mesh.renderOrder = 5;
    mesh.frustumCulled = false;
    this.group.add(mesh);
    this.water = mesh;
  }

  // -------------------------------------------------------------------------
  buildWaterfall() {
    // A ribbon that leaves the island at the river notch and falls into the void.
    const terrain = this.state.terrain;
    const ang = terrain.notchAng;
    const R = terrain.radiusAt(ang);
    const SEG = 30;
    const WIDTH = 0.52;
    const positions = [];
    const uvs = [];
    const indices = [];

    for (let i = 0; i <= SEG; i++) {
      const u = i / SEG;
      // start slightly inside the rim and arc outward + down
      const startR = R * 0.972;
      const rr = startR + Math.pow(u, 1.30) * 1.55;
      const y = -0.015 - Math.pow(u, 1.45) * 7.9;
      const widen = 0.70 + u * 1.55;
      const jitter = Math.sin(u * 11.0) * 0.05;
      for (let s = 0; s <= 1; s++) {
        const a = ang + (s - 0.5) * (WIDTH * widen / Math.max(0.5, rr)) + jitter * 0.01;
        positions.push(Math.cos(a) * rr, y, Math.sin(a) * rr);
        uvs.push(s, u);
      }
    }
    for (let i = 0; i < SEG; i++) {
      const a = i * 2, b = a + 1, c = a + 2, d = a + 3;
      indices.push(a, c, b, b, c, d);
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    geo.computeVertexNormals();

    this.waterfallUniforms = {
      uTime: { value: 0 },
      uFlow: { value: 1 },
      uColA: { value: new THREE.Color('#eafcff') },
      uColB: { value: new THREE.Color('#79c4d4') },
      uSunColor: { value: new THREE.Color('#fff4dc') },
      uFogColor: { value: new THREE.Color('#a8c4d8') },
      uFogDensity: { value: 0.01 },
    };
    const mat = new THREE.ShaderMaterial({
      uniforms: this.waterfallUniforms,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      vertexShader: /* glsl */`
        varying vec3 vWorld;
        varying vec2 vUv;
        void main(){
          vUv = uv;
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorld = wp.xyz;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: /* glsl */`
        precision highp float;
        uniform float uTime, uFlow, uFogDensity;
        uniform vec3 uColA, uColB, uSunColor, uFogColor;
        varying vec3 vWorld;
        varying vec2 vUv;
        float hash21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
        float vnoise(vec2 p){
          vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
          float a=hash21(i),b=hash21(i+vec2(1,0)),c=hash21(i+vec2(0,1)),d=hash21(i+vec2(1,1));
          return mix(mix(a,b,f.x), mix(c,d,f.x), f.y);
        }
        float fbm(vec2 p){
          float s=0.0, a=0.5;
          for(int i=0;i<4;i++){ s += a*vnoise(p); p*=2.07; a*=0.5; }
          return s;
        }
        void main(){
          float u = vUv.y;
          // flowing filaments stretched along the fall
          vec2 p = vec2(vUv.x * 9.0, u * 5.0 - uTime * 2.2);
          float streak = fbm(p) * 0.65 + fbm(p * 3.1) * 0.35;
          // vertical ribbons
          float ribbon = smoothstep(0.35, 0.85, fbm(vec2(vUv.x * 18.0, u * 2.0 - uTime * 1.1)));
          float edgeSoft = smoothstep(0.0, 0.30, vUv.x) * smoothstep(1.0, 0.70, vUv.x);
          // break the sheet into strands so it never reads as a white board
          float strands = smoothstep(0.30, 0.86, fbm(vec2(vUv.x * 26.0, u * 3.5 - uTime * 1.5)));
          // thin out as it falls and disperses
          float thick = smoothstep(1.05, 0.15, u) * 0.7 + 0.3;
          vec3 col = mix(uColB, uColA, smoothstep(0.45, 1.0, streak) * (0.55 + strands * 0.45));
          col += uSunColor * ribbon * 0.18;
          float alpha = edgeSoft * (0.16 + streak * 0.34 + ribbon * 0.18) * (0.45 + strands * 0.75) * thick * uFlow;
          // misty fade at the bottom
          alpha *= mix(1.0, 0.15, smoothstep(0.55, 1.0, u));
          // cheap fog match
          float dist = length(cameraPosition - vWorld);
          float fogF = 1.0 - exp(-uFogDensity*uFogDensity*dist*dist*0.55);
          col = mix(col, uFogColor, clamp(fogF, 0.0, 0.8));
          gl_FragColor = vec4(col, clamp(alpha, 0.0, 1.0));
        }
      `,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = 'waterfall';
    mesh.renderOrder = 6;
    this.group.add(mesh);
    this.waterfall = mesh;
  }

  // -------------------------------------------------------------------------
  // Per-vertex colouring from the live ecology.
  updateColors(force = false) {
    const state = this.state;
    const terrain = state.terrain;
    const geo = this.surfaceGeo;
    const pos = geo.attributes.position.array;
    const col = geo.attributes.color.array;
    const vegA = geo.attributes.aVeg.array;
    const burnA = geo.attributes.aBurn.array;
    const wetA = geo.attributes.aWet.array;
    const { RINGS, SECTORS, stride } = this.surfaceRings;
    const griddims = GRID;

    const season = state.season;
    const temp = state.temp;
    const growth = state.growth;
    const moisture = state.soilMoisture;
    const waterY = state.waterLevel;
    const scorch = state.scorched;

    // season base grass colour
    let grassBase = COL.grassSummer.clone();
    if (season === 'spring') grassBase.copy(COL.grassSpring);
    if (season === 'autumn') grassBase.copy(COL.grassAutumn);
    if (season === 'winter') grassBase.copy(COL.grassWinter);
    // dry out when parched
    grassBase.lerp(COL.dryGrass, clamp(1 - moisture * 1.5, 0, 0.8));
    // desaturate a touch if growth is low
    grassBase.lerp(COL.scree, clamp(1 - growth * 1.3, 0, 0.45));

    const snowAmt = clamp((0.30 - temp) / 0.24, 0, 1);
    const forestMix = clamp(state.trees ? 0.35 : 0.35);

    const sampleField = (arr, x, z) => {
      const half = WORLD_SIZE / 2;
      const fx = clamp((x + half) / WORLD_SIZE, 0, 1) * (griddims - 1);
      const fz = clamp((z + half) / WORLD_SIZE, 0, 1) * (griddims - 1);
      const i0 = Math.floor(fx), j0 = Math.floor(fz);
      const i1 = Math.min(griddims - 1, i0 + 1), j1 = Math.min(griddims - 1, j0 + 1);
      const tx = fx - i0, tz = fz - j0;
      const a = arr[j0 * griddims + i0], b = arr[j0 * griddims + i1];
      const c = arr[j1 * griddims + i0], d = arr[j1 * griddims + i1];
      return lerp(lerp(a, b, tx), lerp(c, d, tx), tz);
    };

    const tmpC = new THREE.Color();
    const rockC = new THREE.Color();

    let v = 0;
    for (let i = 0; i <= RINGS; i++) {
      for (let s = 0; s <= SECTORS; s++, v++) {
        const x = pos[v * 3], y = pos[v * 3 + 1], z = pos[v * 3 + 2];

        const grass = sampleField(state.grass, x, z);
        const trees = sampleField(state.trees, x, z);
        const flowers = sampleField(state.wildflowers, x, z);
        const burn = sampleField(state.burn, x, z);

        const above = y - waterY;

        // base rock blend by height and steepness proxy
        const rockiness = smoothstep(2.9, 4.4, y) * 0.85;

        // ground colour: grass → forest floor → sand → rock
        tmpC.copy(grassBase);
        // darker under tree cover
        tmpC.lerp(COL.forest, trees * 0.30);
        tmpC.lerp(new THREE.Color('#7a6a44'), trees * 0.10);
        // beach sand only in a basin or along the river, never on the outer wall
        const rimT = Math.hypot(x, z) / terrain.radiusAt(Math.atan2(z, x));
        const basin = smoothstep(0.90, 0.84, rimT);
        tmpC.lerp(COL.wetland, smoothstep(0.30, 0.10, above) * 0.55 * basin);
        tmpC.lerp(COL.sand, smoothstep(0.34, 0.12, above) * 0.92 * basin);
        if (above < 0.02) tmpC.lerp(new THREE.Color('#5c6a4e'), smoothstep(0.02, -0.30, above) * 0.8 * basin);
        // flowers as a warm dusting
        tmpC.lerp(new THREE.Color('#d8c86a'), flowers * 0.16);

        // rock
        rockC.copy(COL.rock);
        rockC.lerp(COL.deepRock, clamp((y - 3.6) / 1.6, 0, 1) * 0.7);
        rockC.lerp(COL.scree, clamp(1 - (y - 0.4) / 1.4, 0, 1) * 0.35);
        tmpC.lerp(rockC, rockiness);
        // the outer wall and the cliff lip are bare rock, never grass
        const wall = smoothstep(0.90, 0.955, rimT);
        if (wall > 0.001) tmpC.lerp(new THREE.Color('#5a4c3c'), wall * 0.92);

        // snow
        const snowHere = snowAmt * smoothstep(0.2, 1.4, y) * (1 - rockiness * 0.3);
        if (snowHere > 0.01) tmpC.lerp(COL.snow, clamp(snowHere, 0, 0.72));
        // high peaks get a permanent cap in cold
        if (y > 4.2) tmpC.lerp(COL.snow, smoothstep(4.2, 5.2, y) * clamp(snowAmt + 0.15, 0, 1));

        // charcoal
        if (burn > 0.02) tmpC.lerp(COL.char, burn * 0.85);

        col[v * 3] = tmpC.r; col[v * 3 + 1] = tmpC.g; col[v * 3 + 2] = tmpC.b;

        vegA[v] = grass;
        burnA[v] = burn;
        wetA[v] = clamp(moisture * 0.9 - 0.15, 0, 0.8) * smoothstep(0.3, 0.02, Math.abs(above)) + clamp(moisture - 0.75, 0, 0.25) * 0.8;
      }
    }
    geo.attributes.color.needsUpdate = true;
    geo.attributes.aVeg.needsUpdate = true;
    geo.attributes.aBurn.needsUpdate = true;
    geo.attributes.aWet.needsUpdate = true;

    if (this.uniforms) {
      this.uniforms.uSnow.value = snowAmt * 0.78;
      this.uniforms.uWet.value = clamp(moisture * 0.8, 0, 0.75);
      this.uniforms.uBurnGlow.value = state.fireActive > 0 ? 0.8 : clamp(scorch * 1.2, 0, 1) * 0.15;
      this.uniforms.uWind.value = state.wind;
    }
  }

  // -------------------------------------------------------------------------
  update(dt, state, sky, elapsed) {
    // colours refresh a few times a second
    this.colorTimer += dt;
    if (this.colorTimer > 0.25 || this.colorsDirty) {
      this.colorTimer = 0;
      this.colorsDirty = false;
      this.updateColors();
    }

    const wu = this.waterUniforms;
    wu.uTime.value = elapsed;
    wu.uLevel.value = state.waterLevel;
    wu.uWind.value = state.wind + state.storm * 0.6;
    wu.uRain.value = Math.max(state.rain, state.storm * 0.8);
    wu.uIce.value = clamp((0.20 - state.temp) / 0.14, 0, 1);
    wu.uFlow.value = state.riverFlow;
    wu.uSunDir.value.copy(sky.sunDir);
    wu.uSunColor.value.copy(sky.uniforms.uSunColor.value).multiplyScalar(sky.dayness * 0.85 + 0.12);
    wu.uSkyColor.value.copy(sky.uniforms.uHorizon.value);
    wu.uFogColor.value.copy(sky.fog.color);
    wu.uFogDensity.value = sky.fog.density;
    this.water.position.y = 0; // level handled in shader

    // keep the water mask texture in sync with the flood fill
    const s2 = state;
    if (s2.waterMask && s2.waterMaskLevel !== this._maskLevel) {
      this._maskLevel = s2.waterMaskLevel;
      const md = this.maskData;
      const src = s2.waterMask;
      for (let k = 0; k < md.length; k++) md[k] = src[k] ? 255 : 0;
      this.maskTex.needsUpdate = true;
    }

    this.uniforms.uTime.value = elapsed;
    this.uniforms.uSunDir.value.copy(sky.sunDir);

    // waterfall only runs when the river is charged
    const flow = clamp((state.waterLevel - 0.12) / 0.3, 0, 1) * (0.55 + state.riverFlow * 0.6);
    this.waterfall.visible = flow > 0.12;
    this.waterfallUniforms.uTime.value = elapsed;
    this.waterfallUniforms.uFlow.value = clamp(flow, 0, 1);
    this.waterfallUniforms.uSunColor.value.copy(sky.uniforms.uSunColor.value).multiplyScalar(sky.dayness * 0.8 + 0.2);
    this.waterfallUniforms.uFogColor.value.copy(sky.fog.color);
    this.waterfallUniforms.uFogDensity.value = sky.fog.density;
    this.waterfallUniforms.uColB.value.copy(sky.uniforms.uHorizon.value).lerp(new THREE.Color('#86cfe0'), 0.55);
  }
}

