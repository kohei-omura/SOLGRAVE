/* ══════════════════════════════════════════════════════════════
   avatar.js ── 外部の人物モデル（VRM／glTF）を取り込む
     ・設定画面で選んだファイルは、この端末の中（IndexedDB）にだけ保存する
       （公開サイトに置かないので、配布が禁じられたモデルでも自分の端末で使える）
     ・VRM は人型の骨を使い、歩き・腕の逆運動学・瞬き・揺れ物（髪や裾）を動かす
     ・無ければ、これまで通りコードで組んだ姿を使う
   ══════════════════════════════════════════════════════════════ */
import * as THREE from 'three';
import { solveElbow } from './figure.js';

const DB = 'solgrave_models', STORE = 'models';
function db() {
  return new Promise((res, rej) => {
    const rq = indexedDB.open(DB, 1);
    rq.onupgradeneeded = () => { rq.result.createObjectStore(STORE); };
    rq.onsuccess = () => res(rq.result);
    rq.onerror = () => rej(rq.error);
  });
}
function tx(mode, fn) {
  return db().then(d => new Promise((res, rej) => {
    const t = d.transaction(STORE, mode), st = t.objectStore(STORE);
    const rq = fn(st);
    t.oncomplete = () => res(rq && rq.result);
    t.onerror = () => rej(t.error);
  }));
}

/**
 * 2048 四方の絵を 1024 四方に縮める。
 * 二人の模型には 2048 四方の絵が合わせて14枚あり、それだけで描画用の記憶が 300MB を超える。
 * iPhone の Safari は記憶が足りなくなると画面ごと落とすため、見た目の差がほとんど無い大きさへ詰める。
 */
const _shrunk = new WeakSet();
const _TEX = new Map();      // 模型の絵の使い回し（模型の鍵｜材質名｜差し込み口）
const _BUF = new Map();      // 読み込んだ模型の中身（同じ物を何度も取りに行かない）
/* 描き方：'real'＝場面の光になじむ質感の材質へ置き換える　'anime'＝VRoid本来のトゥーン（MToon・輪郭線）のまま描く */
let _style = 'real';
export function setAvatarStyle(s) { _style = s === 'anime' ? 'anime' : 'real'; }
const MTOON_SLOTS = ['map', 'shadeMultiplyTexture', 'normalMap', 'emissiveMap', 'rimMultiplyTexture', 'matcapTexture', 'shadingShiftTexture', 'outlineWidthMultiplyTexture'];
function shrinkTexture(tex, max) {
  max = max || 1024;
  const img = tex && tex.image;
  if (!img || _shrunk.has(tex)) return;
  const w = img.width || 0, h = img.height || 0;
  if (w <= max && h <= max) return;
  try {
    const k = max / Math.max(w, h);
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w * k)); c.height = Math.max(1, Math.round(h * k));
    const ctx = c.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, c.width, c.height);
    if (img.close) img.close();
    tex.image = c;
    tex.needsUpdate = true;
    _shrunk.add(tex);
  } catch (e) {}
}

export const ModelStore = {
  /** 端末に保存する { buf, name, flip } */
  save(who, buf, name) { return tx('readwrite', st => st.put({ buf, name, flip: false, at: Date.now() }, who)); },
  load(who) { return tx('readonly', st => st.get(who)).catch(() => null); },
  remove(who) { return tx('readwrite', st => st.delete(who)); },
  async setFlip(who, flip) {
    const r = await this.load(who);
    if (!r) return;
    r.flip = !!flip;
    return tx('readwrite', st => st.put(r, who));
  }
};

let _libs = null;
function libs() {
  // 二体を同時に読むので、読み込みは一度だけにまとめる
  if (!_libs) _libs = Promise.all([
    import('three/addons/loaders/GLTFLoader.js'),
    import('three/addons/utils/SkeletonUtils.js'),
    import('@pixiv/three-vrm').catch(() => null)
  ]).then(([{ GLTFLoader }, SK, VRM]) => ({ GLTFLoader, SK, VRM }))
    .catch(e => { _libs = null; throw e; });
  return _libs;
}

/** 読み込んで人形を作る。height は背丈（m） */
/* 同梱の人物（作者：大村晃平。VRoid Studio で作成） */
export const BUNDLED = { hero: 'models/hero.vrm', heroine: 'models/heroine.vrm' };

export async function loadAvatar(who, height) {
  // 設定で選んだ物があればそれを、無ければ同梱のモデルを使う
  const rec = await ModelStore.load(who);
  if (rec && rec.buf) return buildRig(rec.buf, height, rec.flip, rec.name);
  if (localStorage.getItem('solgrave_nomodel_' + who) === '1') return null;   // 標準の姿を選んだ
  const url = BUNDLED[who];
  if (!url) return null;
  const r = await fetch(url);
  if (!r.ok) return null;
  return buildRig(await r.arrayBuffer(), height, false, who === 'hero' ? '陽光狩人（同梱）' : '日和（同梱）');
}

/**
 * 仲間ひとりぶんの模型を読む。その人専用の模型（設定で入れた物）があればそれを、
 * 無ければ土台の体（男：hero／女：heroine）を読み、人ごとの色に染める。
 */
const _NOFILE = [];   // 同梱模型が無いと分かった人（何度も取りに行かない）
export async function loadCharacterRig(def, height) {
  const own = await ModelStore.load('c_' + def.id);
  if (own && own.buf) return buildRig(own.buf, height, own.flip, own.name, 'c_' + def.id);
  // 同梱の専用模型（models/c_<id>.vrm）があれば、それを使う（無ければ下の色替えへ）
  if (def.id !== 'sun' && def.id !== 'hiyori' && _NOFILE.indexOf(def.id) < 0) {
    try {
      const r = await fetch('models/c_' + def.id + '.vrm');
      if (r.ok && !/text\/html/.test(r.headers.get('content-type') || '')) return await buildRig(await r.arrayBuffer(), height, false, def.name, 'f_' + def.id);
    } catch (e) {}
    _NOFILE.push(def.id);
  }
  const key = def.base === 'hero' ? 'hero' : 'heroine';
  // 主人公・日和は、これまで通り設定で差し替えた模型も使える
  if (def.id === 'sun' || def.id === 'hiyori') {
    const rec = await ModelStore.load(key);
    if (rec && rec.buf) return buildRig(rec.buf, height, rec.flip, rec.name, 'u_' + key);
    if (localStorage.getItem('solgrave_nomodel_' + key) === '1') return null;
  }
  let buf = _BUF.get(key);
  if (!buf) {
    const r = await fetch(BUNDLED[key]);
    if (!r.ok) return null;
    buf = await r.arrayBuffer();
    _BUF.set(key, buf);
  }
  const rig = await buildRig(buf.slice(0), height, false, def.name, 'b_' + key);
  if (rig && def.tint) rig.applyTint(def.tint);
  return rig;
}

/**
 * 使わなくなった模型を、形・材質・衣装の絵まで残らず手放す。
 * 絵は一人あたり数十枚あり、残すと仲間を入れ替えるたびに記憶が膨らんで、端末が画面ごと落ちる。
 * @param live いま使っている模型の一覧（同じ絵を分け合っている間は捨てない）
 */
export function releaseRig(rig, live) {
  if (!rig || rig._gone) return;
  rig._gone = true;
  const shared = rig.texKey && (live || []).some(r => r && r !== rig && r.texKey === rig.texKey), tex = new Set();
  rig.root.traverse(o => {
    if (!o.isMesh) return;
    if (o.geometry) o.geometry.dispose();
    [].concat(o.material).forEach(m => { if (!m) return; Object.keys(m).concat(MTOON_SLOTS).forEach(k => { if (m[k] && m[k].isTexture) tex.add(m[k]); }); m.dispose(); });
  });
  if (shared) return;
  if (rig.texKey) [..._TEX.keys()].forEach(k => { if (k.indexOf(rig.texKey + '|') === 0) { tex.add(_TEX.get(k)); _TEX.delete(k); } });
  tex.forEach(t => { t.dispose(); const img = t.image; if (img && img.close) img.close(); });
}

export async function buildRig(buf, height, flip, name, texKey) {
  const { GLTFLoader, SK, VRM } = await libs();
  const loader = new GLTFLoader();
  if (VRM) loader.register(p => new VRM.VRMLoaderPlugin(p));
  const gltf = await new Promise((res, rej) => loader.parse(buf, '', res, rej));
  const vrm = gltf.userData && gltf.userData.vrm;
  let root;
  if (vrm) {
    try { VRM.VRMUtils.removeUnnecessaryVertices(gltf.scene); } catch (e) {}
    try { (VRM.VRMUtils.combineSkeletons || VRM.VRMUtils.removeUnnecessaryJoints)(gltf.scene); } catch (e) {}
    VRM.VRMUtils.rotateVRM0(vrm);            // 旧形式は向きを揃える
    root = vrm.scene;
  } else {
    root = gltf.scene;
  }
  return new AvatarRig(root, vrm, gltf.animations, height, flip, SK, name, texKey);
}


/**
 * MToon（トゥーン材質）は光を向きで弱めずに受けるため、写実の材質と並ぶと明るく飛びやすい。
 * 点光源は向きに応じて和らげ、平行光（日差し・照明）は dirK 倍に抑える。MToon自身の下ごしらえは先に走らせる。
 */
function softenMToon(m, dirK) {
  // 透明を抜く値は本来、毎フレームの更新で渡される。更新しない陣中帳でも黒く残らないよう、ここで渡す
  if (m.uniforms && m.uniforms.alphaTest) { m.uniforms.alphaTest.value = m.alphaTest; m.uniformsNeedUpdate = true; }
  if (m.userData.__soft === dirK) return;
  m.userData.__soft = dirK;
  // MToon は下ごしらえ（版の印など）を材質そのものに持つ。最初の一度だけ控えておき、上に重ねる
  if (!m.userData.__base) m.userData.__base = { compile: m.onBeforeCompile, key: m.customProgramCacheKey };
  const base = m.userData.__base.compile, baseKey = m.userData.__base.key;
  m.onBeforeCompile = (sh, renderer) => {
    if (base) base.call(m, sh, renderer);
    sh.fragmentShader = sh.fragmentShader
      .replace(/getPointLightInfo\( pointLight, geometryPosition, directLight \);/g,
        'getPointLightInfo( pointLight, geometryPosition, directLight ); directLight.color *= 0.3 * saturate( dot( geometryNormal, directLight.direction ) * 0.8 + 0.2 );')
      .replace(/getDirectionalLightInfo\( directionalLight, directLight \);/g, 'getDirectionalLightInfo( directionalLight, directLight ); directLight.color *= ' + dirK.toFixed(3) + ';')
      // 縁の光：輪郭の内側に、上から射す細い光の帯を入れて背景から浮き立たせる
      .replace('col += rimMix * rim;', `col += rimMix * rim;
        #ifndef OUTLINE
          float edgeK = 1.0 - saturate( dot( viewDir, normal ) );
          float band = smoothstep( 0.62, 0.74, edgeK ) * smoothstep( -0.35, 0.45, ( vec4( normal, 0.0 ) * viewMatrix ).y );
          col += ( material.diffuseColor * 0.75 + 0.16 ) * min( reflectedLight.directSpecular * 0.42 + 0.06, vec3( 0.8 ) ) * band;
        #endif`);
  };
  m.customProgramCacheKey = () => (baseKey ? baseKey.call(m) : '') + '|soft' + dirK;
  m.needsUpdate = true;
}

/* ── 動かす仕組み ── */
export class AvatarRig {
  constructor(model, vrm, clips, height, flip, SK, name, texKey) {
    this.vrm = vrm; this.SK = SK; this.name = name || ''; this.texKey = texKey || null;
    this.root = new THREE.Group();          // 足元が原点、正面 +Z
    this.holder = new THREE.Group();
    this.root.add(this.holder);
    this.holder.add(model);
    this.model = model;
    // VRM のトゥーン材質（MToon）は、場面の光に合わせて質感のある材質へ置き換える。
    // 光の数が変わっても壊れず、この作品の陰影・照り返しにもなじむ。
    const conv = new Map();
    model.traverse(o => {
      if (!o.isMesh) return;
      o.castShadow = true; o.receiveShadow = true; o.frustumCulled = false;
      const swap = (m) => {
        if (!m || !(m.isMToonMaterial || m.isShaderMaterial)) return m;
        if (conv.has(m)) return conv.get(m);
        if (_style === 'anime' && m.isMToonMaterial) {
          // アニメ調：VRoidで作った陰の色・縁の光・輪郭線をそのまま活かす。絵だけ縮めて使い回す
          MTOON_SLOTS.forEach(slot => {
            const t = m[slot]; if (!t || !t.isTexture) return;
            if (this.texKey) {
              const k = this.texKey + '|' + (m.name || '') + '|' + slot, had = _TEX.get(k);
              if (had) { if (t !== had) { const img = t.image; if (img && img.close) img.close(); t.dispose(); } m[slot] = had; }
              else { shrinkTexture(t); _TEX.set(k, t); }
            } else shrinkTexture(t);
          });
          m.fog = true;
          softenMToon(m, 0.6);
          conv.set(m, m);
          return m;
        }
        const n = new THREE.MeshStandardMaterial({
          map: m.map || null, color: (m.color && m.color.clone()) || new THREE.Color(0xffffff),
          normalMap: m.normalMap || null, emissiveMap: m.emissiveMap || null,
          emissive: (m.emissive && m.emissive.clone()) || new THREE.Color(0x000000),
          transparent: !!m.transparent, opacity: m.opacity == null ? 1 : m.opacity,
          alphaTest: m.alphaTest || 0, side: m.side, depthWrite: m.depthWrite,
          roughness: 0.72, metalness: 0
        });
        n.envMapIntensity = 0.45;
        n.name = m.name || '';
        // 同じ模型をもう一体読んだ時は、先に読んだ絵を使い回す（記憶を二重に使わない）
        if (this.texKey) {
          ['map', 'normalMap', 'emissiveMap'].forEach(slot => {
            if (!n[slot]) return;
            const k = this.texKey + '|' + n.name + '|' + slot;
            const had = _TEX.get(k);
            if (had) { if (n[slot] !== had) { const img = n[slot].image; if (img && img.close) img.close(); n[slot].dispose(); } n[slot] = had; }
            else { shrinkTexture(n[slot]); _TEX.set(k, n[slot]); }
          });
        } else [n.map, n.normalMap, n.emissiveMap].forEach(shrinkTexture);
        if (n.map) n.map.colorSpace = THREE.SRGBColorSpace;
        conv.set(m, n);
        return n;
      };
      o.material = Array.isArray(o.material) ? o.material.map(swap) : swap(o.material);
    });
    // 背丈を合わせ、足を地面に
    model.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(model);
    const h = Math.max(0.01, box.max.y - box.min.y);
    const k = height / h;
    this.holder.scale.setScalar(k);
    this.holder.position.y = -box.min.y * k;
    this.holder.rotation.y = flip ? Math.PI : 0;
    this.height = height;
    // 骨
    this.H = vrm && vrm.humanoid ? vrm.humanoid : null;
    const B = n => (this.H ? this.H.getNormalizedBoneNode(n) : null);
    this.bones = {};
    ['hips', 'spine', 'chest', 'neck', 'head', 'leftUpperArm', 'leftLowerArm', 'leftHand', 'rightUpperArm', 'rightLowerArm', 'rightHand',
      'leftUpperLeg', 'leftLowerLeg', 'rightUpperLeg', 'rightLowerLeg'].forEach(n => { this.bones[n] = B(n); });
    // 骨の休みの向き（子の位置から求める。旧形式・新形式どちらでも効く）
    this.rest = {};
    const pair = [['leftUpperArm', 'leftLowerArm'], ['leftLowerArm', 'leftHand'], ['rightUpperArm', 'rightLowerArm'], ['rightLowerArm', 'rightHand']];
    pair.forEach(([a, b]) => {
      const A = this.bones[a], Bn = this.bones[b];
      if (A && Bn) {
        this.rest[a] = Bn.position.clone().normalize();
        this.len = this.len || {};
        this.len[a] = Bn.position.length();
      }
    });
    this.canIK = !!(this.bones.rightUpperArm && this.bones.rightLowerArm && this.bones.rightHand && this.rest.rightUpperArm);
    // 指の骨（握りの深さを武器ごとに変える）
    this.fingers = { left: [], right: [] };
    const F = ['Index', 'Middle', 'Ring', 'Little'], J = ['Proximal', 'Intermediate', 'Distal'];
    ['left', 'right'].forEach(side => {
      F.forEach((f, fi) => J.forEach((j, ji) => {
        const n = B(side + f + j);
        if (n) this.fingers[side].push({ n, f, ji, fi });
      }));
      ['ThumbMetacarpal', 'ThumbProximal', 'ThumbDistal'].forEach((j, ji) => {
        const n = B(side + j);
        if (n) this.fingers[side].push({ n, f: 'Thumb', ji });
      });
      const mid = B(side + 'MiddleProximal'), hand = B(side + 'Hand');
      this.rest[side + 'Hand'] = mid ? mid.position.clone().normalize() : new THREE.Vector3(side === 'left' ? 1 : -1, 0, 0);
      this.palmLen = this.palmLen || {};
      this.palmLen[side] = mid ? mid.position.length() : 0.08;
    });
    this.grip = { left: 0.2, right: 0.2 };
    this.trigger = 0;
    // 装身具を付ける置き場（骨ごと）
    this.gear = [];
    // 骨の無い glTF は付属の動きを流す
    this.mixer = null;
    if (!vrm && clips && clips.length) {
      this.mixer = new THREE.AnimationMixer(model);
      this.mixer.clipAction(clips[0]).play();
    }
    this._blink = 2; this._blinkT = 0;
    this._q = new THREE.Quaternion(); this._v = new THREE.Vector3();
  }

  /** 骨 name を、ワールドの向き dir へ向ける */
  _aim(name, dirWorld) {
    const n = this.bones[name], rest = this.rest[name];
    if (!n || !rest) return;
    n.parent.getWorldQuaternion(this._q);
    const local = dirWorld.clone().normalize().applyQuaternion(this._q.invert());
    n.quaternion.setFromUnitVectors(rest, local);
    n.updateMatrixWorld(true);
  }

  /** 腕を手先のワールド座標へ伸ばす */
  reach(side, targetWorld, poleWorld) {
    const up = side + 'UpperArm', lo = side + 'LowerArm';
    const U = this.bones[up];
    if (!U || !this.rest[up] || !this.rest[lo]) return;
    U.parent.updateMatrixWorld(true);
    const S = U.getWorldPosition(new THREE.Vector3());
    const ws = this.holder.getWorldScale(new THREE.Vector3()).y;
    const L1 = this.len[up] * ws, L2 = this.len[lo] * ws;
    const { E, T } = solveElbow(S, targetWorld, L1, L2, poleWorld);
    this._aim(up, E.clone().sub(S));
    this._aim(lo, T.clone().sub(E));
  }

  /**
   * 手首の向き：前腕の向きに沿わせたまま、掌を palmWorld の方へ向ける。
   * 無ければ掌を体の内側へ向けて自然に垂らす。
   */
  orientHand(side, palmWorld) {
    const H = this.bones[side + 'Hand'], L = this.bones[side + 'LowerArm'];
    if (!H || !L) return;
    L.updateMatrixWorld(true);
    const hq = this.holder.getWorldQuaternion(new THREE.Quaternion());
    const r = this.rest[side + 'Hand'].clone().applyQuaternion(hq);           // 手の休みの向き（ワールド）
    const n0 = new THREE.Vector3(0, -1, 0).applyQuaternion(hq);                  // 休みの掌（下向き）
    const e = L.getWorldPosition(new THREE.Vector3());
    const h = H.getWorldPosition(new THREE.Vector3());
    const f = h.clone().sub(e).normalize();                                      // 前腕の向き
    let p = palmWorld ? palmWorld.clone() : new THREE.Vector3(side === 'left' ? -1 : 1, 0, 0).applyQuaternion(hq);
    p.sub(f.clone().multiplyScalar(p.dot(f)));
    if (p.lengthSq() < 1e-6) p = n0.clone(); p.normalize();
    const mk = (a, b) => { const c = new THREE.Vector3().crossVectors(a, b); return new THREE.Matrix4().makeBasis(a, b, c); };
    const n0o = n0.clone().sub(r.clone().multiplyScalar(n0.dot(r))).normalize();
    const Rw = mk(f, p).multiply(mk(r, n0o).transpose());                     // 休み→望みの回転
    const qW = new THREE.Quaternion().setFromRotationMatrix(Rw).multiply(hq);
    const pq = L.getWorldQuaternion(new THREE.Quaternion()).invert();
    H.quaternion.copy(pq.multiply(qW));
    H.updateMatrixWorld(true);
  }

  /** 指を曲げる */
  curl(side, amount, trigger) {
    const list = this.fingers[side];
    if (!list || !list.length) return;
    const sg = side === 'left' ? -1 : 1;
    const cur = this.grip[side] += (amount - this.grip[side]) * 0.35;
    list.forEach(({ n, f, ji, fi }) => {
      if (f === 'Thumb') {
        // 親指は掌の前へ回り込む
        n.rotation.set(0, sg * (0.25 + cur * 0.55) * (ji === 0 ? 1 : 0.5), sg * cur * (ji === 0 ? 0.2 : 0.45));
        return;
      }
      let a = cur * [1.0, 1.25, 0.9][ji] * (1 + fi * 0.06);
      if (f === 'Index' && trigger) a *= 0.45;                   // 引き金に掛けた人差し指
      n.rotation.set(0, 0, sg * a);
    });
  }

  /** 掌の中心（ワールド）。武器はここに収める */
  palm(side) {
    const H = this.bones[side + 'Hand'];
    if (!H) return null;
    const ws = this.holder.getWorldScale(new THREE.Vector3()).y;
    const hq = H.getWorldQuaternion(new THREE.Quaternion());
    const r = this.rest[side + 'Hand'].clone().applyQuaternion(hq);
    const down = new THREE.Vector3(0, -1, 0).applyQuaternion(hq);
    return H.getWorldPosition(new THREE.Vector3())
      .addScaledVector(r, this.palmLen[side] * ws * 0.75)
      .addScaledVector(down, 0.025 * ws);
  }

  /** 骨に装身具を付ける。off は骨の原点から、人形の向き（+Z 正面・+Y 上・-X 右）でのずれ */
  attach(bone, obj, off) {
    const n = this.bones[bone] || (this.H && this.H.getNormalizedBoneNode(bone));
    if (!n) return false;
    const k = this.holder.scale.x || 1;
    const flip = Math.abs(this.holder.rotation.y) > 1;
    const g = new THREE.Group();
    g.position.set((off ? off[0] : 0) / k * (flip ? -1 : 1), (off ? off[1] : 0) / k, (off ? off[2] : 0) / k * (flip ? -1 : 1));
    g.scale.setScalar(1 / k);
    if (flip) g.rotation.y = Math.PI;
    g.add(obj);
    n.add(g);
    this.gear.push({ n, g });
    return true;
  }
  clearGear() { this.gear.forEach(({ n, g }) => n.remove(g)); this.gear = []; }
  /** 骨のワールド高さ（装身具の置き場を測る） */
  boneY(name) {
    const n = this.bones[name] || (this.H && this.H.getNormalizedBoneNode(name));
    if (!n) return null;
    this.root.updateMatrixWorld(true);
    const p = n.getWorldPosition(new THREE.Vector3());
    return this.root.worldToLocal(p).y;
  }

  /** 腕を体の脇へ下ろす（ターゲットが無いとき） */
  relax(side, t) {
    const up = this.bones[side + 'UpperArm'], lo = this.bones[side + 'LowerArm'];
    if (!up) return;
    const s = side === 'left' ? 1 : -1;
    const r = this.rest[side + 'UpperArm'];
    // 休みの向きがどちら向きでも、下へ垂らす
    const down = new THREE.Vector3(r ? Math.sign(r.x) * 0.18 : 0, -1, 0.05).normalize();
    up.quaternion.setFromUnitVectors(r || new THREE.Vector3(s, 0, 0), down);
    up.rotateX(Math.sin(t * 1.6 + s) * 0.03);
    if (lo) lo.quaternion.identity();
  }

  update(dt, t, st) {
    st = st || {};
    const b = this.bones;
    if (this.H) {
      // 歩き（腿を振る）
      const w = st.moving ? Math.sin(st.walkT || t * 8) * 0.55 : 0;
      if (b.leftUpperLeg) b.leftUpperLeg.rotation.set(w, 0, 0);
      if (b.rightUpperLeg) b.rightUpperLeg.rotation.set(-w, 0, 0);
      // 膝は後ろにだけ曲がる（脚が後ろへ振れた時に曲げる）
      if (b.leftLowerLeg) b.leftLowerLeg.rotation.set(st.moving ? Math.max(0, w) * 0.9 : 0, 0, 0);
      if (b.rightLowerLeg) b.rightLowerLeg.rotation.set(st.moving ? Math.max(0, -w) * 0.9 : 0, 0, 0);
      // 息づかい
      if (b.chest) b.chest.rotation.set(Math.sin(t * 1.8) * 0.02, 0, 0);
      if (b.spine) b.spine.rotation.set(st.moving ? 0.06 : 0, 0, 0);
      this.root.updateMatrixWorld(true);
      // 腕
      const pole = (s) => new THREE.Vector3(0, -1, -0.6).applyQuaternion(this.root.getWorldQuaternion(new THREE.Quaternion()))
        .add(new THREE.Vector3(s, 0, 0).applyQuaternion(this.root.getWorldQuaternion(new THREE.Quaternion())).multiplyScalar(0.5));
      if (st.right && this.canIK) this.reach('right', st.right, pole(-1)); else this.relax('right', t);
      if (st.left && this.bones.leftUpperArm && this.rest.leftUpperArm) this.reach('left', st.left, pole(1)); else this.relax('left', t);
      // 手首：握る物に合わせて掌を向ける
      this.orientHand('right', st.palmR || null);
      this.orientHand('left', st.palmL || null);
      // 指：握りの深さ（0=開く 1=固く握る）。人差し指は引き金に掛ける
      this.curl('right', st.gripR == null ? 0.25 : st.gripR, st.trigger || 0);
      this.curl('left', st.gripL == null ? 0.25 : st.gripL, 0);
      // 瞬き
      const em = this.vrm.expressionManager;
      if (em) {
        this._blink -= dt;
        if (this._blink <= 0) { this._blinkT = 0.14; this._blink = 2.5 + Math.random() * 3; }
        let v = 0;
        if (this._blinkT > 0) { this._blinkT -= dt; v = Math.sin((1 - this._blinkT / 0.14) * Math.PI); }
        try { em.setValue('blink', v); } catch (e) {}
      }
    }
    if (this.gearAnims) this.gearAnims.forEach(f => f(t, st.moving));
    if (this.vrm) this.vrm.update(dt);        // 揺れ物（髪・裾）と表情の反映
    if (this.mixer) this.mixer.update(dt * (st.moving ? 1.3 : 1));
  }

  /** 陣中帳に映す複製（骨ごと複製する） */
  /**
   * 色替え：髪・瞳・上衣・差し色・下衣・靴を、元の絵の明暗を保ったまま別の色に染める。
   * 同じ体の模型を、人ごとに違う姿に見せるための仕組み（人ごとの模型が入れば不要）。
   * tint: { hair, eye, top, accent, bottom, shoes } いずれも 0xRRGGBB、無い物は元のまま
   */
  applyTint(tint) {
    this.tint = tint || null;
    const pick = (nm) => {
      if (!tint) return null;
      if (/Hair/i.test(nm) || /FaceBrow/i.test(nm)) return tint.hair;
      if (/EyeIris/i.test(nm)) return tint.eye;
      if (/Tops_\d+_CLOTH(_01)?\b|Tops_01_CLOTH_01|Onepiece/i.test(nm)) return tint.top;
      if (/Tops/i.test(nm) || /Accessory/i.test(nm)) return tint.accent;
      if (/Bottoms/i.test(nm)) return tint.bottom;
      if (/Shoes/i.test(nm)) return tint.shoes;
      return null;
    };
    this.model.traverse(o => {
      if (!o.isMesh) return;
      const one = (m) => {
        if (!m) return m;
        const base = m.userData.tintBase || m;
        const col = pick(base.name || '');
        if (col == null) return base;
        const n = base.clone();
        n.userData.tintBase = base;
        n.userData.uTint = { value: new THREE.Color(col) };
        n.onBeforeCompile = sh => {
          sh.uniforms.uTint = n.userData.uTint;
          sh.fragmentShader = 'uniform vec3 uTint;\n' + sh.fragmentShader.replace('#include <map_fragment>', `#include <map_fragment>
  { float l = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));
    diffuseColor.rgb = clamp(uTint * (0.28 + l * 1.5), 0.0, 1.0); }`);
        };
        n.customProgramCacheKey = () => 'tint';
        return n;
      };
      o.material = Array.isArray(o.material) ? o.material.map(one) : one(o.material);
    });
  }

  makePortrait() {
    const g = new THREE.Group();
    const c = this.SK.clone(this.holder);
    // 陣中帳は別の描画装置・別の灯りで描く。トゥーン材質（MToon）は灯りの情報を材質側に持つため、
    // 本編と同じ材質を使い回すと灯りの数が食い違って描けなくなる。陣中帳には複製を渡す（絵は共有）
    const dup = new Map();
    const one = m => { if (!m || !m.isShaderMaterial) return m; if (!dup.has(m)) { const n = m.clone(); delete n.userData.__base; delete n.userData.__soft; n.userData.portrait = true; if (n.isMToonMaterial) softenMToon(n, 0.34); dup.set(m, n); } return dup.get(m); };
    c.traverse(o => { if (o.isMesh) o.material = Array.isArray(o.material) ? o.material.map(one) : one(o.material); });
    g.add(c);
    return g;
  }
}
