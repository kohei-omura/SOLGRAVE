/* ══════════════════════════════════════════════════════════════
   anime.js ── アニメ調の景色
     ・空：澄んだ三段の青、塗り分けた積雲と地平の入道雲、星空と星雲
     ・遠くの山並み
     ・木の葉：球の向きで塗った葉の札を重ねた、ふわりとした樹冠
     ・漂う粒：花びら・綿毛・雪・火の粉・星屑（動きはすべて頂点シェーダー）
     外部の画像は使わない。雲と葉の絵は、最初に一度だけ計算して作る。
   ══════════════════════════════════════════════════════════════ */
import * as THREE from 'three';

/* 地上の日差しの向き（空の太陽と、光源の位置をそろえる） */
export const SUN = new THREE.Vector3(24, 24, 19);

/* 風や雲の時計。world.update が毎フレーム進める */
export const CLOCK = { value: 0 };

/* ── 継ぎ目なく並ぶ雲の素（R：大きなうねり、G：細かなもこもこ） ── */
let _noise = null;
function cloudNoise() {
  if (_noise) return _noise;
  const N = 256, out = new Uint8Array(N * N * 4);
  const layer = (freq, seed) => {
    let s = seed; const r = () => (s = (s * 16807) % 2147483647) / 2147483647;
    const g = Float32Array.from({ length: freq * freq }, r);
    return (x, y) => {
      const u = x / N * freq, v = y / N * freq, i = Math.floor(u), j = Math.floor(v);
      const f = u - i, h = v - j, a = f * f * (3 - 2 * f), b = h * h * (3 - 2 * h);
      const at = (p, q) => g[(q % freq) * freq + (p % freq)];
      return (at(i, j) * (1 - a) + at(i + 1, j) * a) * (1 - b) + (at(i, j + 1) * (1 - a) + at(i + 1, j + 1) * a) * b;
    };
  };
  const mk = (base, oct, seed) => Array.from({ length: oct }, (_, k) => layer(base << k, seed + k * 101));
  const A = mk(4, 5, 77), B = mk(8, 5, 991);
  const fbm = (L, x, y, billow) => { let v = 0, a = 0.5, t = 0; for (const l of L) { const n = l(x, y); v += a * (billow ? 1 - Math.abs(n * 2 - 1) : n); t += a; a *= 0.5; } return v / t; };
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const i = (y * N + x) * 4;
    out[i] = Math.max(0, Math.min(255, (fbm(A, x, y) - 0.2) / 0.6 * 255));
    out[i + 1] = Math.max(0, Math.min(255, (fbm(B, x, y, true) - 0.25) / 0.6 * 255));
    out[i + 3] = 255;
  }
  const t = new THREE.DataTexture(out, N, N);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.minFilter = t.magFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return (_noise = t);
}

/* 地域の空の色（直線空間）。昼は澄んだ青を芯に、地域の色を地平へ混ぜる */
export function skyPalette(theme) {
  const T = theme || {}, base = new THREE.Color(T.sky || 0xa8bcd4), props = T.props || 'meadow';
  const dark = props === 'demon' || props === 'stars';
  if (dark) {
    const demon = props === 'demon';
    return { dark, demon,
      zen: new THREE.Color(demon ? 0x16060f : 0x05071a), mid: new THREE.Color(demon ? 0x4a1026 : 0x141a4a), hor: new THREE.Color(demon ? 0xb0343a : 0x4a3a8a),
      cl: new THREE.Color(demon ? 0x8a2a3a : 0x6a5ac8), cd: new THREE.Color(demon ? 0x2a0a16 : 0x1a1a4a) };
  }
  const warm = props === 'sakura' ? new THREE.Color(0xffd0dc) : props === 'desert' ? new THREE.Color(0xffe2ae) : null;
  const hor = new THREE.Color(0xcdeaff).lerp(base, 0.25); if (warm) hor.lerp(warm, 0.65);
  const zen = new THREE.Color(props === 'desert' ? 0x2a78cc : 0x1c62d2), mid = new THREE.Color(0x62b2f4);
  if (props === 'snow') { zen.lerp(new THREE.Color(0x5a86b8), 0.4); mid.lerp(base, 0.35); }
  if (props === 'sakura') mid.lerp(new THREE.Color(0xb8b4f0), 0.4);
  return { dark, demon: false, zen, mid, hor,
    cl: new THREE.Color(warm ? 0xfff2ea : 0xffffff), cd: new THREE.Color(props === 'sakura' ? 0xd0b0dc : 0x9cb8e4) };
}

export function animeSky(theme) {
  const P = skyPalette(theme);
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: { uNoise: { value: cloudNoise() }, uTime: CLOCK, sunDir: { value: SUN.clone().normalize() },
      uZen: { value: P.zen }, uMid: { value: P.mid }, uHor: { value: P.hor }, uCl: { value: P.cl }, uCd: { value: P.cd } },
    defines: P.dark ? { NIGHT: 1 } : {},
    vertexShader: 'varying vec3 vDir; void main(){ vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `
      uniform sampler2D uNoise; uniform float uTime; uniform vec3 sunDir, uZen, uMid, uHor, uCl, uCd; varying vec3 vDir;
      float hsh(vec3 p){ return fract(sin(dot(p, vec3(12.9898, 78.233, 45.164))) * 43758.5453); }
      float dens(vec2 p){ return texture2D(uNoise, p * 0.11 + uTime * 0.0011).r * 0.72 + texture2D(uNoise, p * 0.31 + uTime * 0.0019).g * 0.28; }
      void main(){
        vec3 d = normalize(vDir); float h = d.y;
        vec3 c = mix(uHor, uMid, smoothstep(0.0, 0.24, h));
        c = mix(c, uZen, smoothstep(0.16, 0.8, h));
        float az = atan(d.z, d.x) / 6.2831853;
        #ifdef NIGHT
          // 星雲と、大きさの違う瞬く星
          float neb = texture2D(uNoise, d.xz * 0.35 + d.y * 0.2 + uTime * 0.0004).r;
          c += uCl * smoothstep(0.5, 0.95, neb) * smoothstep(0.0, 0.4, h) * 0.45;
          vec3 q = floor(d * 190.0); float r = hsh(q);
          float st = step(0.9955, r) * length(fract(d * 190.0) - 0.5);
          c += vec3(0.9, 0.95, 1.0) * step(0.9955, r) * smoothstep(0.5, 0.05, st) * (0.8 + 0.6 * sin(uTime * 2.0 + r * 900.0)) * smoothstep(0.0, 0.15, h);
          vec3 md = normalize(vec3(-0.5, 0.42, -0.7)); float m = dot(d, md);
          c += uCl * pow(max(m, 0.0), 40.0) * 0.7;
          vec3 mc = mix(vec3(0.95, 0.97, 1.0), vec3(1.0, 0.32, 0.28), step(uCl.b, uCl.r)) * (0.82 + 0.18 * texture2D(uNoise, d.xy * 3.0).r);
          c = mix(c, mc, smoothstep(0.9945, 0.9952, m));
        #else
          float s = max(dot(d, sunDir), 0.0);
          c += vec3(1.0, 0.88, 0.62) * (pow(s, 6.0) * 0.12 + pow(s, 48.0) * 0.3);
          c = mix(c, vec3(2.2, 2.0, 1.6), smoothstep(0.9982, 0.9988, s));
          // 頭上の積雲：明るい面と影の面を塗り分ける
          if (h > 0.03) {
            vec2 p = d.xz / (h + 0.3) * 1.6;
            float n = dens(p), n2 = dens(p + sunDir.xz * 0.16);
            float a = smoothstep(0.63, 0.67, n) * smoothstep(0.05, 0.2, h);
            float lit = smoothstep(-0.02, 0.015, n - n2);
            vec3 cc = mix(uCd, uCl, 0.35 * lit + 0.65 * smoothstep(0.84, 0.66, n));
            c = mix(c, cc, a * 0.94);
          }
        #endif
        // 地平の入道雲
        float bil = texture2D(uNoise, vec2(az * 5.0, h * 1.6)).g * 0.6 + texture2D(uNoise, vec2(az * 13.0, h * 3.9)).g * 0.4;
        float top = 0.0 + 0.16 * smoothstep(0.42, 0.75, texture2D(uNoise, vec2(az * 3.0 + uTime * 0.0002, 0.37)).r) + (bil - 0.45) * 0.2;
        float ma = smoothstep(top + 0.006, top - 0.006, h);
        float ml = smoothstep(-0.05, 0.02, h - top + bil * 0.06);
        c = mix(c, mix(mix(uCd, uHor, 0.35), uCl, ml), ma * smoothstep(-0.02, 0.03, h) * 0.92);
        c = mix(c, uHor * 0.92, smoothstep(0.035, -0.02, h));
        gl_FragColor = vec4(c, 1.0);
      }`
  });
  const sky = new THREE.Mesh(new THREE.SphereGeometry(230, 32, 20), mat);
  sky.frustumCulled = false; sky.renderOrder = -10;
  return sky;
}

/** 遠くの山並み（二重。奥ほど空の色に溶ける） */
export function animeRidges(theme) {
  const P = skyPalette(theme), props = (theme && theme.props) || 'meadow';
  const g = new THREE.Group();
  if (props === 'clouds' || props === 'stars') return g;
  const near = { snow: 0xc8dcf0, desert: 0xd89a68, demon: 0x3a1020, sakura: 0x8a8ac0, sea: 0x5a92c0 }[props] || 0x4f94a8;
  [[212, 30, 0.72, 5], [196, 17, 0.42, 9]].forEach(([R, H, fade, seed], k) => {
    const N = 180, pos = [], col = [], idx = [];
    const top = new THREE.Color(near).lerp(P.hor, fade), bot = top.clone().lerp(P.hor, 0.75);
    for (let i = 0; i <= N; i++) {
      const a = i / N * Math.PI * 2;
      let h = 0; [3, 7, 13, 29, 51].forEach((f, j) => { h += Math.abs(Math.sin(a * f * 0.5 + seed * (j + 1))) / (j + 1.3); });
      h = H * (0.25 + h * 0.42) * (props === 'desert' ? 0.6 : 1);
      const x = Math.cos(a) * R, z = Math.sin(a) * R;
      pos.push(x, -2, z, x, h, z); col.push(bot.r, bot.g, bot.b, top.r, top.g, top.b);
      if (i < N) { const b = i * 2; idx.push(b, b + 1, b + 2, b + 2, b + 1, b + 3); }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    geo.setIndex(idx);
    const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, fog: false }));
    m.renderOrder = -9 + k; m.frustumCulled = false;
    g.add(m);
  });
  return g;
}

/* ── 葉の札 ── */
let _leafTex = null;
function leafTexture() {
  if (_leafTex) return _leafTex;
  const N = 128, c = document.createElement('canvas'); c.width = c.height = N;
  const x = c.getContext('2d');
  let s = 4711; const r = () => (s = (s * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 46; i++) {
    const a = r() * 6.283, d = Math.sqrt(r()) * N * 0.36, L = N * (0.09 + r() * 0.06);
    const v = Math.round(205 + r() * 50);
    x.save(); x.translate(N / 2 + Math.cos(a) * d, N / 2 + Math.sin(a) * d); x.rotate(a + (r() - 0.5) * 1.4);
    x.fillStyle = 'rgb(' + v + ',' + v + ',' + v + ')';
    x.beginPath(); x.moveTo(-L, 0); x.quadraticCurveTo(0, -L * 0.75, L, 0); x.quadraticCurveTo(0, L * 0.75, -L, 0); x.fill();
    x.restore();
  }
  _leafTex = new THREE.CanvasTexture(c); _leafTex.colorSpace = THREE.SRGBColorSpace;
  return _leafTex;
}
/**
 * 樹冠をまとめて一回の描画で作る。
 * @param crowns [{ x, y, z, r, color, n }]　球の中心・半径・葉の色・札の数
 */
export function foliage(crowns, cull) {
  let total = 0; crowns.forEach(c => { total += c.n || 18; });
  const geo = new THREE.PlaneGeometry(1, 1);
  const N = new Float32Array(total * 3), Rn = new Float32Array(total);
  const mat = new THREE.MeshStandardMaterial({ map: leafTexture(), alphaTest: 0.5, side: THREE.DoubleSide, roughness: 1, metalness: 0 });
  mat.envMapIntensity = 0.5;
  // 札は常にこちらを向き、陰影は樹冠の球の向きで付ける（一枚ずつの平たさが消える）
  mat.onBeforeCompile = sh => {
    sh.uniforms.uTime = CLOCK;
    sh.vertexShader = 'uniform float uTime; attribute vec3 aN; attribute float aR;\n' + sh.vertexShader
      .replace('#include <defaultnormal_vertex>', 'vec3 transformedNormal = normalize( ( viewMatrix * vec4( aN, 0.0 ) ).xyz );')
      .replace('#include <project_vertex>', `
        vec3 ctr = instanceMatrix[3].xyz; float sz = length(instanceMatrix[0].xyz);
        float sw = sin(uTime * 1.3 + ctr.x * 0.4 + ctr.z * 0.3) * 0.09 + sin(uTime * 2.9 + ctr.x * 1.7 + ctr.y) * 0.04;
        ctr.x += sw * ctr.y * 0.2; ctr.z += sw * ctr.y * 0.12;
        vec4 mvPosition = viewMatrix * vec4(ctr, 1.0);
        float ro = aR + sw * 0.8, cr = cos(ro), sr = sin(ro);
        mvPosition.xy += mat2(cr, sr, -sr, cr) * position.xy * sz;
        gl_Position = projectionMatrix * mvPosition;`);
    sh.fragmentShader = sh.fragmentShader.replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\n normal = normalize( vNormal );')
      .replace('#include <dithering_fragment>', '#include <dithering_fragment>\n gl_FragColor.a = 0.4;');   // 輪郭線を薄くする印
  };
  mat.customProgramCacheKey = () => 'foliage';
  const im = new THREE.InstancedMesh(geo, mat, total);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), p = new THREE.Vector3(), sc = new THREE.Vector3(), c = new THREE.Color(), hsl = {};
  let s = 90210; const r = () => (s = (s * 16807) % 2147483647) / 2147483647;
  let i = 0;
  crowns.forEach(cr => {
    const n = cr.n || 18; new THREE.Color(cr.color).getHSL(hsl);
    for (let k = 0; k < n; k++, i++) {
      const y = 1 - (k + 0.5) / n * 1.75, w = Math.sqrt(Math.max(0, 1 - y * y)), a = k * 2.39996 + r() * 0.5;
      const nx = Math.cos(a) * w, nz = Math.sin(a) * w, k2 = 0.72 + r() * 0.22;
      p.set(cr.x + nx * cr.r * k2, cr.y + y * cr.r * k2 * 0.85, cr.z + nz * cr.r * k2);
      const sz = cr.r * (0.95 + r() * 0.35); sc.set(sz, sz, sz);
      im.setMatrixAt(i, m.compose(p, q, sc));
      N[i * 3] = nx; N[i * 3 + 1] = y * 0.9 + 0.12; N[i * 3 + 2] = nz; Rn[i] = r() * 6.283;
      // 上ほど明るく黄みに、下ほど深く
      c.setHSL(hsl.h - y * 0.018 + (r() - 0.5) * 0.02, Math.min(1, hsl.s * 1.05), Math.min(0.9, hsl.l * (1 + y * 0.16 + (r() - 0.5) * 0.1)));
      im.setColorAt(i, c);
    }
  });
  geo.setAttribute('aN', new THREE.InstancedBufferAttribute(N, 3));
  geo.setAttribute('aR', new THREE.InstancedBufferAttribute(Rn, 1));
  im.frustumCulled = !!cull; im.receiveShadow = false;
  return im;
}

/** 野の花：上を向いた五弁を、色ごとの群れで散らす */
export function flowers(spots, palette) {
  const sh = new THREE.Shape();
  for (let i = 0; i <= 40; i++) { const a = i / 40 * Math.PI * 2, R = 0.55 + 0.45 * Math.abs(Math.cos(a * 2.5)); sh[i ? 'lineTo' : 'moveTo'](Math.cos(a) * R, Math.sin(a) * R); }
  const geo = new THREE.ShapeGeometry(sh, 1); geo.rotateX(-Math.PI / 2);
  const im = new THREE.InstancedMesh(geo, new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, roughness: 1 }), spots.length);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), p = new THREE.Vector3(), s = new THREE.Vector3(), c = new THREE.Color();
  spots.forEach(([x, z, r], i) => {
    e.set((r - 0.5) * 0.9, r * 20, ((r * 7) % 1 - 0.5) * 0.9); const k = 0.11 + (r * 13 % 1) * 0.09;
    im.setMatrixAt(i, m.compose(p.set(x, 0.38 + (r * 5 % 1) * 0.3, z), q.setFromEuler(e), s.set(k, k, k)));
    im.setColorAt(i, c.set(palette[Math.floor((Math.sin(x * 0.12) + Math.cos(z * 0.1) + 2) * 2.3) % palette.length]));
  });
  return im;
}

/* ── 漂う粒 ── */
const MOTES = {
  meadow: { n: 90, size: 0.09, col: 0xfff4c0, vel: [0.5, 0.05, 0.25], sway: 0.8, shape: 0, a: 0.75 },
  forest: { n: 120, size: 0.11, col: 0xc8ffa0, vel: [0.15, 0.1, 0.1], sway: 1.0, shape: 0, a: 0.85 },
  city:   { n: 70, size: 0.08, col: 0xfff0d0, vel: [0.4, 0.05, 0.2], sway: 0.6, shape: 0, a: 0.6 },
  sea:    { n: 70, size: 0.08, col: 0xe8f8ff, vel: [0.9, 0.1, 0.3], sway: 0.7, shape: 0, a: 0.6 },
  sakura: { n: 220, size: 0.2, col: 0xffa8c4, vel: [0.9, -0.75, 0.4], sway: 1.3, shape: 1, a: 1 },
  snow:   { n: 300, size: 0.12, col: 0xffffff, vel: [0.4, -1.1, 0.2], sway: 0.7, shape: 0, a: 0.9 },
  desert: { n: 110, size: 0.07, col: 0xffdfa0, vel: [2.6, 0.1, 0.8], sway: 0.4, shape: 0, a: 0.6 },
  clouds: { n: 110, size: 0.13, col: 0xffe9a0, vel: [0.2, 0.25, 0.1], sway: 0.7, shape: 2, a: 0.9 },
  demon:  { n: 170, size: 0.11, col: 0xff6a30, vel: [0.3, 0.9, 0.1], sway: 0.9, shape: 0, a: 1 },
  stars:  { n: 130, size: 0.15, col: 0xa8d8ff, vel: [0.1, 0.18, 0.05], sway: 0.5, shape: 2, a: 0.9 },
  under:  { n: 80, size: 0.07, col: 0x9ab8ff, vel: [0.12, 0.1, 0.08], sway: 0.6, shape: 0, a: 0.5 }
};
export class Motes {
  constructor(scene) {
    const MAX = 300, seed = new Float32Array(MAX * 4);
    for (let i = 0; i < seed.length; i++) seed[i] = Math.random();
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(MAX * 3), 3));
    g.setAttribute('aS', new THREE.BufferAttribute(seed, 4));
    this.mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false,
      uniforms: { uTime: CLOCK, uC: { value: new THREE.Vector3() }, uV: { value: new THREE.Vector3() }, uCol: { value: new THREE.Color() },
        uSize: { value: 0.1 }, uSway: { value: 1 }, uA: { value: 1 }, uShape: { value: 0 }, uH: { value: 600 } },
      vertexShader: `
        attribute vec4 aS; uniform float uTime, uSize, uSway, uH; uniform vec3 uC, uV; varying float vA; varying float vR; varying float vF;
        void main(){
          vec3 B = vec3(34.0, 12.0, 34.0);
          vec3 p = aS.xyz * B + uV * uTime * (0.6 + aS.w * 0.8);
          p.x += sin(uTime * 0.9 + aS.w * 40.0) * uSway; p.z += cos(uTime * 0.7 + aS.x * 40.0) * uSway; p.y += sin(uTime * 0.8 + aS.z * 40.0) * uSway * 0.35;
          vec3 o = uC - B * vec3(0.5, 0.0, 0.5);
          p = o + mod(p - o, B);
          vec3 e = abs(p - uC - vec3(0.0, 6.0, 0.0)) / (B * 0.5);
          vA = (1.0 - smoothstep(0.75, 1.0, max(max(e.x, e.z), e.y))) * (0.55 + 0.45 * sin(uTime * 1.7 + aS.y * 50.0));
          vR = uTime * (1.0 + aS.w * 2.0) + aS.x * 6.28; vF = cos(uTime * 2.3 + aS.y * 30.0);
          vec4 mv = viewMatrix * vec4(p, 1.0);
          gl_Position = projectionMatrix * mv;
          gl_PointSize = min(64.0, uSize * (0.6 + aS.w * 0.8) * projectionMatrix[1][1] * uH / max(0.5, -mv.z));
          vA *= smoothstep(1.0, 3.0, -mv.z);
        }`,
      fragmentShader: `
        uniform vec3 uCol; uniform float uA, uShape; varying float vA, vR, vF;
        void main(){
          vec2 d = (gl_PointCoord - 0.5) * 2.0; float a; vec3 c = uCol;
          if (uShape < 0.5) { float r = length(d); a = smoothstep(1.0, 0.0, r); a = a * a + smoothstep(0.35, 0.2, r); c *= 1.3; }
          else if (uShape < 1.5) {                       // 花びら：回りながらひらめく
            d = mat2(cos(vR), sin(vR), -sin(vR), cos(vR)) * d; d.y /= 0.35 + 0.65 * abs(vF);
            float w = 0.62 * sqrt(max(0.0, 1.0 - d.x * d.x)) * (0.75 - d.x * 0.35);
            a = smoothstep(w, w - 0.12, abs(d.y)) * step(d.x, 0.85 - 0.25 * step(abs(d.y), 0.12)); c *= 0.85 + 0.35 * vF;
          } else { vec2 q = abs(d); a = smoothstep(0.24, 0.0, q.x * q.y * 9.0 + length(d) * 0.22 - 0.02); c *= 1.6; }   // 四条の星
          a *= vA * uA; if (a < 0.01) discard;
          gl_FragColor = vec4(c, min(a, 1.0));
        }`
    });
    this.geo = g;
    this.points = new THREE.Points(g, this.mat); this.points.frustumCulled = false; this.points.visible = false;
    scene.add(this.points);
  }
  /** kind：地域の飾り（props）か 'under'（地下）。null で消す */
  set(kind, color) {
    const M = MOTES[kind]; this.points.visible = !!M; if (!M) return;
    const U = this.mat.uniforms;
    this.geo.setDrawRange(0, M.n);
    U.uSize.value = M.size; U.uCol.value.set(color == null ? M.col : color); U.uV.value.set(M.vel[0], M.vel[1], M.vel[2]);
    U.uSway.value = M.sway; U.uA.value = M.a; U.uShape.value = M.shape;
    this.mat.blending = M.shape === 1 || kind === 'snow' ? THREE.NormalBlending : THREE.AdditiveBlending;
  }
  update(p, h) { if (!this.points.visible) return; this.mat.uniforms.uC.value.set(p.x, p.y, p.z); this.mat.uniforms.uH.value = h * 0.5; }
}

/* ── 天窓の光 ── */
let _ray = null, _pool = null;
/** 光の筋：縁ほど淡く、筋がゆっくり流れ、床へ向けて溶ける */
export function rayMaterial() {
  return _ray || (_ray = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
    uniforms: { uNoise: { value: cloudNoise() }, uTime: CLOCK },
    vertexShader: 'varying vec2 vUv; varying float vF; varying float vD; void main(){ vUv = uv; vec4 mv = modelViewMatrix * vec4(position, 1.0); vec3 n = normalize(normalMatrix * normal); vF = dot(n, normalize(-mv.xyz)); vD = -mv.z; gl_Position = projectionMatrix * mv; }',
    fragmentShader: `
      uniform sampler2D uNoise; uniform float uTime; varying vec2 vUv; varying float vF, vD;
      void main(){
        float soft = pow(abs(vF), 1.7);
        float s = texture2D(uNoise, vec2(vUv.x * 3.0 + uTime * 0.012, 0.21)).r * 0.6 + texture2D(uNoise, vec2(vUv.x * 7.0 - uTime * 0.02, 0.63)).g * 0.4;
        float a = soft * (0.25 + 0.95 * smoothstep(0.35, 0.75, s)) * smoothstep(0.0, 0.55, vUv.y) * smoothstep(1.0, 0.9, vUv.y) * smoothstep(1.5, 6.0, vD);
        gl_FragColor = vec4(vec3(1.0, 0.9, 0.66), a * 0.26);
      }`
  }));
}
/** 床の光だまり：縁がゆらぐ、木漏れ日のような斑 */
export function poolMaterial() {
  return _pool || (_pool = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: { uNoise: { value: cloudNoise() }, uTime: CLOCK },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `
      uniform sampler2D uNoise; uniform float uTime; varying vec2 vUv;
      void main(){
        vec2 d = (vUv - 0.5) * 2.0; float r = length(d);
        float n = texture2D(uNoise, d * 0.22 + uTime * 0.008).g, m = texture2D(uNoise, d * 0.35 - uTime * 0.01).g;
        float a = smoothstep(1.0, 0.25, r + (n - 0.5) * 0.5) * (0.4 + 0.6 * smoothstep(0.35, 0.6, m)) * smoothstep(1.0, 0.9, r);
        gl_FragColor = vec4(vec3(1.0, 0.88, 0.62), a * 0.34);
      }`
  }));
}

/** 床に回り続ける大きな陣（主の間） */
export function sigilMaterial(color) {
  return new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
    uniforms: { uTime: CLOCK, uCol: { value: new THREE.Color(color) }, opacity: { value: 1 } },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `
      uniform float uTime, opacity; uniform vec3 uCol; varying vec2 vUv;
      float ln(float d, float w){ return smoothstep(w, w * 0.25, abs(d)); }
      void main(){
        vec2 d = (vUv - 0.5) * 2.0; float r = length(d), an = atan(d.y, d.x), L = 0.0;
        L += ln(r - 0.96, 0.012) + ln(r - 0.9, 0.006) + ln(r - 0.64, 0.008) + ln(r - 0.6, 0.004) + ln(r - 0.3, 0.007);
        L += step(0.5, fract((an + uTime * 0.05) * 7.639)) * ln(r - 0.93, 0.02) * 0.8;
        L += step(0.35, fract((an - uTime * 0.08) * 3.8197)) * step(0.3, fract((an - uTime * 0.08) * 19.0986)) * ln(r - 0.77, 0.045) * 0.55;
        for (int i = 0; i < 3; i++) { float s = an + uTime * 0.03 + float(i) * 0.5236; L += ln(r * cos(mod(s, 1.5708) - 0.7854) - 0.45, 0.007) * step(r, 0.64); }
        float pulse = 0.75 + 0.25 * sin(uTime * 1.6 - r * 5.0);
        float a = min(L, 1.0) * step(r, 0.985) * pulse * 0.75 + smoothstep(1.0, 0.0, r) * 0.05;
        gl_FragColor = vec4(uCol * 1.1, a * opacity);
      }`
  });
}
