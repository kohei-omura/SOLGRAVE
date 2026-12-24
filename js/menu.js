/* ══════════════════════════════════════════════════════════════
   menu.js ── 陣中帳（メニュー画面）
     人物の姿を大きく映し、能力値の割り振りを行う。
     姿は本編と同じ模型を、別の場面で回しながら描く。
   ══════════════════════════════════════════════════════════════ */
import * as THREE from 'three';
import { STAT_KEYS, STAT_INFO, expToNext, MAX_LV } from './stats.js';
import { JOBS, SKILLS, GEAR, SLOTS, skillsOf, canLearn, wtypeOf } from './jobs.js';
import { WEAPONS, WEAPON_ORDER } from './weapons.js';

/* いまの値が実際に何をもたらしているかを言葉にする */
function effectOf(k, c, who) {
  const v = c.get(k);
  const pct = (x) => Math.round(x * 100) + '%';
  if (who === 'miko') {
    switch (k) {
      case 'MATK': return '一度に癒す心 ' + (1 + Math.floor(v / 55)) + 'つ';
      case 'MP':   return '霊力 ' + c.maxMp + '（祓い1回 ' + Math.max(6, 12 - Math.floor(v / 90)) + ' 消費）';
      case 'DEX':  return '祓いの待機 ' + (Math.max(3, 12 / (1 + v * 0.009))).toFixed(1) + '秒';
      case 'MDEF': return '加護 ' + pct(Math.min(0.5, v * 0.0035)) + ' × ' + (3 + v * 0.02).toFixed(0) + '秒';
      case 'AGI':  return '追従の速さ ×' + Math.min(2.0, 1 + v * 0.008).toFixed(2);
      case 'LUK':  return '倍で癒す割合 ' + pct(Math.min(0.5, v * 0.0035));
      case 'ATK':  return '杖の打ち払い ' + (v * 0.02).toFixed(2);
      case 'DEF':  case 'HP': return 'よろけからの立ち直り ×' + (1 + c.get('DEF') * 0.02 + c.get('HP') * 0.008).toFixed(2);
      default: return '—';
    }
  }
  switch (k) {
    case 'HP':   return '心 ' + c.maxHp + 'つ';
    case 'ATK':  return '弾の威力 ×' + c.atkMul.toFixed(2);
    case 'MATK': return '溜め弾の威力 ×' + c.matkMul.toFixed(2);
    case 'DEF':  return '物理の傷 ' + pct(c.defCut) + ' 軽減' + (c.defCut >= 0.78 ? '（上限）' : '');
    case 'MDEF': return '霊的な傷 ' + pct(c.mdefCut) + ' 軽減' + (c.mdefCut >= 0.78 ? '（上限）' : '');
    case 'AGI':  return '速さ ×' + c.speedMul.toFixed(2) + (c.speedMul >= 2.1 ? '（上限）' : '') + ' ／ 回避 ' + pct(c.evade);
    case 'CRI':  return '会心 ' + pct(c.critRate) + (c.critRate >= 0.6 ? '（上限）' : '') + ' ／ 倍率 ×' + c.critMul.toFixed(2);
    case 'DEX':  return '溜め ' + (1.1 / c.chargeMul).toFixed(2) + '秒';
    case 'LUK':  return '会心倍率 ×' + c.critMul.toFixed(2) + ' ／ 拾い物 ×' + c.dropMul.toFixed(2);
    case 'MP':   return '霊力 ' + c.maxMp + '（技で使用）';
    default: return '—';
  }
}

export class Menu {
  constructor(party, makers) {
    this.party = party;          // { hero: Character, miko: Character }
    this.makers = makers;        // { hero: ()=>Group, miko: ()=>Group }
    this.who = 'hero';
    this.page = 'stat';
    this.open = false;
    this._raf = 0;
    this._built = false;
  }

  /** 姿を映すための小さな場面を用意する */
  _setupStage() {
    const cv = document.getElementById('menu-canvas');
    if (!cv) return false;
    this.renderer = new THREE.WebGLRenderer({ canvas: cv, antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(34, 1, 0.1, 60);
    this.camera.position.set(0, 1.5, 5.4);
    this.camera.lookAt(0, 1.3, 0);

    // 見栄えのする三点照明
    const key = new THREE.DirectionalLight(0xfff0d8, 3.4);
    key.position.set(3, 5, 4); this.scene.add(key);
    const fill = new THREE.DirectionalLight(0x9fb6d8, 1.5);
    fill.position.set(-4, 2, 3); this.scene.add(fill);
    const rim = new THREE.DirectionalLight(0xffc978, 2.6);
    rim.position.set(-2, 3, -5); this.scene.add(rim);
    this.scene.add(new THREE.AmbientLight(0x8894a8, 1.4));

    // 足元の円座
    const disc = new THREE.Mesh(
      new THREE.CircleGeometry(1.5, 40),
      new THREE.MeshBasicMaterial({ color: 0xc9a227, transparent: true, opacity: 0.16,
        blending: THREE.AdditiveBlending, depthWrite: false })
    );
    disc.rotation.x = -Math.PI / 2;
    this.scene.add(disc);

    this.holder = new THREE.Group();
    this.scene.add(this.holder);
    // 環境の照り返し（髪の艶・金具の光）
    try {
      const pm = new THREE.PMREMGenerator(this.renderer);
      import('three/addons/environments/RoomEnvironment.js').then(m => {
        this.scene.environment = pm.fromScene(new m.RoomEnvironment(), 0.04).texture;
        this.scene.environmentIntensity = 0.5;
      }).catch(() => {});
    } catch (e) {}
    // 自由に鑑賞する：指でなぞると回り、二本指でつまむと寄る・離れる、二度たたくと元へ。
    // （ホイールでも寄れる。たたくだけなら顔と全身を行き来する）
    this.closeUp = false;
    this.view = { rot: 0, zoom: 1.35, lift: 0, user: 0 };
    const pts = new Map();
    let last = null, pinch0 = 0, zoom0 = 1, moved = 0, tapT = 0;
    cv.style.touchAction = 'none';
    cv.addEventListener('pointerdown', e => { cv.setPointerCapture(e.pointerId); pts.set(e.pointerId, { x: e.clientX, y: e.clientY }); moved = 0;
      if (pts.size === 2) { const [a, b] = [...pts.values()]; pinch0 = Math.hypot(a.x - b.x, a.y - b.y); zoom0 = this.view.zoom; } last = { x: e.clientX, y: e.clientY }; });
    cv.addEventListener('pointermove', e => {
      if (!pts.has(e.pointerId)) return;
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pts.size >= 2) {
        const [a, b] = [...pts.values()]; const d = Math.hypot(a.x - b.x, a.y - b.y);
        if (pinch0 > 0) this.view.zoom = Math.max(0.35, Math.min(3.2, zoom0 * d / pinch0));
        moved += 10; this.view.user = performance.now();
      } else if (last) {
        const dx = e.clientX - last.x, dy = e.clientY - last.y;
        this.view.rot += dx * 0.012;
        this.view.lift = Math.max(-0.6, Math.min(0.9, this.view.lift - dy * 0.004));
        moved += Math.abs(dx) + Math.abs(dy); this.view.user = performance.now();
        last = { x: e.clientX, y: e.clientY };
      }
    });
    const up = e => {
      pts.delete(e.pointerId);
      if (pts.size === 0) {
        if (moved < 6) {
          const now = performance.now();
          if (now - tapT < 320) { this.view = { rot: 0, zoom: 1.35, lift: 0, user: 0 }; this.closeUp = false; }
          else this.closeUp = !this.closeUp;
          tapT = now;
        }
        last = null; pinch0 = 0;
      } else { const v = [...pts.values()][0]; last = { x: v.x, y: v.y }; }
    };
    cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
    cv.addEventListener('wheel', e => { e.preventDefault(); this.view.zoom = Math.max(0.35, Math.min(3.2, this.view.zoom * (e.deltaY > 0 ? 0.9 : 1.1))); this.view.user = performance.now(); }, { passive: false });
    this._built = true;
    return true;
  }

  _swapModel() {
    if (!this._built) return;
    // 前に見せていた姿の、陣中帳のために作った材質を片付ける
    this.holder.traverse(o => { if (o.isMesh) [].concat(o.material).forEach(m => { if (m && m.userData && m.userData.portrait) m.dispose(); }); });
    while (this.holder.children.length) this.holder.remove(this.holder.children[0]);
    const mk = this.makers[this.who];
    if (mk) {
      const g = mk();
      if (g) this.holder.add(g);
    }
  }

  show(who) {
    if (who) this.who = who;
    if (!this._built && !this._setupStage()) return;
    const el = document.getElementById('menu');
    if (el) el.hidden = false;
    this.open = true;
    this._swapModel();
    this.render();
    this._loop();
  }

  hide() {
    this.open = false;
    cancelAnimationFrame(this._raf);
    const el = document.getElementById('menu');
    if (el) el.hidden = true;
  }

  _loop() {
    cancelAnimationFrame(this._raf);
    const step = () => {
      if (!this.open) return;
      this._raf = requestAnimationFrame(step);
      const cv = this.renderer.domElement;
      const w = cv.clientWidth, h = cv.clientHeight;
      if (w > 0 && h > 0 && (cv.width !== w || cv.height !== h)) {
        this.renderer.setSize(w, h, false);
        this.camera.aspect = w / h;
        this.camera.updateProjectionMatrix();
      }
      // 触っていない間だけ、ゆっくり回る
      const V = this.view || { rot: 0, zoom: 1, lift: 0, user: 0 };
      if (performance.now() - V.user > 4000) V.rot += this.closeUp ? 0.002 : 0.005;
      this.holder.rotation.y += (V.rot - this.holder.rotation.y) * 0.25;
      // 顔に寄る（男は背が高いので少し上）
      const fy = (this.tallOf ? this.tallOf(this.party[this.who]) : this.who === 'hero') ? 1.78 : 1.56;
      const base = this.closeUp ? { y: fy, z: 0.95, ly: fy - 0.03 } : { y: 1.5, z: 5.4, ly: 1.2 };
      const z = Math.max(0.45, base.z / V.zoom);
      const want = { y: base.y + V.lift * (z * 0.35), z, ly: base.ly + (V.zoom > 1.6 && !this.closeUp ? (fy - 0.2 - base.ly) * Math.min(1, (V.zoom - 1.6) / 1.2) : 0) };
      this.camera.position.y += (want.y - this.camera.position.y) * 0.2;
      this.camera.position.z += (want.z - this.camera.position.z) * 0.2;
      this._ly = (this._ly == null ? 1.2 : this._ly) + (want.ly - (this._ly == null ? 1.2 : this._ly)) * 0.12;
      this.camera.lookAt(0, this._ly, 0);
      this.renderer.render(this.scene, this.camera);
    };
    step();
  }

  setPage(p) { this.page = p; this.render(); }

  /** 数値の表示を組み立てる */
  render() {
    const c = this.party[this.who];
    if (!c) return;

    // 誰を見ているか
    document.querySelectorAll('.menu-tab').forEach(b => {
      b.classList.toggle('on', b.dataset.who === this.who);
      const m = this.party[b.dataset.who];
      if (m) b.textContent = (b.dataset.who === 'hero' ? '◆ ' : '◇ ') + m.name;
    });

    const nameEl = document.getElementById('menu-name');
    if (nameEl) nameEl.textContent = c.name;
    const jobEl = document.getElementById('menu-job');
    if (jobEl) jobEl.textContent = (JOBS[c.job] ? JOBS[c.job].name : c.job) || '（職はまだ定まっていない）';

    const lvEl = document.getElementById('menu-lv');
    if (lvEl) lvEl.textContent = c.lv;
    const need = expToNext(c.lv);
    const expEl = document.getElementById('menu-exp');
    if (expEl) {
      expEl.textContent = (c.lv >= MAX_LV) ? '極まった' : (c.exp + ' / ' + need);
    }
    const barEl = document.getElementById('menu-expbar');
    if (barEl) barEl.style.width = (c.lv >= MAX_LV ? 100 : Math.min(100, c.exp / need * 100)) + '%';

    const ptEl = document.getElementById('menu-points');
    if (ptEl) {
      ptEl.textContent = c.points;
      ptEl.parentNode.classList.toggle('has', c.points > 0);
    }

    // 頁の切り替え
    document.querySelectorAll('.menu-page').forEach(b => b.classList.toggle('on', b.dataset.page === this.page));
    const panes = { stat: 'menu-stats', skill: 'menu-skill', gear: 'menu-gear', job: 'menu-job', bag: 'menu-bag' };
    Object.keys(panes).forEach(k => {
      const el = document.getElementById(panes[k]);
      if (el) el.hidden = (k !== this.page);
    });
    if (this.page === 'skill') { this._renderSkill(c); return; }
    if (this.page === 'gear')  { this._renderGear(c); return; }
    if (this.page === 'job')   { this._renderJob(c); return; }
    if (this.page === 'bag')   { this._renderBag(c); return; }

    const body = document.getElementById('menu-stats');
    if (!body) return;
    body.innerHTML = STAT_KEYS.map(k => {
      const info = STAT_INFO[k];
      const canUp = c.points > 0;
      return '<div class="st-row">' +
        '<span class="st-key">' + k + '</span>' +
        '<span class="st-name">' + info.name + '</span>' +
        '<span class="st-val">' + c.get(k) +
          (c.alloc[k] ? '<i class="st-add">+' + c.alloc[k] + '</i>' : '') + '</span>' +
        '<button class="st-btn" data-k="' + k + '"' + (canUp ? '' : ' disabled') + '>＋</button>' +
        '<div class="st-desc"><b class="st-eff">' + effectOf(k, c, this.healerOf && this.healerOf(c) && this.who === 'miko' ? 'miko' : 'hero') + '</b>　' + info.desc + '</div>' +
        '</div>';
    }).join('');

    body.querySelectorAll('.st-btn').forEach(b => {
      b.addEventListener('click', () => {
        if (c.spend(b.dataset.k, 1)) {
          this.render();
          if (this.onChange) this.onChange();
        }
      });
    });
  }

  /* ── 技 ── */
  _renderSkill(c) {
    const el = document.getElementById('menu-skill');
    if (!el) return;
    if (!c.job) { el.innerHTML = '<div class="rec-empty">まず「職」を定めてください</div>'; return; }
    const list = skillsOf(c.job);
    el.innerHTML =
      '<div class="menu-pt' + (c.skillPts > 0 ? ' has' : '') + '"><span>覚えられる技の点</span><b>' + c.skillPts + '</b></div>' +
      list.map(sk => {
        const has = !!c.learned[sk.id];
        const ck = canLearn(sk.id, c.lv, c.learned);
        const cls = has ? 'learned' : (ck.ok ? '' : 'locked');
        const kind = sk.kind === 'active' ? '技' : '常';
        const cost = sk.kind === 'active' ? ('　霊力' + sk.cost + '／' + sk.cd + '秒') : '';
        const cur = this.curSkill ? this.curSkill() : null;
        const pick = has && sk.kind === 'active'
          ? (cur === sk.id ? '<span class="sk-have">技ボタン</span>' : '<button class="sk-pick" data-id="' + sk.id + '">技ボタンに</button>')
          : '<span class="sk-have">習得</span>';
        return '<div class="sk-row ' + cls + '">' +
          '<span class="sk-nm">' + esc(sk.name) + '<i>' + kind + '</i></span>' +
          (has ? pick
               : '<button class="sk-btn" data-id="' + sk.id + '"' + (ck.ok && c.skillPts > 0 ? '' : ' disabled') + '>覚える</button>') +
          '<div class="sk-ds">' + esc(sk.desc) + cost +
            (has ? '' : (ck.ok ? '' : '　<span style="color:var(--shu)">' + esc(ck.why) + '</span>')) + '</div>' +
          '</div>';
      }).join('');
    el.querySelectorAll('.sk-btn').forEach(b => {
      b.addEventListener('click', () => {
        const r = c.learn(b.dataset.id);
        if (r.ok) {
          // 覚えたばかりの技をすぐ技ボタンで撃てるようにする
          if (SKILLS[b.dataset.id] && SKILLS[b.dataset.id].kind === 'active' && this.onPickSkill) this.onPickSkill(b.dataset.id);
          this.render(); if (this.onChange) this.onChange();
        }
      });
    });
    el.querySelectorAll('.sk-pick').forEach(b => {
      b.addEventListener('click', () => { if (this.onPickSkill) this.onPickSkill(b.dataset.id); this.render(); });
    });
  }

  /* ── 装備 ── */
  _renderGear(c) {
    const el = document.getElementById('menu-gear');
    if (!el) return;
    const modTxt = (g) => Object.keys(g.mods || {}).filter(k => g.mods[k])
      .map(k => k + '+' + g.mods[k]).join(' ');
    const RN = ['', '★', '★★', '★★★', '★★★★', '伝説'];
    const item = (id, cur) => {
      const ok = this.canEquip ? this.canEquip(c, id) : { ok: true };
      return '<button class="gr-item r' + GEAR[id].rare + (id === cur ? ' on' : '') + (ok.ok ? '' : ' no') + '" data-id="' + id + '"' + (ok.ok ? '' : ' data-why="' + esc(ok.why) + '"') + '>' +
      '<i class="gr-rr">' + RN[GEAR[id].rare] + '</i>' + esc(GEAR[id].name) + '<span class="gr-mod">' + modTxt(GEAR[id]) + '</span>' +
      (GEAR[id].legend ? '<span class="gr-lg">✦ ' + esc(GEAR[id].legend) + '</span>' : '') + (ok.ok ? '' : '<span class="gr-no">✕ ' + esc(ok.why) + '</span>') + '</button>'; };
    const byRare = (a, b) => GEAR[b].rare - GEAR[a].rare;
    el.innerHTML = SLOTS.map(sl => {
      const cur = c.gear[sl.id];
      const owned = c.bag.filter(id => GEAR[id] && GEAR[id].slot === sl.id).sort(byRare);
      let body;
      if (!owned.length) body = '<span style="font-size:11px;color:var(--mut)">持っていません</span>';
      else if (sl.id === 'weapon' && owned.some(id => GEAR[id].who !== 'miko')) {
        // 武器は種類ごとに束ねる：上の札で種類を選び、その種類だけを等級順に並べる
        const groups = {};
        owned.forEach(id => { const t = wtypeOf(id); (groups[t] = groups[t] || []).push(id); });
        const types = WEAPON_ORDER.filter(t => groups[t]);
        let sel = this._gearType && groups[this._gearType] ? this._gearType : (cur ? wtypeOf(cur) : types[0]);
        if (!groups[sel]) sel = types[0];
        body = '<div class="gr-tabs">' + types.map(t =>
          '<button class="gr-tab' + (t === sel ? ' on' : '') + (cur && wtypeOf(cur) === t ? ' eq' : '') + '" data-t="' + t + '">' +
          '<b>' + WEAPONS[t].icon + '</b>' + WEAPONS[t].name + '<i>' + groups[t].length + '</i></button>').join('') + '</div>' +
          '<div class="gr-list">' + groups[sel].map(id => item(id, cur)).join('') + '</div>';
      } else body = '<div class="gr-list">' + owned.map(id => item(id, cur)).join('') + '</div>';
      return '<div class="gr-slot"><div class="gr-hd">' + sl.name + '</div>' +
        '<div class="gr-cur">' + (cur && GEAR[cur] ? esc(GEAR[cur].name) + '<span class="gr-mod">' + modTxt(GEAR[cur]) + '</span>' +
          (GEAR[cur].legend ? '<div class="gr-lg">✦ ' + esc(GEAR[cur].legend) + '</div>' : '') : '—') + '</div>' +
        body + '</div>';
    }).join('');
    el.querySelectorAll('.gr-tab').forEach(b => {
      b.addEventListener('click', () => { this._gearType = b.dataset.t; this.render(); });
    });
    el.querySelectorAll('.gr-item').forEach(b => {
      b.addEventListener('click', () => {
        if (b.dataset.why) { if (this.onDeny) this.onDeny(b.dataset.why); return; }
        if (c.equip(b.dataset.id)) { this.render(); if (this.onChange) this.onChange(); }
      });
    });
  }

  /* ── 持ち物 ── */
  _renderBag(c) {
    const el = document.getElementById('menu-bag');
    if (!el) return;
    const items = [];
    if (this.hasKey) {
      items.push({ ico: '🗝', nm: '大扉の鍵', key: true,
        ds: '主の間を塞ぐ大扉を開けられる。扉のそばで「使う」を押してください。' });
    }
    (c.bag || []).forEach(id => {
      const g = GEAR[id];
      if (!g) return;
      const mods = Object.keys(g.mods || {}).filter(k => g.mods[k]).map(k => k + '+' + g.mods[k]).join(' ');
      const worn = Object.keys(c.gear).some(sl => c.gear[sl] === id);
      items.push({ ico: g.slot === 'weapon' ? '⚔' : g.slot === 'armor' ? '🛡' : '◈',
        nm: g.name + (worn ? '（装備中）' : ''), ds: g.desc + '　' + mods });
    });
    if (!items.length) { el.innerHTML = '<div class="rec-empty">持ち物はありません</div>'; return; }
    el.innerHTML = items.map((it, i) =>
      '<div class="bag-row' + (it.key ? ' key' : '') + '">' +
      '<span class="bag-ico">' + it.ico + '</span>' +
      '<span class="bag-nm">' + esc(it.nm) + '</span>' +
      (it.key ? '<button class="bag-use" data-i="' + i + '">使う</button>' : '<span></span>') +
      '<div class="bag-ds">' + esc(it.ds) + '</div></div>').join('');
    el.querySelectorAll('.bag-use').forEach(b => {
      b.addEventListener('click', () => { if (this.onUseKey) this.onUseKey(); });
    });
  }

  /* ── 職 ── */
  _renderJob(c) {
    const el = document.getElementById('menu-job');
    if (!el) return;
    const keys = Object.keys(JOBS);
    el.innerHTML =
      '<div class="note" style="margin-bottom:8px">職を選ぶと伸び方が変わり、その職の技を覚えられます。' +
      (c.job ? '変えると覚えた技は失われます。' : '') + '</div>' +
      keys.map(k => {
        const j = JOBS[k];
        const bias = Object.keys(j.bias).filter(x => j.bias[x] >= 1.1)
          .map(x => x + '×' + j.bias[x].toFixed(2)).join('　');
        return '<div class="jb-row' + (c.job === k ? ' on' : '') + '" data-job="' + k + '">' +
          '<div class="jb-nm"><b>' + esc(j.short) + '</b>' + esc(j.name) + '</div>' +
          '<div class="jb-ds">' + esc(j.desc) + '</div>' +
          '<div class="jb-bias">' + bias + '</div></div>';
      }).join('');
    el.querySelectorAll('.jb-row').forEach(b => {
      b.addEventListener('click', () => {
        const k = b.dataset.job;
        if (c.job === k) return;
        if (c.job && Object.keys(c.learned).length) {
          if (!confirm('職を変えると、覚えた技は失われます。よろしいですか。')) return;
        }
        // 覚えた技を返す
        const back = Object.keys(c.learned).length;
        c.learned = {};
        c.skillPts += back;
        c.job = k;
        this.render();
        if (this.onChange) this.onChange();
      });
    });
  }
}

function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g,
    m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
}
