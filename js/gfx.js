/* ══════════════════════════════════════════════════════════════
   gfx.js ── レンダラ・材質・ポスト処理
     テクスチャは外部ファイルを使わず Canvas から作る
   ══════════════════════════════════════════════════════════════ */
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { FXAAShader } from 'three/addons/shaders/FXAAShader.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { SMAAPass } from 'three/addons/postprocessing/SMAAPass.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { Pass, FullScreenQuad } from 'three/addons/postprocessing/Pass.js';

/* ── 値ノイズ（決定論） ───────────────────────── */
function hash2(x, y, seed) {
  let h = x * 374761393 + y * 668265263 + (seed || 0) * 1442695040;
  h = (h ^ (h >> 13)) * 1274126177;
  return ((h ^ (h >> 16)) >>> 0) / 4294967295;
}
function smooth(t) { return t * t * (3 - 2 * t); }
function valueNoise(x, y, seed) {
  const xi = Math.floor(x), yi = Math.floor(y);
  const xf = x - xi, yf = y - yi;
  const a = hash2(xi, yi, seed), b = hash2(xi + 1, yi, seed);
  const c = hash2(xi, yi + 1, seed), d = hash2(xi + 1, yi + 1, seed);
  const u = smooth(xf), v = smooth(yf);
  return (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v;
}
function fbm(x, y, oct, seed) {
  let v = 0, amp = 0.5, f = 1;
  for (let i = 0; i < (oct || 4); i++) { v += valueNoise(x * f, y * f, seed) * amp; f *= 2; amp *= 0.5; }
  return v;
}

/* ── Canvas からテクスチャを作る ─────────────── */
export function noiseTexture(size, scale, seed, tint) {
  size = size || 256;
  const c = document.createElement('canvas'); c.width = c.height = size;
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(size, size);
  const t = tint || [1, 1, 1];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const n = fbm(x / size * (scale || 8), y / size * (scale || 8), 5, seed || 1);
      // 素の色を潰さないよう、濃淡の振れ幅を狭めて明るい側へ寄せる
      const v = Math.max(0, Math.min(255, (0.72 + n * 0.28) * 255));
      const i = (y * size + x) * 4;
      img.data[i] = v * t[0]; img.data[i + 1] = v * t[1]; img.data[i + 2] = v * t[2]; img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** ノイズから法線マップを作る */
export function normalTexture(size, scale, seed, strength) {
  size = size || 256; strength = strength || 2.2;
  const c = document.createElement('canvas'); c.width = c.height = size;
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(size, size);
  const h = (x, y) => fbm(((x + size) % size) / size * (scale || 8), ((y + size) % size) / size * (scale || 8), 5, seed || 1);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (h(x + 1, y) - h(x - 1, y)) * strength;
      const dy = (h(x, y + 1) - h(x, y - 1)) * strength;
      let nx = -dx, ny = -dy, nz = 1;
      const len = Math.hypot(nx, ny, nz);
      nx /= len; ny /= len; nz /= len;
      const i = (y * size + x) * 4;
      img.data[i] = (nx * 0.5 + 0.5) * 255;
      img.data[i + 1] = (ny * 0.5 + 0.5) * 255;
      img.data[i + 2] = (nz * 0.5 + 0.5) * 255;
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

/** 粗さマップ（白いほどザラつく） */
export function roughTexture(size, scale, seed, lo, hi) {
  size = size || 256; lo = lo == null ? 0.45 : lo; hi = hi == null ? 0.95 : hi;
  const c = document.createElement('canvas'); c.width = c.height = size;
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(size, size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const n = fbm(x / size * (scale || 6), y / size * (scale || 6), 4, seed || 7);
      const v = (lo + n * (hi - lo)) * 255;
      const i = (y * size + x) * 4;
      img.data[i] = img.data[i + 1] = img.data[i + 2] = v; img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

/* ── ビネット・グレイン・色収差 ───────────────── */
export const GradeShader = {
  uniforms: {
    tDiffuse: { value: null },
    time: { value: 0 },
    vignette: { value: 0.82 },
    grain: { value: 0.03 },
    aberr: { value: 0.0002 },
    anime: { value: 0 },
    texel: { value: new THREE.Vector2(0.001, 0.001) },
    sharp: { value: 0.35 }
  },
  vertexShader: `
    varying vec2 vUv;
    void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }
  `,
  fragmentShader: `
    uniform sampler2D tDiffuse;
    uniform float time, vignette, grain, aberr, anime, sharp; uniform vec2 texel;
    varying vec2 vUv;
    float rand(vec2 c){ return fract(sin(dot(c, vec2(12.9898,78.233))) * 43758.5453); }
    void main(){
      vec2 uv = vUv;
      vec2 d = uv - 0.5;
      // 色収差：外周ほどRGBをずらす
      float r2 = dot(d,d);
      vec2 off = d * r2 * aberr * 40.0;
      vec4 col;
      col.r = texture2D(tDiffuse, uv + off).r;
      col.g = texture2D(tDiffuse, uv).g;
      col.b = texture2D(tDiffuse, uv - off).b;
      col.a = 1.0;
          // 光の重なりで画面が白く飛ばないよう、明るさに天井を設ける（色みは保つ）
          float pk = max(col.r, max(col.g, col.b)); if (pk > 1.0) col.rgb *= (1.0 + 1.1 * (1.0 - exp(-(pk - 1.0) * 0.7))) / pk;
      // 映画のような色：暗部は青く、明部は暖かく、ゆるいS字で締める
      float l = dot(col.rgb, vec3(0.2126, 0.7152, 0.0722));
      float cool = mix(0.55, 0.25, anime), warm = mix(0.5, 0.3, anime);
      col.rgb = mix(col.rgb, col.rgb * vec3(0.92, 0.98, 1.08), (1.0 - smoothstep(0.0, 0.45, l)) * cool);
      col.rgb = mix(col.rgb, col.rgb * vec3(1.06, 1.01, 0.93), smoothstep(0.55, 1.0, l) * warm);
      col.rgb = clamp(col.rgb, 0.0, 1.0);
      col.rgb = mix(col.rgb, col.rgb * col.rgb * (3.0 - 2.0 * col.rgb), mix(0.28, 0.18, anime));
      // 彩度を持ち上げる（アニメ調はさらに鮮やかに）
      float l2 = dot(col.rgb, vec3(0.2126, 0.7152, 0.0722));
      col.rgb = mix(vec3(l2), col.rgb, mix(1.08, 1.22, anime));
      // ビネット
      float v = smoothstep(0.85, 0.18, length(d) * vignette);
      col.rgb *= mix(0.78, 1.0, v);
      // フィルムグレイン
      float g = rand(uv * 800.0 + time) - 0.5;
      col.rgb += g * grain;
      gl_FragColor = col;
    }
  `
};

/* ── レンダラ一式 ─────────────────────────── */
/**
 * 色みはそのまま、明るさだけを見やすい幅へ収める（層ごとの素材の差で、真っ暗・白飛びになるのを防ぐ）
 */
export function toneColor(hex, lo, hi) {
  const c = new THREE.Color(hex), L = Math.max(1e-4, c.r * 0.2126 + c.g * 0.7152 + c.b * 0.0722);
  const want = lo + (hi - lo) * Math.pow(Math.min(1, L / 0.8), 0.55), k = want / L;
  // 暗い色を持ち上げるほど色みが強く出すぎるので、そのぶん灰へ寄せる
  const s = Math.max(0.4, 1 - 0.27 * Math.max(0, Math.log2(k)));
  c.setRGB(L + (c.r - L) * s, L + (c.g - L) * s, L + (c.b - L) * s);
  c.multiplyScalar(k);
  const top = Math.max(c.r, c.g, c.b); if (top > 1) c.multiplyScalar(1 / top);
  return c.getHex();
}

/** いまの描き方。材質や景色を作る側が見る */
export const LOOK = { anime: false };

/**
 * アニメ調（原神・ゼンゼロ型）の陰影：光と影の境を細い帯にして、面をくっきり塗り分ける。
 * すべての質感のある材質（MeshStandard／Physical）の直接光に効く。材質の作り直しは不要。
 * 材質が初めて組み立てられる前に一度だけ呼ぶ。
 */
export function applyAnimeShading() {
  const C = THREE.ShaderChunk;
  if (C.__anime) return;
  // 配布版は改行や字下げが詰められているため、空白の数に頼らず探す
  const from = /float dotNL = saturate\( dot\( geometryNormal, directLight\.direction \) \);\s*vec3 irradiance = dotNL \* directLight\.color;/;
  if (!from.test(C.lights_physical_pars_fragment)) { console.error('アニメ調の陰影を差し込めませんでした'); return; }
  // 面の塗り（拡散）だけを段分けにし、つや（鏡面）は元の計算のまま残す。強すぎる近くの灯りは頭を抑える
  C.lights_physical_pars_fragment = C.lights_physical_pars_fragment.replace(from,
    'float ndl = dot( geometryNormal, directLight.direction );\n\tfloat dotNL = saturate( ndl );\n' +
    '\tvec3 irradiance = dotNL * directLight.color;\n' +
    '\tfloat dlL = max( directLight.color.r, max( directLight.color.g, directLight.color.b ) );\n' +
    '\tvec3 toonIrr = directLight.color / ( 1.0 + max( 0.0, dlL - 4.0 ) * 0.3 ) * mix( 0.06, 0.78, smoothstep( 0.0, 0.1, ndl ) );')
    .replace(/reflectedLight\.directDiffuse \+= irradiance \* BRDF_Lambert/, 'reflectedLight.directDiffuse += toonIrr * BRDF_Lambert');
  // 敵や主（ANIME_RIM の印を持つ材質）：輪郭の内側に光の帯を入れ、暗い背景から浮き立たせる
  C.lights_fragment_end += `
#ifdef ANIME_RIM
  { float eK = 1.0 - saturate( dot( geometryViewDir, geometryNormal ) );
    float bnd = smoothstep( 0.55, 0.72, eK ) * smoothstep( -0.5, 0.35, ( vec4( geometryNormal, 0.0 ) * viewMatrix ).y );
    reflectedLight.indirectDiffuse += ( material.diffuseColor * 0.7 + vec3( 0.10, 0.12, 0.17 ) ) * bnd; }
#endif
`;
  C.__anime = true;
}

/**
 * アニメ調の場面描画：場面を描いたうえで、奥行きの段差（物の外形）に細い輪郭線を引く。
 * 平らな面の奥行きの傾きでは線が出ないよう、奥行きの逆数の二階差分で段差だけを拾う。
 * RenderPass の代わりに一番先に置く（描画の呼び出し数は増えない。全画面の処理が一回増えるだけ）。
 */
class AnimeScenePass extends Pass {
  constructor(scene, camera) {
    super();
    this.scene = scene; this.camera = camera;
    this.rt = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType });
    this.rt.depthTexture = new THREE.DepthTexture(1, 1);
    this.rt.depthTexture.type = THREE.UnsignedIntType;
    this.quad = new FullScreenQuad(new THREE.ShaderMaterial({
      uniforms: { tColor: { value: null }, tDepth: { value: null }, texel: { value: new THREE.Vector2() }, near: { value: 0.1 }, far: { value: 260 }, ink: { value: new THREE.Color(0x14101c) } },
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: `
        uniform sampler2D tColor, tDepth; uniform vec2 texel; uniform float near, far; uniform vec3 ink; varying vec2 vUv;
        float lin(float d){ float z = d * 2.0 - 1.0; return (2.0 * near * far) / (far + near - z * (far - near)); }
        float inv(vec2 uv){ return 1.0 / lin(texture2D(tDepth, uv).r); }
        void main(){
          vec4 col = texture2D(tColor, vUv);
          float dc = texture2D(tDepth, vUv).r;
          float c = 1.0 / lin(dc);
          vec2 o = texel * 1.6;
          float l = inv(vUv - vec2(o.x, 0.0)), r = inv(vUv + vec2(o.x, 0.0)), u = inv(vUv + vec2(0.0, o.y)), d = inv(vUv - vec2(0.0, o.y));
          float lap = (abs(l + r - 2.0 * c) + abs(u + d - 2.0 * c)) / max(c, 1e-5);
          float edge = smoothstep(0.025, 0.09, lap);
          float dist = 1.0 / max(c, 1e-5);
          edge *= smoothstep(90.0, 30.0, dist);
          // 葉や草は透明度に印（1未満）を持つ。一枚ごとの線でうるさくならないよう、ごく薄くする
          edge *= mix(0.12, 1.0, step(0.7, col.a)); col.a = 1.0;
          col.rgb = mix(col.rgb, col.rgb * 0.22 + ink * 0.6, edge * 0.85);
          gl_FragColor = col;
        }`,
      depthTest: false, depthWrite: false
    }));
  }
  setSize(w, h) { this.rt.setSize(w, h); this.quad.material.uniforms.texel.value.set(1 / w, 1 / h); }
  render(renderer, writeBuffer) {
    const U = this.quad.material.uniforms;
    U.near.value = this.camera.near; U.far.value = this.camera.far;
    renderer.setRenderTarget(this.rt); renderer.clear(); renderer.render(this.scene, this.camera);
    U.tColor.value = this.rt.texture; U.tDepth.value = this.rt.depthTexture;
    renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer);
    this.quad.render(renderer);
  }
  dispose() { this.rt.dispose(); this.quad.dispose(); }
}

export class Gfx {
  constructor(canvas, quality, style) {
    this.quality = quality || 'mid';
    this.style = style === 'anime' ? 'anime' : 'real';
    LOOK.anime = this.style === 'anime';
    if (LOOK.anime) applyAnimeShading();
    this.renderer = new THREE.WebGLRenderer({
      // 縁のギザギザは後段（SMAA／FXAA）で消すので、画面そのものの多重標本は使わない（重さだけ掛かる）
      canvas, antialias: false, powerPreference: 'high-performance', alpha: false, stencil: false
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    // 写実はACES（映画の階調）。アニメ調は色を濁らせないニュートラルで、明るく澄んだ色に
    this.renderer.toneMapping = this.style === 'anime' ? THREE.NeutralToneMapping : THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = this.style === 'anime' ? 0.78 : 0.62;
    this.renderer.shadowMap.enabled = true;
    // 中・高は輪郭のやわらかい影
    this.renderer.shadowMap.type = this.quality === 'low' ? THREE.PCFShadowMap : THREE.PCFSoftShadowMap;
    // 影は毎フレーム焼き直さず、数フレームに一度でよい
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.shadowMap.needsUpdate = true;
    this._shadowTick = 0;
    // 前回この端末で落ち着いた解像度から始める（始めの数秒のつかえを無くす）
    this.scale = 1;
    try { const v = +localStorage.getItem('solgrave_scale_' + this.quality); if (v >= 0.6 && v <= 1) this.scale = Math.min(1, v + 0.05); } catch (e) {}
    // 材質の誤り検査は開発の時だけ。結果待ちで画面が止まるのを防ぐ
    this.renderer.debug.checkShaderErrors = !!window.__shaderCheck;
    this._applyPixelRatio();

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x05070b);
    this.scene.fog = new THREE.FogExp2(0x05070b, 0.028);
    // 映り込み：外部画像を使わず、仮想の部屋から環境光を作る（金属・髪・肌に照り返しが乗る）
    try {
      const pm = new THREE.PMREMGenerator(this.renderer);
      this.scene.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture;
      this.scene.environmentIntensity = 0.45;
      pm.dispose();
    } catch (e) {}

    this.camera = new THREE.PerspectiveCamera(62, 16 / 9, 0.1, 260);
    this.camera.position.set(0, 6, 9);

    this._setupPost();
    this._fpsSamples = [];
    this._lowSince = 0;
  }

  _applyPixelRatio() {
    // 高画質は高精細な画面を活かして2倍まで。重い時は scale が下がり、軽い時は戻る
    const cap = this.quality === 'high' ? 2 : 1.5;
    const pr = Math.min(cap, window.devicePixelRatio || 1) * this.scale;
    this.renderer.setPixelRatio(pr);
    // 仕上げの処理にも同じ解像度を伝える（ここが抜けると、scale を下げても重さが変わらない）
    if (this.composer) this.composer.setPixelRatio(pr);
  }

  _setupPost() {
    const w = window.innerWidth, h = window.innerHeight;
    this.composer = new EffectComposer(this.renderer);
    const first = this.style === 'anime' ? new AnimeScenePass(this.scene, this.camera) : new RenderPass(this.scene, this.camera);
    this.composer.addPass(first);

    // 高画質：物の接地や凹みに落ちる柔らかな陰（環境遮蔽）
    this.gtao = null;
    if (this.quality === 'high') {
      try {
        this.gtao = new GTAOPass(this.scene, this.camera, w, h);
        this.gtao.blendIntensity = 0.85;
        this.gtao.updateGtaoMaterial({ radius: 0.6, distanceExponent: 1.4, thickness: 1.2, scale: 1.0, samples: 12 });
        this.gtao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 4, rings: 2, samples: 12 });
        // アニメ調は輪郭線用の奥行きが手元にある。それを使い、陰のために場面をもう一度描くのをやめる
        if (first.rt) this.gtao.setGBuffer(first.rt.depthTexture);
        // 環境遮蔽はもともと柔らかくぼかす陰なので、半分の解像度で求めても見た目はほぼ同じ（重さは約1/4）
        const gs = this.gtao.setSize.bind(this.gtao);
        this.gtao.setSize = (w2, h2) => gs(Math.max(1, Math.ceil(w2 / 2)), Math.max(1, Math.ceil(h2 / 2)));
        this.composer.addPass(this.gtao);
      } catch (e) { this.gtao = null; }
    }
    const strength = this.quality === 'low' ? 0.45 : this.quality === 'high' ? 0.7 : 0.58;
    // ブルームは半分の解像度で十分。滲みの見た目は変わらず負荷が大きく下がる
    // アニメ調は白い雲や衣まで滲ませず、本当に光る物だけを滲ませる
    this.bloom = new UnrealBloomPass(new THREE.Vector2(w * 0.5, h * 0.5), this.style === 'anime' ? strength * 0.6 : strength, 0.6, this.style === 'anime' ? 1.05 : 0.85);
    const bs = this.bloom.setSize.bind(this.bloom);
    this.bloom.setSize = (w2, h2) => bs(Math.max(8, w2 / 2), Math.max(8, h2 / 2));
    this.composer.addPass(this.bloom);
    // 色の正しい変換（ACESの階調とsRGB）。これが無いと全体が眠い画になる
    this.composer.addPass(new OutputPass());

    if (this.quality !== 'low') {
      this.grade = new ShaderPass(GradeShader);
      if (this.style === 'anime') { const u = this.grade.material.uniforms; u.anime.value = 1; u.grain.value = 0.012; u.aberr.value = 0; u.vignette.value = 0.7; }
      this.composer.addPass(this.grade);
      if (this.quality === 'high') {
        try { this.smaa = new SMAAPass(w * this.renderer.getPixelRatio(), h * this.renderer.getPixelRatio()); this.composer.addPass(this.smaa); }
        catch (e) { this.fxaa = new ShaderPass(FXAAShader); this.composer.addPass(this.fxaa); }
      } else {
        this.fxaa = new ShaderPass(FXAAShader);
        this.composer.addPass(this.fxaa);
      }
    }
    this.resize();
  }

  setQuality(q) {
    this.quality = q;
    this.renderer.shadowMap.type = q === 'low' ? THREE.PCFShadowMap : THREE.PCFSoftShadowMap;
    this.renderer.shadowMap.needsUpdate = true;
    this.fxaa = null; this.smaa = null;
    // パスを組み直す
    this.composer.passes.length = 0;
    this._setupPost();
  }

  resize() {
    const w = window.innerWidth, h = window.innerHeight;
    this.camera.aspect = w / Math.max(1, h);
    this.camera.updateProjectionMatrix();
    this._applyPixelRatio();
    this.renderer.setSize(w, h, false);
    this.composer.setSize(w, h);
    if (this.grade) { const p2 = this.renderer.getPixelRatio(); this.grade.material.uniforms.texel.value.set(1 / (w * p2), 1 / (h * p2)); }
    if (this.fxaa) {
      const pr = this.renderer.getPixelRatio();
      this.fxaa.material.uniforms.resolution.value.set(1 / (w * pr), 1 / (h * pr));
    }
  }

  /**
   * 場面じゅうの点光源から、近いものだけを点ける。
   * 点光源は数が増えるほど全ての物体の計算量が増えるため、
   * 見た目を変えずに負荷を下げる最も効く手立て。
   */
  /** 場面を作り替えたら光源を集め直す */
  rescanLights() { this._lightScan = 0; this._warm = 2; }

  /**
   * 近い点光源だけを「代役」の固定数の灯りに写す。
   * three.js は描画に効く点光源の数が変わるたびに全材質のシェーダーを作り直す（数十〜数百ms固まる）。
   * 以前は個々の灯りの visible を切り替えていたため、歩くたびに数が変わって引っかかっていた。
   * 今は本物の灯りをカメラに映らない層へ移し、決まった数の代役だけが常に描画に効く。
   */
  cullPointLights(px, pz, budget) {
    budget = budget || 6;
    const S = this.scene;
    if (!this._proxies || this._proxies.length !== budget) {
      if (this._proxies) this._proxies.forEach(l => S.remove(l));
      this._proxies = [];
      for (let i = 0; i < budget; i++) {
        const l = new THREE.PointLight(0xffffff, 0, 10, 2);
        l.userData.proxy = true;
        S.add(l);
        this._proxies.push(l);
      }
    }
    // 新しい灯りは毎フレーム拾う（描画に一度でも混ざると作り直しが走るため）
    if (true) {
      const arr = this._lights || (this._lights = []);
      arr.length = 0;
      S.traverse(o => {
        if (o.isPointLight && !o.userData.proxy) {
          if (o.layers.mask !== 0x80000000) o.layers.set(31);
          arr.push(o);
        }
      });
      this._lightScan = 20;
    }
    this._lightScan--;
    const arr = this._lights;
    const wp = this._wp || (this._wp = new THREE.Vector3());
    const cand = this._cand || (this._cand = []);
    cand.length = 0;
    for (const l of arr) {
      if (l.intensity <= 0.01) continue;
      // 親のどこかが隠れていれば灯りも消えている
      let v = true;
      for (let o = l; o; o = o.parent) { if (!o.visible) { v = false; break; } }
      if (!v) continue;
      l.getWorldPosition(wp);
      const dx = wp.x - px, dz = wp.z - pz;
      l._d2 = dx * dx + dz * dz;
      if (l._d2 > 2500) continue;
      l._wx = wp.x; l._wy = wp.y; l._wz = wp.z;
      cand.push(l);
    }
    cand.sort((a, b) => a._d2 - b._d2);
    const P = this._proxies;
    for (let i = 0; i < P.length; i++) {
      const d = P[i], l = cand[i];
      if (!l) { d.intensity = 0; continue; }
      d.position.set(l._wx, l._wy, l._wz);
      d.color.copy(l.color);
      d.intensity = l.intensity;
      d.distance = l.distance;
      d.decay = l.decay;
    }
    return Math.min(P.length, cand.length);
  }

  /** 毎秒60コマを割り続けたら描く解像度を下げ、余裕が続けば戻す（動的解像度） */
  watchPerf(dt) {
    const fps = 1 / Math.max(0.0001, dt), F = this._fpsSamples;
    F.push(fps); if (F.length > 30) F.shift();
    let avg = 0; for (let i = 0; i < F.length; i++) avg += F[i]; avg /= F.length;
    // 場面を作り替えた直後のつかえは、描く重さと関係がないので数えない
    if (this._warm > 0) this._settle = 2.5;
    if (this._settle > 0) { this._settle -= dt; this._lowSince = this._highSince = 0; return Math.round(avg); }
    let to = this.scale;
    if (avg < 50) {
      this._lowSince += dt; this._highSince = 0;
      if (this._lowSince > 0.9) to = Math.max(0.6, this.scale - (avg < 38 ? 0.15 : 0.08));
    } else {
      this._lowSince = 0;
      this._highSince = avg > 57.5 ? (this._highSince || 0) + dt : 0;
      // 上げて重くなり、また下げる往復を避ける：一度つまずいた高さへは、長く待ってから戻す
      if (this._highSince > (this.scale + 0.05 > (this._ceil || 2) ? 25 : 5)) to = Math.min(1, this.scale + 0.05);
    }
    if (to !== this.scale) {
      if (to < this.scale) this._ceil = this.scale;
      this.scale = to; this._lowSince = this._highSince = 0; this._settle = 0.4;
      this.resize();
      try { localStorage.setItem('solgrave_scale_' + this.quality, to.toFixed(2)); } catch (e) {}
    }
    return Math.round(avg);
  }

  /** 新しく並んだ物の材質を、先に（止めずに）用意しておく */
  prewarm() {
    // 非同期版は場面を作り替えると解放済みの材質を覗いて例外を出すため、場面の切り替え中に同期で済ませる
    try { this.renderer.compile(this.scene, this.camera); } catch (e) {}
  }

  render(t) {
    // 影の焼き直しは3フレームに一度
    this._shadowTick = (this._shadowTick + 1) % 3;
    this.renderer.shadowMap.needsUpdate = (this._shadowTick === 0);
    if (this.grade) this.grade.material.uniforms.time.value = t;
    // 場面を作り替えた直後：灯りの数が決まってから、見えている物の材質をまとめて用意する
    if (this._warm > 0 && --this._warm === 0) this.prewarm();
    this.composer.render();
  }
}

/* ── よく使う材質 ───────────────────────────── */
/* 同じ見た目の材質は使い回す。毎回作ると描画呼び出しが跳ね上がる */
const _matCache = new Map();
function _cached(key, make) {
  let m = _matCache.get(key);
  if (!m) { m = make(); _matCache.set(key, m); }
  return m;
}
export function clearMatCache() { _matCache.clear(); }

export function stoneMaterial(seed, color) {
  return _cached('stone|' + (color || 0x3a3d45), () => _makeStone(seed, color));
}
function _makeStone(seed, color) {
  const map = noiseTexture(256, 7, seed, [1, 0.98, 0.94]);
  map.repeat.set(4, 4);
  const nrm = normalTexture(256, 7, seed, 2.6); nrm.repeat.set(4, 4);
  const rgh = roughTexture(256, 5, seed + 3, 0.6, 0.98); rgh.repeat.set(4, 4);
  return new THREE.MeshStandardMaterial({
    color: color || 0x7b8291, map, normalMap: nrm, roughnessMap: rgh,
    roughness: 0.86, metalness: 0.06
  });
}
export function metalMaterial(seed, color) {
  return _cached('metal|' + (color || 0x6d727d), () => _makeMetal(seed, color));
}
function _makeMetal(seed, color) {
  const nrm = normalTexture(256, 12, seed, LOOK.anime ? 0.35 : 1.4); nrm.repeat.set(2, 2);
  const rgh = roughTexture(256, 9, seed + 5, 0.18, 0.55); rgh.repeat.set(2, 2);
  return new THREE.MeshStandardMaterial({
    color: color || 0x6d727d, normalMap: nrm, roughnessMap: rgh,
    // アニメ調の金物は、映り込みに頼らず地の色と縁の光で見せる
    roughness: LOOK.anime ? 0.42 : 0.35, metalness: LOOK.anime ? 0.3 : 0.85
  });
}
export function fleshMaterial(color) {
  return _cached('flesh|' + (color || 0x6e7355), () =>
    new THREE.MeshStandardMaterial({ color: LOOK.anime ? toneColor(color || 0x6e7355, 0.035, 0.74) : color || 0x6e7355, roughness: 0.85, metalness: 0.02 }));
}
/* 光る材質：強さを後から変えるものだけ個別に作る */
export function glowMaterial(color, intensity, unique) {
  if (!unique) {
    const k = 'glow|' + (color || 0xffe9a8) + '|' + (intensity == null ? 2.2 : intensity);
    return _cached(k, () => _makeGlow(color, intensity));
  }
  return _makeGlow(color, intensity);
}
function _makeGlow(color, intensity) {
  return new THREE.MeshStandardMaterial({
    color: color || 0xffe9a8, emissive: new THREE.Color(color || 0xffe9a8),
    emissiveIntensity: intensity == null ? 2.2 : intensity,
    roughness: 0.4, metalness: 0
  });
}
export { THREE };

/* ══ 模様のある質感（煉瓦・敷石・丸石・板・タイル・土・漆喰・切石） ══
   キャンバスに高さと色を描き、そこから法線・粗さを作る。外部の画像は使わない。
   継ぎ目なく並ぶよう、すべて端で巡回させて描く。 */
const _patCache = new Map();
function _rng(seed) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }

function _pattern(kind, color, seed) {
  const N = 512;
  const H = new Float32Array(N * N);     // 高さ 0..1
  const A = new Float32Array(N * N * 3); // 色
  const R = new Float32Array(N * N);     // 粗さ
  const base = new THREE.Color(color);
  const rnd = _rng(seed || 7);
  const put = (i, h, k, rough, tint) => {
    H[i] = h; R[i] = rough;
    const t = tint || base;
    A[i * 3] = t.r * k; A[i * 3 + 1] = t.g * k; A[i * 3 + 2] = t.b * k;
  };
  const nz = (x, y, sc, sd) => fbm(x / N * sc, y / N * sc, 4, sd);
  // 巡回するボロノイ（敷石・丸石）
  const voronoi = (count, jit) => {
    const pts = [];
    const g = Math.round(Math.sqrt(count));
    for (let j = 0; j < g; j++) for (let i = 0; i < g; i++) pts.push([(i + 0.5 + (rnd() - 0.5) * jit) / g * N, (j + 0.5 + (rnd() - 0.5) * jit) / g * N, rnd()]);
    return (x, y) => {
      let d1 = 1e9, d2 = 1e9, id = 0;
      for (const p of pts) {
        let dx = Math.abs(x - p[0]), dy = Math.abs(y - p[1]);
        if (dx > N / 2) dx = N - dx; if (dy > N / 2) dy = N - dy;
        const d = dx * dx + dy * dy;
        if (d < d1) { d2 = d1; d1 = d; id = p[2]; } else if (d < d2) d2 = d;
      }
      return { edge: Math.sqrt(d2) - Math.sqrt(d1), d: Math.sqrt(d1), id };
    };
  };
  const mortar = new THREE.Color(color).multiplyScalar(0.55).lerp(new THREE.Color(0x6a6660), 0.5);
  if (kind === 'brick' || kind === 'block') {
    const bh = kind === 'block' ? 128 : 64, bw = kind === 'block' ? 256 : 128, mw = kind === 'block' ? 5 : 6;
    const vary = []; for (let i = 0; i < 64; i++) vary.push(0.82 + rnd() * 0.3);
    for (let y = 0; y < N; y++) {
      const row = Math.floor(y / bh), off = (row % 2) * bw / 2;
      for (let x = 0; x < N; x++) {
        const xx = (x + off) % N, col = Math.floor(xx / bw);
        const ex = Math.min(xx % bw, bw - xx % bw), ey = Math.min(y % bh, bh - y % bh);
        const e = Math.min(ex, ey);
        const i = y * N + x, n = nz(x, y, 16, 3);
        if (e < mw) put(i, 0.05 + n * 0.1, 0.8 + n * 0.3, 0.95, mortar);
        else {
          const bev = Math.min(1, (e - mw) / 6);
          const v = vary[(row * 7 + col * 13) % 64];
          const chip = nz(x, y, 40, 9) > 0.72 ? 0.25 : 0;
          put(i, 0.55 + bev * 0.35 + n * 0.15 - chip, v * (0.85 + n * 0.3) * (1 - chip * 0.6), 0.75 + n * 0.2);
        }
      }
    }
  } else if (kind === 'flag' || kind === 'cobble') {
    const vo = voronoi(kind === 'flag' ? 16 : 64, kind === 'flag' ? 0.7 : 0.9);
    const gw = kind === 'flag' ? 4 : 5;
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const v = vo(x, y), i = y * N + x, n = nz(x, y, 20, 5);
      if (v.edge < gw) put(i, 0.05 + n * 0.1, 0.55 + n * 0.3, 0.95, mortar);
      else {
        const dome = kind === 'cobble' ? Math.max(0, 1 - v.d / 40) : Math.min(1, (v.edge - gw) / 10);
        put(i, 0.45 + dome * 0.45 + n * 0.15, (0.62 + v.id * 0.3) * (0.8 + n * 0.3) * (0.8 + dome * 0.25), 0.7 + n * 0.25);
      }
    }
  } else if (kind === 'plank') {
    const ph = 64;
    for (let y = 0; y < N; y++) {
      const b = Math.floor(y / ph), off = (b * 173) % N;
      for (let x = 0; x < N; x++) {
        const i = y * N + x, ey = Math.min(y % ph, ph - y % ph);
        const grain = Math.sin((x + off) * 0.05 + nz(x + off, y, 8, 11) * 12) * 0.5 + 0.5;
        const seam = ((x + off) % 256) < 3;
        if (ey < 2 || seam) put(i, 0.05, 0.45, 0.9);
        else put(i, 0.6 + grain * 0.15, (0.8 + (b % 3) * 0.08) * (0.8 + grain * 0.35), 0.55 + grain * 0.25);
      }
    }
  } else if (kind === 'tile') {
    const tw = 128, gw = 3;
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const i = y * N + x, e = Math.min(x % tw, tw - x % tw, y % tw, tw - y % tw);
      const vein = Math.abs(Math.sin(x * 0.02 + nz(x, y, 6, 21) * 9));
      if (e < gw) put(i, 0.1, 0.55, 0.8, mortar);
      else put(i, 0.8, 0.9 + (1 - vein) * 0.15 - (vein < 0.08 ? 0.25 : 0), 0.18 + (vein < 0.08 ? 0.3 : 0));
    }
  } else if (kind === 'dirt') {
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const i = y * N + x, n = nz(x, y, 10, 31), m = nz(x, y, 50, 37);
      const peb = m > 0.7 ? (m - 0.7) * 3 : 0;
      put(i, 0.4 + n * 0.3 + peb * 0.4, 0.7 + n * 0.4 + peb * 0.3, 0.9 - peb * 0.2);
    }
  } else if (kind === 'roof') {   // 瓦
    const rh = 48, rw = 64;
    for (let y = 0; y < N; y++) {
      const row = Math.floor(y / rh), off = (row % 2) * rw / 2;
      for (let x = 0; x < N; x++) {
        const xx = (x + off) % N, u = (xx % rw) / rw, v = (y % rh) / rh;
        const arch = Math.sin(u * Math.PI);
        const i = y * N + x, n = nz(x, y, 16, 41);
        put(i, arch * (0.4 + v * 0.6), (0.6 + arch * 0.5) * (0.85 + n * 0.25), 0.45 + (1 - arch) * 0.4);
      }
    }
  } else if (kind === 'tatami') { // 畳：細かく打ち込んだ藺草の目
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const i = y * N + x, n = nz(x, y, 30, 91);
      const rush = 0.5 + 0.5 * Math.sin(y * 0.9 + n * 2.0);
      const warp = (x % 64) < 2 ? 0.25 : 0;
      put(i, 0.4 + rush * 0.35 - warp, (0.82 + rush * 0.22 + (n - 0.5) * 0.12) * (1 - warp * 0.8), 0.75 + rush * 0.1);
    }
  } else if (kind === 'bark') {   // 樹皮：縦に走る深い溝
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const i = y * N + x, w = nz(x, y * 0.15, 14, 61), n = nz(x, y, 30, 63);
      const ridge = Math.pow(Math.abs(Math.sin((x / N) * Math.PI * 18 + w * 7)), 0.6);
      put(i, ridge * 0.8 + n * 0.2, (0.55 + ridge * 0.55) * (0.85 + n * 0.3), 0.85 + (1 - ridge) * 0.1);
    }
  } else if (kind === 'rock') {   // 岩：大小の凹凸と割れ目
    const vo = voronoi(24, 0.9);
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const v = vo(x, y), i = y * N + x, n = nz(x, y, 12, 71), m = nz(x, y, 48, 73);
      const crack = v.edge < 3 ? 0.4 : 0;
      put(i, 0.35 + n * 0.45 + m * 0.2 - crack, (0.65 + v.id * 0.25 + n * 0.3) * (1 - crack * 0.6), 0.8 + m * 0.2);
    }
  } else if (kind === 'marble') { // 大理石：流れる筋と艶
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const i = y * N + x, w = nz(x, y, 5, 81), n = nz(x, y, 40, 83);
      const vein = Math.abs(Math.sin((x + y) * 0.012 + w * 11));
      const dark = vein < 0.035 ? 0.16 : vein < 0.1 ? 0.05 : 0;
      put(i, 0.7 - dark * 0.3 + n * 0.05, 0.95 - dark + n * 0.06, 0.16 + dark * 0.4);
    }
  } else {                        // plaster 漆喰
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const i = y * N + x, n = nz(x, y, 8, 51), c = nz(x, y, 60, 57);
      const crack = Math.abs(nz(x, y, 5, 59) - 0.5) < 0.008 ? 0.35 : 0;
      put(i, 0.5 + n * 0.2 - crack, 0.88 + n * 0.18 - crack + (c - 0.5) * 0.08, 0.85);
    }
  }
  // 色・法線・粗さのテクスチャ
  const mk = (fill) => {
    const c = document.createElement('canvas'); c.width = c.height = N;
    const ctx = c.getContext('2d'); const img = ctx.createImageData(N, N);
    for (let i = 0; i < N * N; i++) { const o = fill(i); img.data[i * 4] = o[0]; img.data[i * 4 + 1] = o[1]; img.data[i * 4 + 2] = o[2]; img.data[i * 4 + 3] = 255; }
    ctx.putImageData(img, 0, 0);
    const t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8;
    return t;
  };
  const map = mk(i => [Math.min(255, A[i * 3] * 255), Math.min(255, A[i * 3 + 1] * 255), Math.min(255, A[i * 3 + 2] * 255)]);
  map.colorSpace = THREE.SRGBColorSpace;
  const h = (x, y) => H[((y + N) % N) * N + ((x + N) % N)];
  const str = 6.0;
  const nor = mk(i => {
    const x = i % N, y = (i / N) | 0;
    let nx = -(h(x + 1, y) - h(x - 1, y)) * str, ny = (h(x, y + 1) - h(x, y - 1)) * str, nzv = 1;
    const l = Math.hypot(nx, ny, nzv); nx /= l; ny /= l; nzv /= l;
    return [(nx * 0.5 + 0.5) * 255, (ny * 0.5 + 0.5) * 255, (nzv * 0.5 + 0.5) * 255];
  });
  const rough = mk(i => { const v = R[i] * 255; return [v, v, v]; });
  return { map, nor, rough };
}

/**
 * 模様の材質。meters は模様1枚が覆う長さ（世界の単位）。
 * 形の UV を世界の位置から作り直して使う（worldUV を参照）。
 */
const PAT_GREY = 0xb4b4b4;
const _patTex = new Map();
export function patternMaterial(kind, color, meters, opts) {
  opts = opts || {};
  const key = kind + '|' + color + '|' + (opts.rough || '') + '|' + (opts.metal || '');
  let m = _patCache.get(key);
  if (m) return m;
  // 模様の絵は種類ごとに一組だけ作り、色は材質の色で染める（色ごとに絵を作ると記憶を食い潰す）
  let T = _patTex.get(kind);
  if (!T) { T = _pattern(kind, PAT_GREY, 1234 + kind.length * 97); _patTex.set(kind, T); }
  // 灰色で作った絵に掛けて、元の色で作った時と同じ明るさになるよう色を補う
  const want = new THREE.Color(color), grey = new THREE.Color(PAT_GREY);
  const lin = v => v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  const tint = new THREE.Color(lin(want.r) / Math.max(1e-4, lin(grey.r)), lin(want.g) / Math.max(1e-4, lin(grey.g)), lin(want.b) / Math.max(1e-4, lin(grey.b)));
  m = new THREE.MeshStandardMaterial({
    color: tint,
    map: T.map, normalMap: T.nor, roughnessMap: T.rough,
    roughness: opts.rough == null ? 1 : opts.rough, metalness: opts.metal || 0,
    normalScale: new THREE.Vector2(opts.bump || 1.2, opts.bump || 1.2)
  });
  if (LOOK.anime) {
    // アニメ調：模様の明暗を平均へ寄せ、凹凸を弱めて、手塗りのような広い面にする
    m.normalScale.multiplyScalar(0.4);
    const avg = lin(((PAT_GREY >> 16) & 255) / 255);
    const c = m.color, g = (c.r + c.g + c.b) / 3;      // 明るさを保ったまま彩度だけ少し上げる（1を超える補正色も壊さない）
    c.setRGB(Math.max(0, g + (c.r - g) * 1.12), Math.max(0, g + (c.g - g) * 1.12), Math.max(0, g + (c.b - g) * 1.12));
    m.onBeforeCompile = sh => {
      sh.fragmentShader = sh.fragmentShader.replace('#include <map_fragment>', `
        #ifdef USE_MAP
          vec3 tx = texture2D( map, vMapUv ).rgb;
          float tl = dot( tx, vec3( 0.333 ) );
          diffuseColor.rgb *= mix( vec3( ${avg.toFixed(4)} ), tx, 0.5 ) * mix( 0.62, 1.0, smoothstep( ${(avg * 0.22).toFixed(4)}, ${(avg * 0.5).toFixed(4)}, tl ) ) * 1.12;
        #endif`);
    };
    m.customProgramCacheKey = () => 'anime-pattern';
  }
  m.userData.worldUV = meters || 2;
  _patCache.set(key, m);
  return m;
}

/** 形の UV を、面の向きに応じて世界の位置から作り直す（模様が伸びない） */
export function worldUV(geo, meters, matrix) {
  const p = geo.attributes.position, n = geo.attributes.normal;
  if (!p || !n) return geo;
  let uv = geo.attributes.uv;
  if (!uv) { uv = new THREE.BufferAttribute(new Float32Array(p.count * 2), 2); geo.setAttribute('uv', uv); }
  const v = new THREE.Vector3(), nn = new THREE.Vector3();
  const nm = matrix ? new THREE.Matrix3().getNormalMatrix(matrix) : null;
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i); nn.fromBufferAttribute(n, i);
    if (matrix) { v.applyMatrix4(matrix); nn.applyMatrix3(nm).normalize(); }
    const ax = Math.abs(nn.x), ay = Math.abs(nn.y), az = Math.abs(nn.z);
    let u, w;
    if (ay >= ax && ay >= az) { u = v.x; w = v.z; }
    else if (ax >= az) { u = v.z * Math.sign(nn.x || 1); w = v.y; }
    else { u = -v.x * Math.sign(nn.z || 1); w = v.y; }
    uv.setXY(i, u / meters, w / meters);
  }
  uv.needsUpdate = true;
  return geo;
}

/**
 * 動かない物を、同じ材質ごとに一つの形へまとめる（描画の呼び出しを大きく減らす。見た目は同じ）。
 * root の直下にある、子を持たない普通の Mesh だけが対象。userData.keep を付けた物、
 * 骨入り・複数材質・群れ（Instanced）は触らない。まとめた元の形は捨てる。
 * 戻り値：{ before, after }（まとめる前と後の Mesh の数）
 */
export function mergeStatic(root) {
  root.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(root.matrixWorld).invert();
  const buckets = new Map();
  let before = 0;
  root.children.forEach(o => {
    if (!o.isMesh) return;
    before++;
    if (o.isSkinnedMesh || o.isInstancedMesh || o.userData.keep || Array.isArray(o.material) || o.children.length || !o.visible) return;
    const g = o.geometry;
    if (!g || g.morphAttributes && Object.keys(g.morphAttributes).length) return;
    const key = o.material.uuid + '|' + Object.keys(g.attributes).sort().join(',') + '|' + (g.index ? 1 : 0) + '|' + o.castShadow + '|' + o.receiveShadow + '|' + o.renderOrder;
    let b = buckets.get(key); if (!b) buckets.set(key, b = []);
    b.push(o);
  });
  const m = new THREE.Matrix4();
  const drop = [];
  buckets.forEach(list => {
    if (list.length < 2) return;
    const geos = list.map(o => { m.multiplyMatrices(inv, o.matrixWorld); const c = o.geometry.clone(); c.clearGroups(); c.applyMatrix4(m); return c; });
    let merged = null;
    try { merged = mergeGeometries(geos, false); } catch (e) { merged = null; }
    geos.forEach(c => c.dispose());
    if (!merged) return;
    merged.computeBoundingSphere(); merged.computeBoundingBox();
    const first = list[0];
    const mesh = new THREE.Mesh(merged, first.material);
    mesh.castShadow = first.castShadow; mesh.receiveShadow = first.receiveShadow; mesh.renderOrder = first.renderOrder;
    mesh.matrixAutoUpdate = false;
    root.add(mesh);
    list.forEach(o => { root.remove(o); drop.push(o.geometry); });
  });
  // 残った物が使っていない元の形だけを捨てる
  const still = new Set(); root.traverse(o => { if (o.geometry) still.add(o.geometry); });
  new Set(drop).forEach(g => { if (!still.has(g)) g.dispose(); });
  let after = 0; root.children.forEach(o => { if (o.isMesh) after++; });
  return { before, after };
}
