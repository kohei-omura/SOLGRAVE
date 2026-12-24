/* ══════════════════════════════════════════════════════════════
   main.js ── 初期化とゲームループ
   ══════════════════════════════════════════════════════════════ */
import * as THREE from 'three';
import { Gfx, glowMaterial } from './gfx.js';
import { toneColor } from './gfx.js';
import { Sun } from './sun.js';
import { World } from './world.js';
import { Player, SHOT_COST, CHARGE_COST } from './player.js';
import { Enemies, Bullets, Particles, EnemyKind, Hostile, specOf } from './enemy.js';
import { WEAPONS, WEAPON_ORDER, GUN_STANCES, STANCE_ORDER, SlashFX, inShape } from './weapons.js';
import { Interior } from './interior.js';
import { ELITES } from './forms.js';
import { ModelStore, loadAvatar, loadCharacterRig, setAvatarStyle, releaseRig } from './avatar.js';
import { Boss } from './boss.js';
import { Coffin } from './coffin.js';
import { Purifier, Step } from './purifier.js';
import { Miko } from './miko.js';
import { Solar, SOLAR_DMG_MUL } from './solar.js';
import { Party, expOf, STAT_KEYS } from './stats.js';
import { SKILLS, GEAR, JOBS, rollGear, wtypeOf } from './jobs.js';
import { legendOf } from './legend.js';
import { Guild } from './guild.js';
import { GuildUI } from './guildui.js';
import { TravelFx } from './travelfx.js';
import { Motes, skyPalette, SUN } from './anime.js';
import { REGION, MODE_NAME } from './atlas.js';
import { CHARACTERS, CHAR, charOf, RANKS, RANK_NAME, RANK_FOR_RARE, rankIndex } from './roster.js';
import { Town, talkTo } from './town.js';
import { Minimap } from './minimap.js';
import { Menu } from './menu.js';
import { UI } from './ui.js';
import { Save, Config } from './save.js';
import { playEnding } from './ending.js';
import { Move } from './move.js';
import { Audio, Voice, LINES } from './audio.js';

const Phase = {
  TITLE: 'title', SURFACE: 'surface', DUNGEON: 'dungeon',
  BOSS: 'boss', SEAL: 'seal', CARRY: 'carry', PILE: 'pile', RESULT: 'result',
  INTERIOR: 'interior'
};

const LAST_FLOOR = 100;      // ここを浄めると夜明けを迎える

class Game {
  constructor() {
    this.cfg = Config.load();
    // 画質は一度だけ「高」へ引き上げる（あとで設定から下げられる）
    if (!this.cfg.q2) { this.cfg.quality = 'high'; this.cfg.q2 = true; Config.save(this.cfg); }
    // 描き方は一度だけ「アニメ調」へ切り替える（あとで設定から戻せる）
    if (!this.cfg.s2) { this.cfg.style = 'anime'; this.cfg.s2 = true; Config.save(this.cfg); }
    this.phase = Phase.TITLE;
    this.input = { mx: 0, mz: 0, ax: 0, az: 0, fire: false, charge: false, dash: false };
    this.keys = {};
    this.stats = { hits: 0, maxSun: 0, start: 0, kills: 0 };
    this.shotCd = 0;
    this.chargeT = 0;
    this.spawnT = 0;
    this.floor = 1;
    this.hasKey = false;
    this.heroMp = 0;
    this.skillCd = {};
    this.coin = 0;
    this.talking = null;
    this.maxFloor = 1;      // 到達した最も深い階
    this.cleared = 0;       // 百層を浄めた回数
    this.checkpoint = null; // 一時記録 {floor}
    this.camYaw = 0;       // 視点の向き
    this.camPitch = 0.62;  // 見下ろす角度
    this.camDist = 16.5;   // 視点の距離（家の中では寄る）
    this.wtype = 'gun';    // 持っている武器の種類
    this.stance = 'normal';
    this._combo = 0;
    this._rapidK = 0;
  }

  async boot() {
    window.__solStarted = true;
    UI.init();
    try { this.guildUI = new GuildUI(this); } catch (e) { console.error(e); }
    UI.boot(10, '描画を用意しています…');

    const canvas = document.getElementById('view');
    setAvatarStyle(this.cfg.style);
    this.gfx = new Gfx(canvas, this.cfg.quality, this.cfg.style);
    window.addEventListener('resize', () => this.gfx.resize());

    UI.boot(30, '世界を組み立てています…');
    this.world = new World(this.gfx.scene, this.cfg.quality);
    this.particles = new Particles(this.gfx.scene, this.cfg.quality === 'low' ? 260 : 560);
    this.bullets = new Bullets(this.gfx.scene, 90);
    this.enemies = new Enemies(this.gfx.scene, this.particles);
    this.player = new Player(this.gfx.scene);
    this.player.onHurt = (r) => this.legendHurt(r);
    this.miko = new Miko(this.gfx.scene, this.particles);
    this.solar = new Solar(this.gfx.scene, this.particles);
    this.town = new Town(this.gfx.scene, this.particles);
    this.minimap = new Minimap();
    this.boss = new Boss(this.gfx.scene, this.particles);
    this.coffin = new Coffin(this.gfx.scene, this.particles);
    this.pile = new Purifier(this.gfx.scene, this.particles);
    // 敵の弾（主・中ボス・撃つ雑魚・思念体が共用）
    this.hostile = new Hostile(this.gfx.scene, 240);
    this.enemies.hostile = this.hostile;
    this.boss.hostile = this.hostile;
    this.boss.summon = (p, n) => this.summonAround(p, n);
    this.pile.hostile = this.hostile;
    this.pile.onDark = () => { this.audio.sfx('bad'); UI.toast('主が照射機を黒ずませた！　紫に翳った機を撃て', 2600); };
    this.slash = new SlashFX(this.gfx.scene);
    this.motes = this.cfg.style === 'anime' ? new Motes(this.gfx.scene) : null;
    // 当たりの閃き：同じ瞬間に重なりすぎないよう間を置く。倒した時は大きく、画面もわずかに揺らす
    this.enemies.fx = (e, y, dead) => {
      const t = performance.now();
      if (dead) { this.slash.burst(e.p.x, y, e.p.z, e.elite ? 5 : 2.6, e.elite ? 0xffd060 : this.fxColor(), e.elite ? 0.55 : 0.36); this.impact(e.elite ? 0.5 : 0.12, e.elite ? 0.12 : 0.03); }
      else if (t - (this._fxT || 0) > 45) { this._fxT = t; this.slash.burst(e.p.x, y, e.p.z, 1.3, this.fxColor()); }
    };
    this.interior = new Interior(this.gfx.scene, this.particles);
    this._onKill = (e) => this.onKill(e);

    // 光
    this.sunLight = new THREE.DirectionalLight(0xfff0d0, 2.2);
    this.sunLight.position.set(18, 30, 12);
    this.sunLight.castShadow = true;
    const smap = this.cfg.style === 'anime' && this.cfg.quality === 'high' ? 2048 : 768;   // アニメ調は影の縁をくっきりと
    this.sunLight.shadow.mapSize.set(smap, smap);
    this.sunLight.shadow.bias = -0.0008; this.sunLight.shadow.normalBias = 0.06;
    this.sunLight.shadow.camera.near = 1; this.sunLight.shadow.camera.far = 90;
    this.sunLight.shadow.camera.left = -40; this.sunLight.shadow.camera.right = 40;
    this.sunLight.shadow.camera.top = 40; this.sunLight.shadow.camera.bottom = -40;
    this.gfx.scene.add(this.sunLight); this.gfx.scene.add(this.sunLight.target);
    this._sunOff = this.sunLight.position.clone();
    this.ambient = new THREE.AmbientLight(0x9fb0c8, 1.5);
    this.gfx.scene.add(this.ambient);
    // 地下でも足元が見えるよう、空と地面からの回り込みを足す
    this.hemi = new THREE.HemisphereLight(0xa8bcd8, 0x5a5348, 1.1);
    this.gfx.scene.add(this.hemi);

    UI.boot(55, '音を用意しています…');
    // ── 一党（狩人と巫女） ──
    try {
      const pr = JSON.parse(localStorage.getItem('solgrave_progress') || 'null');
      if (pr) {
        this.maxFloor = Math.max(1, Math.min(100, Math.floor(+pr.maxFloor) || 1));
        this.checkpoint = pr.checkpoint && pr.checkpoint.floor > 0 ? pr.checkpoint : null;
        this.coin = Math.max(0, +pr.coin || 0);
        this.cleared = Math.max(0, Math.floor(+pr.cleared) || 0);
      }
    } catch (e) {}
    this.party = Party.load(CHARACTERS);
    this.guild = Guild.load();
    if (!REGION[this.guild.town]) this.guild.town = 'hinomori';
    // ギルドができる前から潜っていた人は、到達した深さに見合う等級から始める（装備が外れないように）
    if (!this.guild._init) {
      this.guild._init = true;
      const f = this.maxFloor || 1;
      const pts = f >= 40 ? 3000 : f >= 25 ? 1600 : f >= 15 ? 800 : f >= 8 ? 360 : f >= 4 ? 120 : 0;
      if (pts) this.guild.addPts(pts); else this.guild.save();
    }
    this.menu = new Menu(this.party, {
      hero: () => this.player.makePortrait(),
      miko: () => this.miko.makePortrait()
    });
    this.titleMark();
    // 仲間それぞれの、はじめの装備
    this.outfitMembers();
    this.menu.onChange = () => { this.outfitMembers(); Party.save(this.party); this.applyStats(); };
    this.menu.onUseKey = () => { this.menu.hide(); this.askUseKey(); };
    this.menu.canEquip = (c, id) => this.canEquip(c, id);
    this.menu.onDeny = why => UI.toast('装備できない：' + why, 2400);
    this.menu.healerOf = c => charOf(c.id).role === 'healer';
    this.menu.tallOf = c => c && charOf(c.id).g === 'm';
    this.menu.curSkill = () => { const l = this.party.hero.activeSkills(); return l.length ? l[(this._skillSel || 0) % l.length] : null; };
    this.menu.onPickSkill = id => { const l = this.party.hero.activeSkills(); const i = l.indexOf(id); if (i >= 0) { this._skillSel = i; this._skKey = null; } };

    this.audio = new Audio();
    this.voice = new Voice();
    this.audio.setVolume(this.cfg.volume / 100);
    this.audio.setMute(this.cfg.mute);
    this.voice.setEnabled(this.cfg.voice !== false);
    this.voice.setVolume(this.cfg.volume / 100);

    UI.boot(75, '陽力を測ります…');
    this.sun = new Sun((v, src) => {
      UI.sun(v, this.sunLabel(), this.sunIcon());
      if (v > this.stats.maxSun) this.stats.maxSun = v;
      // 陽力がまったく無いと何もできないため、遊び方を案内する
      if (this.phase === Phase.TITLE && v < 3 && !this.cfg.practice && !this._nightHinted) {
        this._nightHinted = true;
        UI.toast('いまは陽が届いていません。設定の「練習モード」で陽力を決めれば夜でも遊べます', 5200);
      }
    });

    this.minimap.attach();
    this.bindInput();
    this.bindUI();
    this.applyStats();

    this.bindModelUI();
    this.voice.alias = { hero: this.party.leader, miko: this.party.companion };
    this.loadPartyModels().catch(e => { console.error('模型の読み込みに失敗', e); UI.toast('模型を読み込めませんでした（' + (e && e.message ? e.message : e) + '）', 5000); });
    UI.boot(100, '準備ができました');
    setTimeout(() => {
      UI.hide('boot');
      if (this.cfg.allowCamera === null) UI.show('perm');
      else this.startSun();
      UI.show('title');
    }, 400);

    this.last = performance.now() / 1000;
    requestAnimationFrame(t => this.loop(t));
  }

  /** 能力値を実際の動きへ反映する */
  applyStats() {
    const h = this.party.hero, m = this.party.miko;
    if (this.player) {
      const before = this.player.maxHp;
      this.player.maxHp = h.maxHp;
      if (this.player.hp > this.player.maxHp) this.player.hp = this.player.maxHp;
      if (this.player.maxHp > before) this.player.hp += (this.player.maxHp - before);
      this.player.speed = 7.5 * h.speedMul;
      this.player.cutPhys = h.defCut;
      this.player.cutMag = h.mdefCut;
      this.player.evade = h.evade;
      this.player.guardMax = Math.round(150 * h.guardMul);
      if (this.player.guard > this.player.guardMax) this.player.guard = this.player.guardMax;
      UI.hp(this.player.hp, this.player.maxHp, this.player.guard, this.player.guardMax);
    }
    // 伝説の装備の力
    const lg = this.lg = { w: legendOf(h.gear.weapon), a: legendOf(h.gear.armor), c: legendOf(h.gear.charm),
      mw: legendOf(m.gear.weapon), ma: legendOf(m.gear.armor), mt: legendOf(m.gear.charm) };
    if (this.player) {
      this.player.mirage = !!(lg.a && lg.a.ab === 'mirage');
      if (this.player.mirage) this.player.evade = Math.min(0.6, this.player.evade + 0.2);
    }
    if (this.miko) {
      this.miko.applyStats(m);
      const M = this.miko;
      if (lg.mw && lg.mw.ab === 'blessing') M.healAmount += 1;
      if (lg.ma && lg.ma.ab === 'haste') M.cdMax *= 0.65;
      if (lg.mt && lg.mt.ab === 'overflow') { M.wardSec *= 2; M.wardCut = Math.min(0.7, M.wardCut + 0.15); }
      if (lg.mt && lg.mt.ab === 'spring') M.mpRegen *= 2;
    }
    const rar = (id) => (id && GEAR[id]) ? GEAR[id].rare : 0;
    if (this.player && this.player.applyLook) {
      this.player.applyLook({
        weapon: rar(h.gear.weapon), armor: rar(h.gear.armor), charm: rar(h.gear.charm),
        pal: lg.a && lg.a.pal, cpal: lg.c && lg.c.pal,
        gun: lg.w && lg.w.gun ? Object.assign({ glow: lg.w.glow }, lg.w.gun) : null
      });
      // 持つ武器の種類と手元の模型
      this.wtype = wtypeOf(h.gear.weapon);
      this.player.setWeapon(this.wtype, rar(h.gear.weapon), lg.w && lg.w.glow);
      this.player.setStance(this.stance);
      this.updateWeaponUI();
    }
    if (this.miko && this.miko.setRole) {
      const C = charOf(this.party.companion);
      this.miko.setRole(C.role, C.g === 'm', wtypeOf(m.gear.weapon), rar(m.gear.weapon), lg.mw && lg.mw.glow);
    }
    if (this.miko && this.miko.applyLook) {
      this.miko.applyLook({ weapon: rar(m.gear.weapon), armor: rar(m.gear.armor), charm: rar(m.gear.charm),
        pal: lg.ma && lg.ma.pal, cpal: lg.mt && lg.mt.pal });
    }
  }

  saveProgress() {
    try {
      localStorage.setItem('solgrave_progress', JSON.stringify({
        maxFloor: this.maxFloor, checkpoint: this.checkpoint, coin: this.coin, cleared: this.cleared }));
    } catch (e) {}
  }

  /** 階層の選択を開く */
  openFloors() {
    const el = document.getElementById('fl-list');
    if (!el) return;
    let h = '';
    for (let i = 1; i <= this.maxFloor; i++) {
      const isRest = this.checkpoint && this.checkpoint.floor === i;
      h += '<button class="fl-btn' + (i === this.floor ? ' on' : '') + (isRest ? ' rest' : '') +
        '" data-f="' + i + '">第' + i + '層' +
        (isRest ? '<small>栞あり</small>' : '') + '</button>';
    }
    el.innerHTML = h;
    el.querySelectorAll('.fl-btn').forEach(b => {
      b.addEventListener('click', () => {
        this.floor = +b.dataset.f;
        this._floorsOpen = false;
        UI.hide('floors');
        this.saveProgress();
        this.enterDungeon();
        UI.toast('第' + this.floor + '層へ降りた');
      });
    });
    UI.show('floors');
    this._floorsOpen = true;
  }

  closeFloors() {
    UI.hide('floors');
    this._floorsOpen = false;
    // 入口から少し離して、すぐ開き直さないようにする
    const e = this.world.entrance;
    if (e) { this.player.pos.z -= 6; }
  }

  sunLabel() { return this.sun ? this.sun.label : '—'; }
  sunIcon() { return this.sun ? this.sun.icon : '·'; }

  startSun() {
    this.sun.setPractice(this.cfg.practice, this.cfg.manual);
    if (!this.cfg.practice) this.sun.start(this.cfg.allowCamera === true);
  }

  /* ── 入力 ─────────────────────────────── */
  bindInput() {
    addEventListener('keydown', e => {
      this.keys[e.code] = true;
      if (e.code === 'Space') this.onAction();
      if (e.code === 'KeyQ') this.invokeSolar();
      if (e.code === 'KeyE') this.invokeAction();
      if (e.code === 'KeyX') this.swapLeader();
      if (e.code === 'KeyN' && (this.phase === Phase.SURFACE || this.phase === Phase.INTERIOR)) this.guildUI.showMap();
      if (e.code === 'KeyR') this.useSkill();
      if (e.code === 'KeyT') this.cycleSkill();
      if (e.code === 'KeyV') this.toggleChain();
      if (e.code === 'KeyF') { if (this.talking) this.closeTalk(); else this.doTalk(); }
      if (e.code === 'KeyG') this.askUseKey();
      if (e.code === 'Tab') { e.preventDefault(); this.cycleWeapon(1); }
      if (e.code === 'KeyC') this.cycleStance();
      if (e.code === 'KeyZ') this.toggleObjective();
      if (e.code === 'KeyM') { this.menu.hasKey = this.hasKey; if (this.menu.open) this.menu.hide(); else this.menu.show(); }
    });
    addEventListener('keyup', e => { this.keys[e.code] = false; });

    const canvas = document.getElementById('view');
    canvas.addEventListener('mousemove', e => {
      const cx = innerWidth / 2, cy = innerHeight / 2;
      const dx = e.clientX - cx, dy = e.clientY - cy;
      const len = Math.hypot(dx, dy) || 1;
      this.input.ax = dx / len; this.input.az = dy / len;
    });
    canvas.addEventListener('mousedown', e => {
      this.audio.unlock(); this.voice.unlock();
      if (e.button === 0) { this.input.fire = true; this.onAction(); }
    });
    addEventListener('mouseup', () => { this.input.fire = false; });

    // 仮想スティック
    const setupStick = (id, onMove) => {
      const el = document.getElementById(id);
      if (!el) return;
      const knob = el.querySelector('i');
      let active = null;
      const rect = () => el.getBoundingClientRect();
      const start = e => {
        this.audio.unlock(); this.voice.unlock();
        const t = e.changedTouches ? e.changedTouches[0] : e;
        active = t.identifier != null ? t.identifier : 'mouse';
        move(e);
      };
      const move = e => {
        if (active === null) return;
        const list = e.changedTouches ? Array.from(e.changedTouches) : [e];
        const t = list.find(x => (x.identifier != null ? x.identifier : 'mouse') === active);
        if (!t) return;
        const r = rect();
        let dx = t.clientX - (r.left + r.width / 2);
        let dy = t.clientY - (r.top + r.height / 2);
        const max = r.width / 2 - 12;
        const d = Math.hypot(dx, dy);
        if (d > max) { dx = dx / d * max; dy = dy / d * max; }
        knob.style.transform = `translate(${dx}px,${dy}px)`;
        onMove(dx / max, dy / max);
        e.preventDefault();
      };
      const end = e => {
        active = null;
        knob.style.transform = '';
        onMove(0, 0);
      };
      el.addEventListener('touchstart', start, { passive: false });
      el.addEventListener('touchmove', move, { passive: false });
      el.addEventListener('touchend', end);
      el.addEventListener('touchcancel', end);
      el.addEventListener('mousedown', start);
      addEventListener('mousemove', e => { if (active !== null) move(e); });
      addEventListener('mouseup', end);
    };
    // 二本指でつまむ／ホイールで寄る・引く（人物の顔まで寄れる）
    (() => {
      const cv = document.getElementById('view');
      if (!cv) return;
      this.zoom = 1;
      cv.addEventListener('wheel', e => {
        this.zoom = Math.max(0.3, Math.min(1.35, this.zoom * (e.deltaY > 0 ? 1.1 : 0.9)));
        e.preventDefault();
      }, { passive: false });
      let d0 = 0, z0 = 1;
      const dist = ts => Math.hypot(ts[0].clientX - ts[1].clientX, ts[0].clientY - ts[1].clientY);
      cv.addEventListener('touchstart', e => { if (e.touches.length === 2) { d0 = dist(e.touches); z0 = this.zoom; } }, { passive: true });
      cv.addEventListener('touchmove', e => {
        if (e.touches.length === 2 && d0 > 0) { this.zoom = Math.max(0.3, Math.min(1.35, z0 * d0 / dist(e.touches))); }
      }, { passive: true });
      cv.addEventListener('touchend', e => { if (e.touches.length < 2) d0 = 0; });
    })();
    // 何も無い所を指でなぞると視点が回る
    (() => {
      const cv = document.getElementById('view');
      if (!cv) return;
      let id = null, lx = 0, ly = 0;
      const start = e => {
        if (e.touches && e.touches.length > 1) return;
        const t = e.changedTouches ? e.changedTouches[0] : e;
        id = (t.identifier != null) ? t.identifier : 'mouse';
        lx = t.clientX; ly = t.clientY;
      };
      const move = e => {
        if (id === null) return;
        const list = e.changedTouches ? Array.from(e.changedTouches) : [e];
        const t = list.find(x => ((x.identifier != null) ? x.identifier : 'mouse') === id);
        if (!t) return;
        this.camYaw += (t.clientX - lx) * 0.006 * (this.cfg.caminv ? -1 : 1);
        this.camPitch = Math.max(0.18, Math.min(1.35, this.camPitch - (t.clientY - ly) * 0.004));
        lx = t.clientX; ly = t.clientY;
        e.preventDefault();
      };
      const end = () => { id = null; };
      cv.addEventListener('touchstart', start, { passive: false });
      cv.addEventListener('touchmove', move, { passive: false });
      cv.addEventListener('touchend', end);
      cv.addEventListener('touchcancel', end);
    })();

    setupStick('stick-l', (x, y) => { this.input.mx = x; this.input.mz = y; });
    setupStick('stick-r', (x, y) => {
      if (x || y) { this.input.ax = x; this.input.az = y; this.input.fire = true; }
      else this.input.fire = false;
    });
    const dash = document.getElementById('btn-dash');
    if (dash) {
      dash.addEventListener('touchstart', e => { this.input.dash = true; e.preventDefault(); }, { passive: false });
      dash.addEventListener('touchend', () => { this.input.dash = false; });
    }
    const solarBtn = document.getElementById('btn-solar');
    if (solarBtn) {
      const go = e => { if (e) e.preventDefault(); this.audio.unlock(); this.voice.unlock(); this.invokeSolar(); };
      solarBtn.addEventListener('touchstart', go, { passive: false });
      solarBtn.addEventListener('click', go);
    }
    const healBtn = document.getElementById('btn-heal');
    if (healBtn) {
      const go2 = e => { if (e) e.preventDefault(); this.audio.unlock(); this.voice.unlock(); this.invokeAction(); };
      healBtn.addEventListener('touchstart', go2, { passive: false });
      healBtn.addEventListener('click', go2);
    }
    const kyb = document.getElementById('btn-key');
    if (kyb) {
      const go5 = e => { if (e) e.preventDefault(); this.audio.unlock(); this.askUseKey(); };
      kyb.addEventListener('touchstart', go5, { passive: false });
      kyb.addEventListener('click', go5);
    }
    const tkb = document.getElementById('btn-talk');
    if (tkb) {
      const go4 = e => { if (e) e.preventDefault(); this.audio.unlock(); this.voice.unlock(); this.doTalk(); };
      tkb.addEventListener('touchstart', go4, { passive: false });
      tkb.addEventListener('click', go4);
    }
    const fc = document.getElementById('fl-close');
    if (fc) fc.addEventListener('click', () => this.closeFloors());
    const lc = document.getElementById('loot-close');
    if (lc) lc.addEventListener('click', () => { UI.hide('loot'); this.applyStats(); UI.toast('宝は陣中帳の「装備」から身に着けられます', 3200); });
    const sc = document.getElementById('shop-close');
    if (sc) sc.addEventListener('click', () => UI.hide('shop'));
    const skb = document.getElementById('btn-skill');
    if (skb) {
      const go3 = e => { if (e) e.preventDefault(); this.audio.unlock(); this.voice.unlock(); this.useSkill(); };
      skb.addEventListener('touchstart', go3, { passive: false });
      skb.addEventListener('click', go3);
    }
    const mpb = document.getElementById('btn-map');
    if (mpb) {
      const go8 = e => { if (e) { e.preventDefault(); e.stopPropagation(); } this.audio.unlock();
        if (this.phase !== Phase.SURFACE && this.phase !== Phase.INTERIOR) { UI.toast('地図は街で開ける（地下からは帰還の陣で戻ろう）'); return; }
        this.guildUI.showMap(); };
      mpb.addEventListener('touchstart', go8, { passive: false });
      mpb.addEventListener('click', go8);
    }
    const swb = document.getElementById('btn-swap');
    if (swb) {
      const go7 = e => { if (e) { e.preventDefault(); e.stopPropagation(); } this.audio.unlock(); this.swapLeader(); };
      swb.addEventListener('touchstart', go7, { passive: false });
      swb.addEventListener('click', go7);
    }
    const chb = document.getElementById('btn-chain');
    if (chb) {
      const go6 = e => { if (e) { e.preventDefault(); e.stopPropagation(); } this.audio.unlock(); this.toggleChain(); };
      chb.addEventListener('touchstart', go6, { passive: false });
      chb.addEventListener('click', go6);
    }
    const sks = document.getElementById('btn-sksel');
    if (sks) {
      const go5 = e => { if (e) e.preventDefault(); this.audio.unlock(); this.cycleSkill(); };
      sks.addEventListener('touchstart', go5, { passive: false });
      sks.addEventListener('click', go5);
    }
    const tap = (id, fn) => {
      const el = document.getElementById(id);
      if (!el) return;
      const go = e => { if (e) { e.preventDefault(); e.stopPropagation(); } this.audio.unlock(); fn(); };
      el.addEventListener('touchstart', go, { passive: false });
      el.addEventListener('click', go);
    };
    tap('btn-weapon', () => this.toggleWeaponStrip());
    tap('btn-stance', () => this.cycleStance());
    tap('hud-obj-toggle', () => this.toggleObjective());
    const chg = document.getElementById('btn-charge');
    if (chg) {
      chg.addEventListener('touchstart', e => { this.input.charge = true; this.onAction(); e.preventDefault(); }, { passive: false });
      chg.addEventListener('touchend', () => { this.input.charge = false; });
    }
  }

  /* ── 武器の持ち替え ─────────────────────── */
  /** 持っている武器を種類ごとに（同じ種類は最も等級の高い物） */
  ownedWeapons() {
    const h = this.party.hero, best = {}, held = {};
    h.bag.forEach(id => {
      const g = GEAR[id];
      if (!g || g.slot !== 'weapon' || !this.canEquip(h, id).ok) return;
      const t = wtypeOf(id);
      if (h.gear.weapon === id) { best[t] = id; held[t] = true; return; }
      if (held[t]) return;
      if (!best[t] || GEAR[best[t]].rare < g.rare) best[t] = id;
    });
    return WEAPON_ORDER.filter(t => best[t]).map(t => ({ type: t, id: best[t] }));
  }
  equipWeapon(id) {
    const h = this.party.hero;
    if (!h.equip(id)) return;
    Party.save(this.party);
    this.applyStats();
    const W = WEAPONS[this.wtype];
    this.audio.sfx('good');
    UI.toast(W.name + '　' + GEAR[id].name + '　―　' + W.desc, 2200);
  }
  cycleWeapon(dir) {
    const list = this.ownedWeapons();
    if (list.length < 2) { UI.toast('他の武器を持っていません（鍛冶場で打ってもらえます）'); return; }
    let i = list.findIndex(w => w.type === this.wtype);
    i = (i + (dir || 1) + list.length) % list.length;
    this.equipWeapon(list[i].id);
  }
  toggleWeaponStrip(force) {
    const el = document.getElementById('wpn-strip');
    if (!el) return;
    const open = force != null ? force : el.hidden;
    if (!open) { el.hidden = true; return; }
    const list = this.ownedWeapons();
    el.innerHTML = list.map(w => {
      const W = WEAPONS[w.type], g = GEAR[w.id];
      return '<button class="wpn-it' + (w.type === this.wtype ? ' on' : '') + ' r' + g.rare + '" data-id="' + w.id + '">' +
        '<b>' + W.icon + '</b><span>' + W.name + '</span></button>';
    }).join('') || '<span class="wpn-none">武器がありません</span>';
    el.querySelectorAll('.wpn-it').forEach(b => {
      const go = e => { e.preventDefault(); e.stopPropagation(); this.equipWeapon(b.dataset.id); this.toggleWeaponStrip(false); };
      b.addEventListener('touchstart', go, { passive: false });
      b.addEventListener('click', go);
    });
    el.hidden = false;
  }
  cycleStance() {
    if (this.wtype !== 'gun') { UI.toast('構えは銃だけのものです'); return; }
    const i = STANCE_ORDER.indexOf(this.stance);
    this.stance = STANCE_ORDER[(i + 1) % STANCE_ORDER.length];
    this.player.setStance(this.stance);
    this.updateWeaponUI();
    const S = GUN_STANCES[this.stance];
    UI.toast('構え：' + S.name + ({ normal: '　― 狙いの定まった基本の構え', rapid: '　― 撃ち続けるほど速くなる', dual: '　― 左右の銃を交互に', hip: '　― 散るが、駆けながら撃てる' })[this.stance], 2000);
  }
  updateWeaponUI() {
    const W = WEAPONS[this.wtype] || WEAPONS.gun;
    const wb = document.getElementById('btn-weapon');
    if (wb) wb.innerHTML = '<b>' + W.icon + '</b>' + W.name;
    const sb = document.getElementById('btn-stance');
    if (sb) { sb.hidden = this.wtype !== 'gun'; sb.textContent = GUN_STANCES[this.stance].name; }
    const cb = document.getElementById('btn-charge');
    if (cb) cb.textContent = this.wtype === 'gun' ? '溜め' : (W.kind === 'melee' ? '大技' : '連撃');
  }
  toggleObjective() {
    const el = document.getElementById('hud-obj');
    if (el) el.classList.toggle('fold');
  }

  /** 決定操作（QTE・杭打ちなど） */
  onAction() {
    if (this.phase === Phase.SEAL && this.coffin.qte) {
      const r = this.coffin.tapQte();
      if (r === 'perfect') { this.audio.sfx('good'); UI.toast('会心'); }
      else if (r === 'good') { this.audio.sfx('good'); UI.toast('成功'); }
      else if (r === 'miss') { this.audio.sfx('bad'); UI.toast('しくじった'); }
    }
  }

  /* ── 陽の化身 ───────────────────────────── */
  /** 台詞集から喋らせる */
  line(key) {
    const L = LINES[key];
    if (!L) return;
    this.voice.say(null, L.who, { style: L.style, segments: L.segments });
  }

  invokeSolar() {
    if (this.phase === Phase.TITLE || this.phase === Phase.RESULT) return;
    if (!this.solar.ready) {
      if (this.solar.active) UI.toast('すでに陽の化身です');
      else UI.toast('陽の力が戻るまで あと' + Math.ceil(this.solar.cd) + '秒');
      this.audio.sfx('empty');
      return;
    }
    if (this.solar.invoke(this.sun, this.audio)) {
      UI.shout('太 陽 ！');
      this.line('solar');
      UI.toast('向日葵の妖精が現れ、天から陽が降りそそぐ', 3400);
      UI.sun(this.sun.value, this.sunLabel(), this.sunIcon());
    }
  }

  /** 鍵を使うか尋ねる */
  askUseKey() {
    if (!this.hasKey) { UI.toast('鍵を持っていません'); return; }
    if (!this._nearDoor) { UI.toast('大扉のそばで使ってください'); return; }
    const box = document.getElementById('talk');
    if (!box) { this.useKey(); return; }
    document.getElementById('talk-name').textContent = '大扉の鍵';
    document.getElementById('talk-role').textContent = '';
    document.getElementById('talk-txt').textContent = '鍵穴に差し込みますか。';
    const btns = document.getElementById('talk-btns');
    btns.innerHTML = '';
    const add = (label, fn, fill) => {
      const b = document.createElement('button');
      b.className = 'btn ' + (fill ? 'btn-fill' : 'btn-line');
      b.textContent = label;
      b.addEventListener('click', fn);
      btns.appendChild(b);
    };
    add('はい', () => { box.hidden = true; this.useKey(); }, true);
    add('いいえ', () => { box.hidden = true; });
    box.hidden = false;
  }

  /** 鍵で大扉を開ける */
  useKey() {
    const gd = this.world.grandDoor;
    if (!gd || gd.open) { UI.toast('もう開いています'); return; }
    if (!this.hasKey) { UI.toast('鍵を持っていません'); return; }
    if (!this._nearDoor) { UI.toast('大扉のそばで使ってください'); return; }
    if (this.world.openGrandDoor()) {
      this.hasKey = false;
      const kb = document.getElementById('btn-key'); if (kb) kb.hidden = true;
      this.audio.sfx('phase');
      this.particles.emit(new THREE.Vector3(gd.x, 3, gd.z), 60,
        { color: [1, 0.85, 0.5], size: 4.4, up: 2.6 });
      UI.toast('鍵が回った。大扉が軋みながら開いてゆく……', 4200);
      this.voice.say(null, 'hero', { segments: [{ t: '開いた……', p: 1.0, r: 0.95, gap: 240 }, { t: '行くぞ、日和！', p: 1.1, r: 1.1 }] });
      const st = this.world.bossStand;
      if (st) { (this.boss.powerK = this.bossPowerK(), this.boss.setFloor(this.floor)); this.boss.spawn(st.clone()); this.boss.alive = false; this.boss.group.visible = true; }
    }
  }

  /* ── 街 ───────────────────────────────── */
  doTalk() {
    const n = this._nearNpc;
    if (!n) return;
    const r = talkTo(n);
    if (!r) return;
    this.talking = n;
    const box = document.getElementById('talk');
    document.getElementById('talk-name').textContent = r.name;
    document.getElementById('talk-role').textContent = r.role;
    document.getElementById('talk-txt').textContent = r.text;
    const btns = document.getElementById('talk-btns');
    btns.innerHTML = '';
    const add = (label, fn, fill) => {
      const b = document.createElement('button');
      b.className = 'btn ' + (fill ? 'btn-fill' : 'btn-line');
      b.textContent = label;
      b.addEventListener('click', fn);
      btns.appendChild(b);
    };
    if (r.kind === 'shop') add('品を見る', () => { this.closeTalk(); this.openShop('shop'); }, true);
    if (r.kind === 'inn') add('休む（20陽貨）', () => this.restAtInn(), true);
    if (r.kind === 'smith') {
      add('武器を打つ', () => { this.closeTalk(); this.openShop('smith'); }, true);
      add('銃を磨く（30陽貨）', () => this.polishGun());
    }
    if (r.kind === 'guild') {
      add('依頼・仲間・編成', () => { this.closeTalk(); this.guildUI.show('quest'); }, true);
      add('交流・住まい', () => { this.closeTalk(); this.guildUI.show('bond'); });
    }
    if (r.kind === 'recruit') add('仲間に誘う（ギルドで）', () => { this.closeTalk(); this.guildUI.show('recruit'); }, true);
    if (r.kind === 'spouse' && n.def.charId) { this.guild.addBond(n.def.charId, 1); }
    add('もう少し話す', () => this.doTalk());
    add('離れる', () => this.closeTalk());
    box.hidden = false;
    // 人ごとに声の質（声の種類・高さ・速さ）を変える（audio.js の VOICE_PROFILE）
    this.voice.say(r.text.slice(0, 40), n.def.charId || n.def.id);
  }
  closeTalk() {
    this.talking = null;
    const box = document.getElementById('talk');
    if (box) box.hidden = true;
    this.voice.stop();
  }
  restAtInn() {
    if (this.coin < 20) { UI.toast('陽貨が足りません（' + this.coin + '／20）'); return; }
    this.coin -= 20;
    { const born = this.guild.nextDay(); if (born) setTimeout(() => this.announceChild(born), 1200); }
    this.player.hp = this.player.maxHp;
    this.player.guard = this.player.guardMax;
    this.heroMp = this.party.hero.maxMp;
    this.miko.mp = this.miko.maxMp;
    this.miko.healCd = 0; this.miko.stagger = 0;
    UI.hp(this.player.hp, this.player.maxHp, this.player.guard, this.player.guardMax);
    this.audio.sfx('refill');
    UI.toast('よく休んだ。心も霊力も満ちた');
    this.closeTalk();
  }
  polishGun() {
    if (this.coin < 30) { UI.toast('陽貨が足りません（' + this.coin + '／30）'); return; }
    this.coin -= 30;
    this.party.hero.pick('w1');
    Party.save(this.party);
    UI.toast('鉄爺が銃を磨いてくれた（磨かれた銃身 を得た）', 3200);
    this.audio.sfx('good');
    this.closeTalk();
  }
  /**
   * 店を開く。
   * 'shop' 道具屋：護符と日和の装束・道具／'smith' 鍛冶：十四の武器と防具
   */
  openShop(kind) {
    kind = kind || this._shopKind || 'shop';
    this._shopKind = kind;
    const el = document.getElementById('shop-list');
    if (!el) return;
    const ttl = document.querySelector('#shop h2');
    if (ttl) ttl.textContent = kind === 'smith' ? '鍛冶場 ― 武器を打つ' : '道具屋';
    const stock = kind === 'smith'
      ? Object.keys(GEAR).filter(id => GEAR[id].wtype && GEAR[id].rare <= 1).concat(['w1', 'w2', 'a1', 'a2', 'a3'])
      : ['t1', 't2', 't3', 'mw1', 'mw2', 'ma1', 'ma2', 'mt1', 'mt2', 'mw3', 'ma3'];
    const price = (g) => (g.rare + 1) * 60 + (g.rare >= 3 ? 200 : 0);
    document.getElementById('shop-coin').textContent = this.coin;
    // 種類ごとに見出しを立てて並べる
    const grp = id => { const g = GEAR[id]; if (!g) return '〜'; if (g.who === 'miko') return '日和の装備'; if (g.slot === 'weapon') return WEAPONS[wtypeOf(id)].icon + '　' + WEAPONS[wtypeOf(id)].name; return ({ armor: '防具', charm: '飾り' })[g.slot] || '道具'; };
    const order = id => { const g = GEAR[id]; if (!g) return 999; if (g.slot === 'weapon' && g.who !== 'miko') return WEAPON_ORDER.indexOf(wtypeOf(id)); return 100 + (g.who === 'miko' ? 10 : 0) + ['weapon', 'armor', 'charm'].indexOf(g.slot); };
    stock.sort((a, b) => order(a) - order(b) || (GEAR[a] ? GEAR[a].rare : 0) - (GEAR[b] ? GEAR[b].rare : 0));
    let lastG = null;
    el.innerHTML = stock.map(id => {
      const g = GEAR[id];
      if (!g) return '';
      const gh = grp(id), head = gh !== lastG ? '<div class="sh-grp">' + gh + '</div>' : '';
      lastG = gh;
      const who = (g.who || 'hero');
      const owner = this.party[who];
      const have = owner.bag.indexOf(id) >= 0;
      const mods = Object.keys(g.mods).filter(k => g.mods[k]).map(k => k + '+' + g.mods[k]).join(' ');
      const tag = g.wtype ? '〔' + WEAPONS[g.wtype].name + '〕' : (who === 'miko' ? '〔日和〕' : '');
      return head + '<div class="sh-row"><span class="sh-nm">' + tag + g.name + '<span class="sh-md">' + mods + '</span></span>' +
        '<span class="sh-pr">' + price(g) + '</span>' +
        (have ? '<span class="sh-md">所持</span>'
              : '<button class="sh-bt" data-id="' + id + '"' + (this.coin >= price(g) ? '' : ' disabled') + '>買う</button>') +
        '</div>';
    }).join('');
    el.querySelectorAll('.sh-bt').forEach(b => {
      b.addEventListener('click', () => {
        const id = b.dataset.id, g = GEAR[id];
        const pr = price(g);
        if (this.coin < pr) return;
        this.coin -= pr;
        this.party[g.who || 'hero'].pick(id);
        Party.save(this.party);
        this.saveProgress();
        this.audio.sfx('good');
        UI.toast(g.name + ' を手に入れた' + (g.wtype ? '（武器の持ち替えボタン、または陣中帳で装備）' : (g.who === 'miko' ? '（陣中帳の巫女の頁で装備）' : '')), 3000);
        this.openShop(kind);
      });
    });
    UI.show('shop');
  }

  /* ── 家の中 ───────────────────────────── */
  fade(ms) {
    const f = document.getElementById('fade');
    if (!f) return Promise.resolve();
    f.hidden = false;
    f.classList.add('on');
    return new Promise(r => setTimeout(r, ms || 320));
  }
  unfade() {
    const f = document.getElementById('fade');
    if (!f) return;
    f.classList.remove('on');
    setTimeout(() => { if (!f.classList.contains('on')) f.hidden = true; }, 400);
  }
  async enterInterior(door) {
    if (this._entering) return;
    this._entering = true;
    await this.fade(320);
    this._door = door;
    this._outCol = this.world.colliders;
    const G = this.guild;
    this.interior.build(door.kind, door.variant, {
      locals: this.localsOf(G.town),
      spouses: G.spouses.map(id => CHAR[id]).filter(Boolean),
      children: G.children.map(ch => Object.assign({}, ch, { hair: (CHAR[ch.mother] && CHAR[ch.mother].tint && CHAR[ch.mother].tint.hair) || 0x2a1a14 }))
    });
    this.world.colliders = this.interior.colliders;
    this.phase = Phase.INTERIOR;
    if (this.motes) this.motes.set(null);
    const sp = this.interior.spawn;
    this.player.pos.copy(sp); this.player.vel.set(0, 0, 0);
    this.player.aim.set(0, 0, -1);
    this.miko.pos.set(sp.x + 1.4, 0, sp.z + 0.6);
    this.enemies.clear(); this.bullets.clear(); this.hostile.clear();
    this.town.group.visible = false;
    this.pile.group.visible = false;
    this.sunLight.intensity = 0.25;
    this.ambient.intensity = 1.2;
    this.hemi.intensity = 1.3;
    this.gfx.scene.background.setHex(0x120c08);
    this.gfx.scene.fog.color.setHex(0x120c08);
    this.gfx.scene.fog.density = 0.012;
    this.gfx.rescanLights();
    this._snapCam = true;
    this.camDist = 12.5; this.camYaw = 0; this.camPitch = Math.max(this.camPitch, 0.85);
    this.audio.startBGM(this.interior.def.bgm);
    UI.objective(this.interior.def.name + '　―　南の暖簾から外へ');
    UI.toast(this.interior.def.name, 1800);
    this.unfade();
    this._entering = false;
  }
  async exitInterior() {
    if (this._entering) return;
    this._entering = true;
    await this.fade(320);
    const d = this._door;
    this.world.colliders = this._outCol || this.world.colliders;
    this.interior.clear();
    this.phase = Phase.SURFACE;
    this.town.group.visible = true;
    this.pile.group.visible = true;
    this.player.pos.set(d.x, 0, d.outZ); this.player.vel.set(0, 0, 0);
    this.player.aim.set(0, 0, 1);
    this.miko.pos.set(d.x + 1.4, 0, d.outZ + 0.8);
    this.surfaceLights();
    this.gfx.rescanLights();
    this._snapCam = true;
    this.camDist = 16.5;
    this._inSanct = null;
    this.audio.startBGM('surface');
    this._doorCool = 1.2;
    this.unfade();
    this._entering = false;
  }
  surfaceLights() {
    const T = (this.region && this.region.theme) || {};
    const skyC = T.sky || 0xa8bcd4;
    const dark = ['demon', 'stars'].indexOf(T.props) >= 0;
    this.sunLight.intensity = dark ? 1.6 : 3.0;
    this.ambient.intensity = dark ? 1.1 : 1.5;
    this.hemi.intensity = dark ? 1.3 : 1.1;
    this.hemi.color.setHex(dark ? 0x8a90c0 : 0xa8bcd8); this.hemi.groundColor.setHex(T.props === 'demon' ? 0x5a2020 : 0x5a5348);
    if (T.props === 'demon') this.sunLight.color.setHex(0xff9a8a); else this.sunLight.color.setHex(0xffffff);
    // 空と遠くの霞（地域ごと）
    this.gfx.scene.fog.density = T.fog || 0.0035;
    this.gfx.scene.background.setHex(skyC);
    this.gfx.scene.fog.color.setHex(dark ? 0x1a1426 : skyC);
    this.gfx.scene.environmentIntensity = dark ? 0.35 : 0.55;
    if (this.motes) {
      // アニメ調：日差しは暖かく強く、影は青く澄ませる。遠くは空の地平の色へ溶かす
      const P = skyPalette(T);
      this.motes.set(T.props || 'meadow');
      this._sunOff.copy(SUN);          // 軒の影が壁を覆わない高さから射す
      this.sunLight.color.setHex(T.props === 'demon' ? 0xff8a80 : dark ? 0xc8d4ff : T.props === 'desert' ? 0xffe0b0 : 0xffecd0);
      this.sunLight.intensity = dark ? 2.0 : 2.9;
      this.ambient.color.setHex(dark ? 0x8a90d8 : 0x8fb0f0); this.ambient.intensity = dark ? 1.3 : 1.15;
      this.hemi.color.setHex(dark ? 0x8a90c0 : 0xb8dcff); this.hemi.intensity = 1.25;
      this.gfx.scene.background.copy(P.hor); this.gfx.scene.fog.color.copy(dark ? P.mid : P.hor);
      this.gfx.scene.environmentIntensity = 0.35;
    }
  }

  /* ── 技 ───────────────────────────────── */
  useSkill() {
    if (this.phase === Phase.TITLE || this.phase === Phase.RESULT) return;
    const h = this.party.hero;
    const list = h.activeSkills();
    if (!list.length) { UI.toast('使える技がありません（陣中帳の「技」で覚えます）'); return; }
    const id = list[(this._skillSel || 0) % list.length];
    const sk = SKILLS[id];
    const cost = this.skillCost(sk);
    const now = performance.now() / 1000;
    if ((this.skillCd[id] || 0) > now) {
      UI.toast(sk.name + '　あと' + Math.ceil(this.skillCd[id] - now) + '秒'); this.audio.sfx('empty'); return;
    }
    if (this.heroMp < cost) { UI.toast('霊力が足りない（' + Math.floor(this.heroMp) + '／' + cost + '）'); this.audio.sfx('empty'); return; }
    this.heroMp -= cost;
    this.skillCd[id] = now + sk.cd;
    this.castSkill(sk);
    UI.shout(sk.name);
    this.audio.sfx('beam');
  }

  /** 技と斬撃の色：伝説の得物の光 → 操作する者の差し色 */
  fxColor() {
    const lw = this.lg && this.lg.w; if (lw && lw.glow) return lw.glow;
    const t = charOf(this.party.leader).tint; if (!t) return 0xffc860;
    if (this._fxC && this._fxC.id === this.party.leader) return this._fxC.hex;
    const c = new THREE.Color(t.accent || 0xffc860), h = {}; c.getHSL(h); c.setHSL(h.h, Math.min(1, h.s * 1.2 + 0.1), Math.max(0.62, h.l));
    this._fxC = { id: this.party.leader, hex: c.getHex() };
    return this._fxC.hex;
  }
  /** 手応え：画面の揺れと、ほんの一瞬の間（動きを減らす設定では揺らさない） */
  impact(shake, stop) {
    if (this._calm == null) this._calm = !!(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches);
    if (!this._calm) this._shake = Math.min(0.6, Math.max(this._shake || 0, shake));
    this._stop = Math.max(this._stop || 0, stop || 0);
  }

  /** 技の消費：霊力の器より大きい技でも必ず撃てるよう、器の9割を上限にする */
  skillCost(sk) { return Math.min(sk.cost, Math.floor(this.party.hero.maxMp * 0.9)); }

  /* ── 伝説の装備の力 ───────────────────── */
  critRateOf() {
    const h = this.party.hero, lg = this.lg || {};
    return Math.min(0.9, h.critRate + (lg.w && lg.w.ab === 'crit' ? 0.25 : 0) + (lg.c && lg.c.ab === 'fury' ? 0.2 : 0));
  }
  critMulOf() {
    const h = this.party.hero, lg = this.lg || {};
    return h.critMul + (lg.w && lg.w.ab === 'crit' ? 0.5 : 0) + (lg.c && lg.c.ab === 'fury' ? 0.8 : 0);
  }
  fortuneK() { return this.lg && this.lg.c && this.lg.c.ab === 'fortune' ? 1.6 : 1; }
  /** 弾に伝説の力を持たせる（追う・当たった時の働き） */
  legendShot(bo) {
    const lw = this.lg && this.lg.w;
    if (!lw) return bo;
    if (lw.ab === 'homing') { bo.homing = Math.max(bo.homing || 0, 4); bo.pierce = true; }
    bo.onHit = this._lgHit || (this._lgHit = (e, b) => this.legendHit(e, b.dmg));
    return bo;
  }
  _lgColor() { const c = new THREE.Color((this.lg && this.lg.w && this.lg.w.glow) || 0xffd24a); return [c.r, c.g, c.b]; }
  /** 範囲に傷を与える（伝説の力の共通口） */
  _area(x, z, r, dmg, col) {
    let n = 0;
    for (const e of this.enemies.list) {
      if (e.dead) continue;
      if (Math.hypot(e.p.x - x, e.p.z - z) < r + (e.r || 0.5)) { this.enemies._damage(e, dmg, this._onKill); n++; }
    }
    if (this.phase === Phase.BOSS && this.boss.alive && Math.hypot(this.boss.p.x - x, this.boss.p.z - z) < r + this.boss.hitR) {
      this.boss.takeHit(dmg, false); UI.bossBar(this.boss.hp / this.boss.maxHp);
      if (this.boss.hp <= 0) this.onBossDead();
    }
    this.particles.emit(new THREE.Vector3(x, 0.6, z), 8, { color: col.map(v => v * 0.7), size: 1.8, up: 1.0, spread: r * 1.2 });
    return n;
  }
  /** 当たった敵に伝説の武器の力を働かせる */
  legendHit(e, dmg) {
    const lw = this.lg && this.lg.w;
    if (!lw || !e) return;
    const t = performance.now() / 1000, col = this._lgColor();
    switch (lw.ab) {
      case 'sun': case 'burst': {
        if ((this._burstT || 0) > t) break;
        this._burstT = t + 0.12;
        this._area(e.p.x, e.p.z, 2.6, dmg * 0.5, col);
        this.slash.ring(new THREE.Vector3(e.p.x, 0, e.p.z), 2.6, lw.glow || 0xffd24a);
        break;
      }
      case 'chain': {
        const done = new Set([e]);
        let src = e;
        for (let k = 0; k < 2; k++) {
          let best = null, bd = 49;
          for (const o of this.enemies.list) {
            if (o.dead || done.has(o)) continue;
            const d2 = (o.p.x - src.p.x) ** 2 + (o.p.z - src.p.z) ** 2;
            if (d2 < bd) { bd = d2; best = o; }
          }
          if (!best) break;
          done.add(best);
          for (let q = 1; q <= 6; q++) {
            const f = q / 7;
            this.particles.emit(new THREE.Vector3(src.p.x + (best.p.x - src.p.x) * f, 1.2 + Math.sin(q * 2.3) * 0.25, src.p.z + (best.p.z - src.p.z) * f), 1, { color: col.map(v => v * 0.8), size: 1.5, up: 0.2, spread: 0.2, life: 0.3, yOff: 0 });
          }
          this.enemies._damage(best, dmg * 0.5, this._onKill, { stun: 0.4 });
          src = best;
        }
        break;
      }
      case 'freeze':
        e.stagger = Math.max(e.stagger || 0, 1.4);
        this.particles.emit(new THREE.Vector3(e.p.x, 1, e.p.z), 4, { color: col.map(v => v * 0.7), size: 1.8, up: 0.6 });
        break;
      case 'vamp':
        if (Math.random() < 0.14 && (this._vampT || 0) < t && this.player.hp < this.player.maxHp) {
          this._vampT = t + 5;
          this.player.heal(1);
          UI.hp(this.player.hp, this.player.maxHp, this.player.guard, this.player.guardMax);
          UI.toast('生命を吸った（心＋1）', 1200);
          this.particles.emit(this.player.pos, 12, { color: [1, 0.3, 0.3], size: 2.6, up: 1.4 });
        }
        break;
    }
  }
  /** 傷を受けた時（防具・護符の力） */
  legendHurt(res) {
    const lg = this.lg || {}, P = this.player, h = this.party.hero;
    if (res === 'evade') return;
    if (lg.a && lg.a.ab === 'thorns') {
      this._area(P.pos.x, P.pos.z, 4.5, 3 * h.atkMul, [0.75, 0.5, 1]);
      this.slash.ring(P.pos, 4.5, 0xb07aff);
    }
    if (lg.c && lg.c.ab === 'reflect') {
      for (let i = 0; i < 12; i++) {
        const a = i / 12 * Math.PI * 2;
        this.bullets.fire(new THREE.Vector3(P.pos.x, 1.2, P.pos.z), new THREE.Vector3(Math.sin(a), 0, Math.cos(a)), { speed: 26, life: 0.9, dmg: 1.5 * h.atkMul, r: 0.3 });
      }
    }
  }
  /** 時が経つと働く力（防具・日和） */
  legendTick(dt) {
    const lg = this.lg || {}, P = this.player;
    if (lg.a && lg.a.ab === 'regen') {
      this._regenT = (this._regenT || 0) + dt;
      if (this._regenT > 15) { this._regenT = 0; if (P.hp < P.maxHp) { P.heal(1); UI.hp(P.hp, P.maxHp, P.guard, P.guardMax); this.particles.emit(P.pos, 14, { color: [1, 0.85, 0.4], size: 2.6, up: 1.6 }); } }
    }
    if (lg.a && lg.a.ab === 'aegis') {
      this._aegisT = (this._aegisT || 0) + dt;
      if (this._aegisT > 20) { this._aegisT = 0; P.wardT = Math.max(P.wardT || 0, 5); P.wardCut = Math.max(P.wardCut || 0, 0.5); UI.toast('鱗の守り（5秒・被ダメ半減）', 1400); this.particles.emit(P.pos, 16, { color: [0.4, 1, 0.6], size: 3, up: 1.4 }); }
    }
    if (lg.ma && lg.ma.ab === 'steadfast' && this.miko) this.miko.stagger = 0;
  }

  /** 主人公の攻めの強さ（会心込み）から、主の体力の倍率を決める。強くなっても一方的にならないように */
  bossPowerK() {
    const h = this.party.hero;
    const dps = (h.atkMul || 1) * (1 + (h.critRate || 0) * ((h.critMul || 1.8) - 1));
    return Math.max(1, Math.sqrt(dps / 1.6));
  }

  /** 棺の鎖を掛ける／外す */
  canChain() { return this.phase === Phase.CARRY || (this.phase === Phase.PILE && this.pile.step === Step.WAIT); }
  toggleChain() {
    if (!this.canChain()) return;
    const P = this.player;
    if (this.coffin.chained) { this.coffin.release(); P.pushing = false; this.audio.sfx('empty'); UI.toast('鎖を外した'); return; }
    if (this.coffin.grab(P.pos.x, P.pos.z)) { this.audio.sfx('seal'); UI.toast('鎖を掛けた。歩けば棺が付いてくる（撃つこともできる）'); }
    else UI.toast('棺に近づいてから鎖を掛けよ');
  }
  /** 鎖ボタンの表示（運ぶ場面だけ・近いか掛けている時に目立たせる） */
  updateChainUI() {
    const b = document.getElementById('btn-chain');
    if (!b) return;
    const show = this.canChain();
    const on = !!this.coffin.chained;
    const near = show && Math.hypot(this.player.pos.x - this.coffin.p.x, this.player.pos.z - this.coffin.p.z) < 3.6;
    const k = (show ? 1 : 0) + (on ? 2 : 0) + (near ? 4 : 0);
    if (k === this._chainKey) return;
    this._chainKey = k;
    b.hidden = !show;
    b.classList.toggle('on', on);
    b.textContent = on ? '鎖を外す' : (near ? '鎖を掛ける' : '棺へ近づく');
  }

  /** 使う技を順に切り替える */
  cycleSkill() {
    const list = this.party.hero.activeSkills();
    if (list.length < 2) { if (list.length) UI.toast(SKILLS[list[0]].name + '（覚えている技は1つ）'); return; }
    this._skillSel = ((this._skillSel || 0) + 1) % list.length;
    const sk = SKILLS[list[this._skillSel]];
    UI.toast('技：' + sk.name + '　霊力' + this.skillCost(sk) + '・' + sk.cd + '秒');
    this.audio.sfx('good');
  }

  /** 技の中身 */
  castSkill(sk) {
    const P = this.player, e = sk.effect || {};
    const from = P.muzzleWorld();
    // 高さの違う敵（コウモリ）にも当たるよう、狙いをわずかに寄せる
    let dir = P.aim;
    const help = this.enemies.assistAim ? this.enemies.assistAim(from, P.aim, 0.20) : null;
    if (help) dir = new THREE.Vector3(help.x, help.y, help.z);
    const h = this.party.hero;
    const dmg = 4 * h.matkMul * (this.solar.active ? SOLAR_DMG_MUL : 1);
    // 技の見せ場：足元の陣と閃き。効き目ごとに形を足す
    const fc = this.fxColor(), yaw = Math.atan2(P.aim.x, P.aim.z);
    this.slash.circle(P.pos, 2.6, fc, 0.9);
    this.slash.burst(P.pos.x, 1.3, P.pos.z, 2.4, fc, 0.35);
    this.impact(0.14, 0);
    if (e.shotgun) {
      for (let i = 0; i < e.shotgun; i++) {
        const a = (i - (e.shotgun - 1) / 2) * 0.16;
        const d = P.aim.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), a);
        this.bullets.fire(from, d, { speed: 32, life: 1.0, dmg: dmg * 0.6, r: 0.24 });
      }
    } else if (e.lance) {
      this.bullets.fire(from, P.aim, { speed: 60, life: 1.6, pierce: true, dmg: dmg * 3.2, r: 0.8 });
      this.particles.emit(from, 26, { color: [1, 0.95, 0.7], size: 4.4, up: 0.6 });
      this.slash.line(P.pos, yaw, 18, 2.6, fc); this.impact(0.3, 0.05);
    } else if (e.slash || e.nova) {
      const r = e.slash || e.nova;
      this.enemies.burnNear(P.pos.x, P.pos.z, r, this._onKill);
      this.particles.emit(P.pos, 24, { color: [1, 0.9, 0.5], size: 3.6, up: 2.2, yOff: 0.8 });
      this.slash.arc(P.pos, yaw, r, Math.PI, fc, false, 1.0); this.slash.arc(P.pos, yaw + Math.PI, r * 0.85, Math.PI, fc, true, 1.4);
      this.slash.ring(P.pos, r * 1.1, fc); if (e.nova) this.slash.pillar(P.pos, r * 0.45, 7, fc, 0.7);
      this.impact(0.34, 0.06);
    } else if (e.orb) {
      this.bullets.fire(from, P.aim, { speed: 20, life: 2.4, dmg: dmg * 1.4, r: 0.5 });
    } else if (e.rush || e.blink) {
      P.pos.addScaledVector(P.aim, e.blink ? 8 : 5.5);
      this.world.resolve(P.pos, P.radius);
      this.enemies.burnNear(P.pos.x, P.pos.z, 3.4, this._onKill);
      P.invuln = Math.max(P.invuln, 0.5);
      this.particles.emit(P.pos, 20, { color: [1, 0.85, 0.4], size: 3.4, up: 1.6 });
      this.slash.line(new THREE.Vector3(P.pos.x - P.aim.x * 5.5, 0, P.pos.z - P.aim.z * 5.5), yaw, 6.5, 2.2, fc); this.slash.ring(P.pos, 3.4, fc); this.impact(0.26, 0.04);
    } else if (e.shield) {
      P.wardT = e.shield; P.wardCut = 0.5; this.slash.pillar(P.pos, 1.5, 4, fc, 1.0);
      this.particles.emit(P.pos, 18, { color: [1, 0.95, 0.75], size: 3, up: 1.4 });
    } else if (e.rally) {
      P.wardT = 8; P.wardCut = 0.4; this.slash.pillar(P.pos, 1.6, 6, fc, 1.1); this.slash.pillar(this.miko.pos, 1.3, 6, 0xffd0e8, 1.1);
      this.miko.mp = this.miko.maxMp;
      this.miko.stagger = 0;
      UI.toast(charOf(this.party.companion).name + 'の霊力が満ちた');
    } else if (e.decoy) {
      this.enemies.pushAway(P.pos.x, P.pos.z, 7, 2.2);
      P.invuln = Math.max(P.invuln, 1.2);
    } else if (e.pillar) {
      const t = P.pos.clone().addScaledVector(P.aim, 6);
      this.enemies.burnNear(t.x, t.z, 5, this._onKill);
      this.particles.emit(t, 40, { color: [1, 0.98, 0.85], size: 5, up: -4, yOff: 9, life: 1.4 });
      this.slash.circle(t, 5, fc, 1.1); this.slash.pillar(t, 2.6, 16, fc, 1.0); this.slash.pillar(t, 1.3, 20, 0xffffff, 0.7); this.slash.ring(t, 6, fc); this.impact(0.5, 0.08);
    }
  }

  /* ── 仲間と操作の切り替え ───────────────── */
  toast(t, ms) { UI.toast(t, ms); }
  shout(t) { UI.shout(t); }
  saveParty() { Party.save(this.party); }
  get region() { return REGION[(this.guild && this.guild.town) || 'hinomori'] || REGION.hinomori; }
  /** その街で誘える者（まだ仲間でない者） */
  localsOf(town) { return CHARACTERS.filter(c => !c.start && c.town === town && !this.party.has(c.id)); }
  /** 旅：歩く・乗り物・転移陣で別の街へ */
  async travelTo(id, mode) {
    const r = REGION[id];
    if (!r) return;
    const from = REGION[this.guild.town];
    let born = null;
    if (!this.travelFx) this.travelFx = new TravelFx();
    // 地図の上を旅する演出。到着の輪が広がる間に、街を入れ替える
    await this.travelFx.play(from, r, mode, async () => {
      this.guild.town = id;
      if (this.guild.visited.indexOf(id) < 0) this.guild.visited.push(id);
      born = this.guild.nextDay();
      this.guild.save();
      this.enterSurface();
    });
    UI.toast(r.name + '　―　' + r.desc, 4200);
    if (born) this.announceChild(born);
  }
  announceChild(ch) {
    const m = charOf(ch.mother);
    UI.shout((ch.g === 'f' ? '娘' : '息子') + '　' + ch.name + '　誕 生');
    UI.toast(m.name + 'との間に、' + (ch.g === 'f' ? '娘' : '息子') + 'の' + ch.name + 'が生まれた。我が家で待っている', 5000);
    this.audio.sfx('purify');
  }

  /** 左上の仲間の札：先頭（操作）と供の名前・体力・霊力 */
  updatePartyHud() {
    const el = document.getElementById('hud-party');
    if (!el) return;
    const L = charOf(this.party.leader), C = charOf(this.party.companion), P = this.player, M = this.miko;
    const hp = P.maxHp ? ((P.hp - 1) + (P.guardMax ? P.guard / P.guardMax : 1)) / P.maxHp : 0;
    const mp = this.party.hero.maxMp ? this.heroMp / this.party.hero.maxMp : 0;
    const cm = M.maxMp ? M.mp / M.maxMp : 0;
    const key = L.id + C.id + Math.round(hp * 50) + '|' + Math.round(mp * 30) + '|' + Math.round(cm * 20) + '|' + (M.stagger > 0 ? 1 : 0) + P.hp;
    if (key === this._phKey) return;
    this._phKey = key;
    const face = (c, big) => { const t = c.tint || { hair: c.id === 'hiyori' ? 0x14101a : 0x2a2a34, top: c.id === 'hiyori' ? 0xb3202c : 0x1e2230 };
      return '<div class="hp-face' + (big ? ' big' : '') + '" style="--h:#' + (t.hair >>> 0).toString(16).padStart(6, '0') + ';--c:#' + (t.top >>> 0).toString(16).padStart(6, '0') + '"><b>' + (c.short || c.name[0]) + '</b></div>'; };
    el.innerHTML = '<div class="hp-card lead">' + face(L, true) + '<div class="hp-bars"><div class="hp-nm">' + L.name + '<span>' + P.hp + '/' + P.maxHp + '</span></div>' +
      '<div class="hp-b hp"><i style="width:' + Math.max(0, Math.min(1, hp)) * 100 + '%"></i></div><div class="hp-b mp"><i style="width:' + Math.max(0, Math.min(1, mp)) * 100 + '%"></i></div></div></div>' +
      '<div class="hp-card comp' + (M.stagger > 0 ? ' down' : '') + '">' + face(C) + '<div class="hp-bars"><div class="hp-nm">' + C.name + '</div><div class="hp-b mp"><i style="width:' + Math.max(0, Math.min(1, cm)) * 100 + '%"></i></div></div></div>';
  }

  /** 仲間それぞれに、その人の得物と身の回りの品を持たせる */
  outfitMembers() {
    const P = this.party;
    Object.keys(P.members).forEach(id => {
      const c = P.members[id], d = charOf(id);
      const heal = d.role === 'healer';
      const want = [d.weapon || (heal ? 'mw0' : 'w0'), heal ? 'ma0' : 'a0', heal ? 'mt0' : 't0'];
      want.forEach(gid => {
        if (!GEAR[gid]) return;
        c.pick(gid);
        const sl = GEAR[gid].slot;
        if (!c.gear[sl] || !this.canEquip(c, c.gear[sl]).ok) {
          // 使えない物を持っていたら、持ち物の中から使える物に持ち替える
          const alt = this.canEquip(c, gid).ok ? gid : c.bag.find(x => GEAR[x] && GEAR[x].slot === sl && this.canEquip(c, x).ok);
          if (alt) c.gear[sl] = alt;
        }
      });
    });
  }
  /** その人がその品を使えるか（職・冒険者の等級・巫女の品） */
  canEquip(c, gid) {
    const g = GEAR[gid];
    if (!g || !c) return { ok: false, why: '無い品' };
    const d = charOf(c.id || 'sun');
    const heal = d.role === 'healer';
    if (g.who === 'miko' && !heal) return { ok: false, why: '癒し手だけが使える' };
    if (g.slot === 'weapon') {
      if (g.who !== 'miko') {
        const t = wtypeOf(gid), job = JOBS[c.job];
        if (job && job.arms && job.arms.indexOf(t) < 0) return { ok: false, why: (job.name || '') + 'は' + (WEAPONS[t] ? WEAPONS[t].name : t) + 'を扱えない' };
      }
      const need = RANK_FOR_RARE[g.rare || 0] || 'D';
      if (rankIndex(this.guildRank()) < rankIndex(need)) return { ok: false, why: '冒険者' + RANK_NAME[need] + '級から' };
    }
    return { ok: true, why: '' };
  }
  /** いまの冒険者の等級 */
  guildRank() { return (this.guild && this.guild.rank) || 'D'; }

  /** 操作する者（先頭）と供の模型・役どころを整える */
  async loadPartyModels() {
    const P = this.party, L = charOf(P.leader), C = charOf(P.companion);
    const seq = (this._loadSeq = (this._loadSeq || 0) + 1);
    this._rigs = this._rigs || {};
    this._rigP = this._rigP || {};
    // 同じ人の模型を二重に読まない（読み込み中なら、その終わりを待つ）
    const get = (d) => {
      if (this._rigs[d.id] !== undefined) return Promise.resolve(this._rigs[d.id]);
      if (!this._rigP[d.id]) {
        this._rigP[d.id] = loadCharacterRig(d, d.g === 'm' ? 1.8 : 1.6)
          .catch(e => { console.error(e); UI.toast(d.name + 'の模型を読めませんでした', 3000); return null; })
          .then(rig => {
            delete this._rigP[d.id];
            // 読み終えた時には編成から外れていた人の模型は、持たずに捨てる
            const P2 = this.party;
            if (rig && d.id !== P2.leader && d.id !== P2.companion) { this._disposeRig(rig); return null; }
            this._rigs[d.id] = rig; return rig;
          });
      }
      return this._rigP[d.id];
    };
    // 時間がかかる時だけ、整えている途中だと知らせる
    const slow = setTimeout(() => { if (seq === this._loadSeq) UI.toast(L.name + 'と' + C.name + 'の姿を整えています…', 2400); }, 700);
    let rl, rc;
    try { [rl, rc] = await Promise.all([get(L), get(C)]); } finally { clearTimeout(slow); }
    // 待つ間に編成がまた変わっていたら、ここでは付け替えない（後の呼び出しに任せる）
    if (seq !== this._loadSeq) return;
    // 同じ模型を二人で取り合わないよう、いったん外してから付け直す
    this.player.useAvatar(null); this.miko.useAvatar(null);
    this.player.female = L.g !== 'm';
    this.player.useAvatar(rl);
    this.miko.useAvatar(rc);
    this.applyStats();
    // 使わなくなった模型は捨てる（記憶を空ける）
    Object.keys(this._rigs).forEach(id => { if (id !== L.id && id !== C.id && this._rigs[id]) { this._disposeRig(this._rigs[id]); delete this._rigs[id]; } });
    if (this.gfx) this.gfx.rescanLights();
  }
  _disposeRig(rig) {
    const live = Object.values(this._rigs || {}).filter(r => r && r !== rig);
    releaseRig(rig, live);
  }
  /** 操作する者と供を入れ替える（日和で戦う等） */
  async swapLeader() {
    if (this.phase === Phase.TITLE || this.phase === Phase.RESULT || this._swapping) return;
    this._swapping = true;
    try {
      const P = this.party;
      [P.leader, P.companion] = [P.companion, P.leader];
      Party.save(P);
      this.voice.alias = { hero: P.leader, miko: P.companion };
      await this.loadPartyModels();
      // 立ち位置も入れ替える
      const a = this.player.pos.clone(); this.player.pos.copy(this.miko.pos); this.miko.pos.copy(a);
      UI.toast(charOf(P.leader).name + 'で戦う（供：' + charOf(P.companion).name + '）', 2200);
      this.audio.sfx('good');
    } finally { this._swapping = false; }
  }
  /** 編成を決める（ギルドから） */
  async setParty(leader, companion) {
    const P = this.party;
    if (!P.members[leader] || !P.members[companion] || leader === companion) return false;
    P.leader = leader; P.companion = companion;
    Party.save(P);
    this.voice.alias = { hero: P.leader, miko: P.companion };
    await this.loadPartyModels();
    return true;
  }
  /** 供が戦い手のとき：近くの敵へ得物の一撃を放つ */
  companionFight(dt) {
    const M = this.miko, c = this.party.miko, d = charOf(this.party.companion);
    if (d.role === 'healer' || M.stagger > 0) return;
    this._cfT = (this._cfT || 0) - dt;
    if (this._cfT > 0) return;
    const t = wtypeOf(c.gear.weapon), W = WEAPONS[t] || WEAPONS.gun;
    let best = null, bd = 14 * 14;
    for (const e of this.enemies.list) {
      if (e.dead) continue;
      const d2 = (e.p.x - M.pos.x) ** 2 + (e.p.z - M.pos.z) ** 2;
      if (d2 < bd) { bd = d2; best = e; }
    }
    let tx, tz;
    if (best) { tx = best.p.x; tz = best.p.z; }
    else if (this.phase === Phase.BOSS && this.boss.alive && Math.hypot(this.boss.p.x - M.pos.x, this.boss.p.z - M.pos.z) < 16) { tx = this.boss.p.x; tz = this.boss.p.z; }
    else { this._cfT = 0.3; return; }
    const dir = new THREE.Vector3(tx - M.pos.x, 0, tz - M.pos.z).normalize();
    const mul = (W.stat === 'MATK' ? c.matkMul : c.atkMul) * 0.8;
    const melee = W.kind === 'melee';
    const from = new THREE.Vector3(M.pos.x, 1.3, M.pos.z).addScaledVector(dir, 0.6);
    this.bullets.fire(from, dir, melee
      ? { speed: 26, life: 0.4, pierce: true, dmg: W.dmg * mul, r: 0.8, look: 'wave', grow: 1.2 }
      : { speed: (W.proj && W.proj.speed) || 30, life: 1.1, dmg: Math.max(1, W.dmg) * mul, r: 0.3, look: (W.proj && W.proj.look) || 'orb', homing: (W.proj && W.proj.homing) || 0 });
    M.group.rotation.y = Math.atan2(dir.x, dir.z);
    this._cfT = Math.max(0.45, (W.cd || 0.4) * 2.4);
  }

  /** 祓いの釦：供が癒し手なら祓い、操作する者が癒し手なら自らを癒し、どちらでもなければ供の大技 */
  invokeAction() {
    const L = charOf(this.party.leader), C = charOf(this.party.companion);
    if (C.role === 'healer') return this.invokeHeal();
    if (L.role === 'healer') return this.selfHeal();
    return this.companionBurst();
  }
  selfHeal() {
    if (this.phase === Phase.TITLE || this.phase === Phase.RESULT) return;
    const h = this.party.hero, P = this.player, now = performance.now() / 1000;
    const cd = (this._selfHealT || 0) - now;
    if (cd > 0) { UI.toast('祈りの支度中（あと' + Math.ceil(cd) + '秒）'); this.audio.sfx('empty'); return; }
    const cost = 12;
    if (this.heroMp < cost) { UI.toast('霊力が足りない'); this.audio.sfx('empty'); return; }
    this.heroMp -= cost;
    this._selfHealT = now + Math.max(4, 12 / (1 + h.get('DEX') * 0.009));
    const amount = 1 + Math.floor(h.get('MATK') / 55);
    P.heal(amount);
    P.wardT = 3 + h.get('MDEF') * 0.02; P.wardCut = Math.min(0.5, h.get('MDEF') * 0.0035);
    UI.hp(P.hp, P.maxHp, P.guard, P.guardMax);
    UI.shout('祈 り を');
    this.audio.sfx('seal');
    this.particles.emit(P.pos, 24, { color: [1, 0.95, 0.7], size: 3, up: 2 });
  }
  companionBurst() {
    if (this.phase === Phase.TITLE || this.phase === Phase.RESULT) return;
    const now = performance.now() / 1000, M = this.miko, c = this.party.miko;
    const cd = (this._burstCd || 0) - now;
    if (cd > 0) { UI.toast(c.name + 'の大技はあと' + Math.ceil(cd) + '秒'); this.audio.sfx('empty'); return; }
    this._burstCd = now + 10;
    const P = this.player;
    const dir = P.aim.clone();
    for (let i = 0; i < 9; i++) {
      const a = (i - 4) * 0.13;
      this.bullets.fire(new THREE.Vector3(M.pos.x, 1.3, M.pos.z), dir.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), a), { speed: 30, life: 1.2, pierce: true, dmg: 2.4 * c.atkMul, r: 0.35 });
    }
    UI.shout(c.name + '　援 護');
    this.audio.sfx('beam');
    this.particles.emit(M.pos, 20, { color: [1, 0.9, 0.6], size: 3, up: 1.6 });
  }

  /* ── 巫女の祓い（手動） ─────────────────── */
  invokeHeal() {
    if (this.phase === Phase.TITLE || this.phase === Phase.RESULT) return;
    const m = this.miko;
    const nm = this.party.miko.name;
    if (m.stagger > 0) { UI.toast(nm + 'がよろめいている（あと' + Math.ceil(m.stagger) + '秒）'); this.audio.sfx('empty'); return; }
    if (m.healCd > 0) { UI.toast('祓いの支度中（あと' + Math.ceil(m.healCd) + '秒）'); this.audio.sfx('empty'); return; }
    if (m.mp < m.healCost) { UI.toast('霊力が足りない（' + Math.floor(m.mp) + ' / ' + m.healCost + '）'); this.audio.sfx('empty'); return; }
    const d = Math.hypot(this.player.pos.x - m.pos.x, this.player.pos.z - m.pos.z);
    if (d > 7) { UI.toast(nm + 'が遠い。近づいて呼べ'); this.audio.sfx('empty'); return; }

    m.mp -= m.healCost;
    m.healing = 1.6;
    m.healCd = m.cdMax;
    const crit = Math.random() < m.critHeal;
    const amount = m.healAmount * (crit ? 2 : 1);
    this.player.wardT = m.wardSec;
    this.player.wardCut = m.wardCut;
    const healed = this.player.heal(amount);
    UI.hp(this.player.hp, this.player.maxHp, this.player.guard, this.player.guardMax);
    UI.shout(crit ? '大 祓 い ！' : '祓 い ま す');
    if (this.lg && this.lg.mw && this.lg.mw.ab === 'dance') {   // 神楽の舞：日和と主人公の周りを打ち払う
      const d = 2.5 * this.party.miko.matkMul;
      this._area(m.pos.x, m.pos.z, 5, d, [1, 0.7, 0.9]);
      this.slash.ring(m.pos, 5, 0xffb0e0);
      this.enemies.pushAway(m.pos.x, m.pos.z, 6, 2.0);
    }
    this.line(crit ? 'healCrit' : 'heal');
    this.audio.sfx('seal');
    UI.toast((healed ? ('心を' + amount + 'つ癒した') : '傷は無いが加護を得た') +
      (m.wardCut > 0 ? ('　加護 ' + Math.round(m.wardCut * 100) + '%×' + Math.round(m.wardSec) + '秒') : ''), 2600);
  }

  /* ── UI ───────────────────────────────── */
  bindUI() {
    const on = (id, fn) => { const e = document.getElementById(id); if (e) e.addEventListener('click', fn); };

    on('perm-yes', async () => {
      this.audio.unlock(); this.voice.unlock();
      this.cfg.allowCamera = true; Config.save(this.cfg);
      UI.hide('perm');
      await this.sun.start(true);
      if (this.sun.source !== 'camera') UI.toast('カメラを使えないため、天気か時刻から推定します');
      UI.sun(this.sun.value, this.sunLabel(), this.sunIcon());
    });
    on('perm-no', async () => {
      this.audio.unlock(); this.voice.unlock();
      this.cfg.allowCamera = false; Config.save(this.cfg);
      UI.hide('perm');
      await this.sun.start(false);
      UI.sun(this.sun.value, this.sunLabel(), this.sunIcon());
    });

    on('btn-start', () => { this.audio.unlock(); this.voice.unlock(); this.startRun(); });
    on('btn-config', () => { this.syncConfigUI(); Move.prepare(); UI.show('config'); });
    on('mv-copy', () => { this.saveProgress(); if (this.guild) this.guild.save(); Party.save(this.party); Move.copy(); });
    on('mv-paste', () => Move.paste('mv-ta'));
    Move.renderBar('movebar');
    on('btn-menu-title', () => { this.menu.hasKey = this.hasKey; this.menu.show('hero'); });
    on('menu-close', () => { this.menu.hide(); Party.save(this.party); });
    document.querySelectorAll('.menu-page').forEach(b => {
      b.addEventListener('click', () => { this.menu.hasKey = this.hasKey; this.menu.setPage(b.dataset.page); });
    });
    document.querySelectorAll('.menu-tab').forEach(b => {
      b.addEventListener('click', () => { this.menu.who = b.dataset.who; this.menu.show(); });
    });
    const mb = document.getElementById('btn-menu');
    if (mb) {
      const openMenu = e => { if (e) e.preventDefault(); this.menu.hasKey = this.hasKey; this.menu.show(); };
      mb.addEventListener('touchstart', openMenu, { passive: false });
      mb.addEventListener('click', openMenu);
    }
    on('cfg-close', () => UI.hide('config'));
    on('btn-records', async () => { await this.showRecords(); UI.show('records'); });
    on('rec-close', () => UI.hide('records'));
    on('res-retry', () => { UI.hide('result'); this.startRun(); });
    on('res-title', () => { UI.hide('result'); this.toTitle(); });

    const q = document.getElementById('cfg-quality');
    if (q) q.addEventListener('change', () => {
      this.cfg.quality = q.value; Config.save(this.cfg);
      this.gfx.setQuality(q.value);
      UI.toast('画質を変えました');
    });
    const sty = document.getElementById('cfg-style');
    if (sty) sty.addEventListener('change', () => {
      this.cfg.style = sty.value; Config.save(this.cfg);
      // 陰影の作りごと変わるので、読み直して反映する
      UI.toast('描き方を変えます。読み直します…', 1500);
      setTimeout(() => location.reload(), 900);
    });
    const vol = document.getElementById('cfg-vol');
    if (vol) vol.addEventListener('input', () => {
      this.cfg.volume = +vol.value; Config.save(this.cfg);
      this.audio.setVolume(this.cfg.volume / 100);
    });
    const mute = document.getElementById('cfg-mute');
    if (mute) mute.addEventListener('change', () => {
      this.cfg.mute = mute.checked; Config.save(this.cfg);
      this.audio.setMute(this.cfg.mute);
    this.voice.setEnabled(this.cfg.voice !== false);
    this.voice.setVolume(this.cfg.volume / 100);
    });
    const rm = document.getElementById('cfg-relmove');
    if (rm) {
      rm.value = this.cfg.relmove || 'cam';
      rm.addEventListener('change', () => {
        this.cfg.relmove = rm.value; Config.save(this.cfg);
        UI.toast(rm.value === 'cam' ? '移動を画面の向きに合わせます' : '移動を固定にしました');
      });
    }
    const cf = document.getElementById('cfg-camflip');
    if (cf) {
      cf.value = this.cfg.camflip ? '1' : '0';
      cf.addEventListener('change', () => {
        this.cfg.camflip = (cf.value === '1'); Config.save(this.cfg);
        UI.toast('視点を回した時の移動を切り替えました');
      });
    }
    const ci = document.getElementById('cfg-caminv');
    if (ci) {
      ci.value = this.cfg.caminv ? '1' : '0';
      ci.addEventListener('change', () => {
        this.cfg.caminv = (ci.value === '1'); Config.save(this.cfg);
      });
    }
    const vc = document.getElementById('cfg-voice');
    if (vc) {
      vc.checked = this.cfg.voice !== false;
      vc.addEventListener('change', () => {
        this.cfg.voice = vc.checked; Config.save(this.cfg);
        this.voice.setEnabled(vc.checked);
        this.showVoiceNote();
      });
    }
    const vt = document.getElementById('cfg-voice-test');
    if (vt) {
      vt.addEventListener('click', () => {
        this.voice.unlock();
        const ok = this.voice.say(null, 'hero',
          { segments: [{ t: '陽光狩人、', p: 1.05, r: 1.15, gap: 120 }, { t: '参ります！', p: 1.12, r: 1.2 }] });
        setTimeout(() => this.line('heal'), 1600);
        setTimeout(() => this.showVoiceNote(), 350);
        if (!ok) UI.toast('声を出せませんでした');
      });
    }
    const prac = document.getElementById('cfg-practice');
    const row = document.getElementById('row-manual');
    if (prac) prac.addEventListener('change', () => {
      this.cfg.practice = prac.checked; Config.save(this.cfg);
      if (row) row.hidden = !prac.checked;
      this.sun.setPractice(prac.checked, this.cfg.manual);
      if (!prac.checked) this.sun.start(this.cfg.allowCamera === true);
    });
    const man = document.getElementById('cfg-manual');
    if (man) man.addEventListener('input', () => {
      this.cfg.manual = +man.value; Config.save(this.cfg);
      this.sun.setManual(this.cfg.manual);
    });
  }
  /* ── 外部の人物モデル ──────────────────── */
  /** 保存してあるモデル（または models/ に置いた物）を読み込む */
  /** 模型を入れ替えた時：読み直す（主人公＝sun、日和＝hiyori の模型も、人ごとの模型も） */
  async loadAvatars(only) {
    // 前の模型を絵ごと手放してから読み直す（残すと、差し替えた模型に前の服の絵が貼られてしまう）
    this.player.useAvatar(null); this.miko.useAvatar(null);
    const old = Object.values(this._rigs || {}); this._rigs = {};
    old.forEach(r => releaseRig(r, []));
    await this.loadPartyModels();
    ['hero', 'heroine'].forEach(key => {
      const st = document.getElementById('mdl-' + key + '-st');
      const id = key === 'hero' ? 'sun' : 'hiyori';
      const r = this._rigs[id];
      if (st) st.textContent = r ? (r.name || '読み込み済み') : (r === null ? '標準の姿' : '（編成にいない）');
    });
  }
  /** 仲間ごとの模型（設定の欄） */
  bindCharModelUI() {
    const sel = document.getElementById('mdl-char'), inp = document.getElementById('mdl-char-f'), st = document.getElementById('mdl-char-st'), del = document.getElementById('mdl-char-del');
    if (!sel) return;
    sel.innerHTML = CHARACTERS.filter(c => !c.start).map(c => '<option value="' + c.id + '">' + c.name + '（' + c.title + '）</option>').join('');
    const refresh = async () => { const r = await ModelStore.load('c_' + sel.value); st.textContent = r && r.buf ? (r.name || '専用の模型') : '色替えの姿'; };
    sel.addEventListener('change', refresh); refresh();
    inp.addEventListener('change', async () => {
      const f = inp.files && inp.files[0]; if (!f) return;
      st.textContent = '読み込み中…';
      try {
        await ModelStore.save('c_' + sel.value, await f.arrayBuffer(), f.name);
        if (this._rigs) delete this._rigs[sel.value];
        if (this.party.leader === sel.value || this.party.companion === sel.value) await this.loadPartyModels();
        UI.toast(f.name + ' を ' + charOf(sel.value).name + ' に使います', 3000);
      } catch (e) { UI.toast('保存できませんでした（' + (e && e.message ? e.message : e) + '）', 5000); }
      inp.value = ''; refresh();
    });
    del.addEventListener('click', async () => {
      try { await ModelStore.remove('c_' + sel.value); } catch (e) {}
      if (this._rigs) delete this._rigs[sel.value];
      if (this.party.leader === sel.value || this.party.companion === sel.value) await this.loadPartyModels();
      refresh();
    });
  }
  bindModelUI() {
    try { this.bindCharModelUI(); } catch (e) { console.error(e); }
    ['hero', 'heroine'].forEach(key => {
      const inp = document.getElementById('mdl-' + key);
      const st = document.getElementById('mdl-' + key + '-st');
      if (inp) inp.addEventListener('change', async () => {
        const f = inp.files && inp.files[0];
        if (!f) return;
        if (st) st.textContent = '読み込み中…';
        try {
          const buf = await f.arrayBuffer();
          await ModelStore.save(key, buf, f.name);
          try { localStorage.removeItem('solgrave_nomodel_' + key); } catch (e) {}
          await this.loadAvatars(key);
          UI.toast(f.name + ' を' + (key === 'hero' ? '主人公' : '日和') + 'に使います', 3000);
        } catch (e) {
          if (st) st.textContent = '保存できませんでした';
          UI.toast('モデルを保存できませんでした（' + (e && e.message ? e.message : e) + '）', 5000);
        }
        inp.value = '';
      });
      const fl = document.getElementById('mdl-' + key + '-flip');
      if (fl) fl.addEventListener('click', async () => {
        const r = await ModelStore.load(key);
        if (!r) { UI.toast('先にモデルを選んでください'); return; }
        await ModelStore.setFlip(key, !r.flip);
        await this.loadAvatars(key);
        UI.toast('モデルの向きを反転しました');
      });
      const del = document.getElementById('mdl-' + key + '-del');
      if (del) del.addEventListener('click', async () => {
        // 選んだ物があれば同梱のモデルへ、同梱を使っていれば手作りの姿へ
        const had = await ModelStore.load(key);
        if (had) { await ModelStore.remove(key); try { localStorage.removeItem('solgrave_nomodel_' + key); } catch (e) {} }
        else { try { localStorage.setItem('solgrave_nomodel_' + key, '1'); } catch (e) {} }
        await this.loadAvatars(key);
        UI.toast(had ? '同梱のモデルに戻しました' : '手作りの姿に戻しました');
      });
    });
  }

  /** 声の状態を設定画面に出す */
  showVoiceNote() {
    const el = document.getElementById('voice-note');
    if (!el) return;
    const st = this.voice.status();
    if (!st.supported) { el.textContent = 'この端末は読み上げに対応していません'; return; }
    if (!st.enabled) { el.textContent = '声は切ってあります'; return; }
    if (!st.voices) { el.textContent = '声の一覧をまだ取得できていません。「試す」を押すと読み込まれます'; return; }
    if (!st.ja) { el.textContent = '日本語の声が見つかりません（設定→アクセシビリティ→読み上げコンテンツ→声 で日本語を追加してください）'; return; }
    el.textContent = '使う声：' + st.jaName + '　／　鳴らない時は本体側面の消音スイッチをご確認ください';
  }

  syncConfigUI() {
    const set = (id, prop, v) => { const e = document.getElementById(id); if (e) e[prop] = v; };
    set('cfg-quality', 'value', this.cfg.quality);
    set('cfg-style', 'value', this.cfg.style || 'real');
    set('cfg-vol', 'value', this.cfg.volume);
    set('cfg-mute', 'checked', this.cfg.mute);
    set('cfg-practice', 'checked', this.cfg.practice);
    set('cfg-manual', 'value', this.cfg.manual);
    set('cfg-relmove', 'value', this.cfg.relmove || 'cam');
    set('cfg-caminv', 'value', this.cfg.caminv ? '1' : '0');
    set('cfg-camflip', 'value', this.cfg.camflip ? '1' : '0');
    const row = document.getElementById('row-manual');
    if (row) row.hidden = !this.cfg.practice;
    this.showVoiceNote();
  }
  async showRecords() {
    const body = document.getElementById('rec-body');
    if (!body) return;
    try {
      const rows = await Save.all();
      if (!rows.length) { body.innerHTML = '<div class="rec-empty">まだ記録がありません</div>'; return; }
      body.innerHTML = rows.map(r => {
        const d = new Date(r.at);
        return `<div class="rec-row"><span class="rk">${r.rank}</span>
          <span style="flex:1">${d.getMonth() + 1}/${d.getDate()} ${('0' + d.getHours()).slice(-2)}:${('0' + d.getMinutes()).slice(-2)}</span>
          <span>${r.floor ? ('第' + r.floor + '層') : ''}</span><span>浄化 ${r.rate}％</span><span>${r.time}秒</span></div>`;
      }).join('');
    } catch (e) {
      body.innerHTML = '<div class="rec-empty">記録を読み込めませんでした</div>';
    }
  }

  /* ── 進行 ─────────────────────────────── */
  toTitle() {
    if (this.phase === Phase.INTERIOR) { this.world.colliders = this._outCol || this.world.colliders; this.interior.clear(); }
    this.phase = Phase.TITLE;
    this.hostile.clear();
    UI.hide('hud'); UI.hide('pad');
    UI.show('title');
    this.enemies.clear(); this.bullets.clear();
    this.boss.despawn(); this.boss.cleanup(); this.coffin.hide();
    this.pile.group.visible = false;
  }

  startRun() {
    if (this.sun.value < 3 && !this.cfg.practice) {
      UI.toast('陽力がありません。日の当たる場所へ出るか、設定の「練習モード」を使ってください', 5000);
      this.syncConfigUI(); UI.show('config');
      return;
    }
    UI.hide('title'); UI.show('hud');
    if ('ontouchstart' in window) UI.show('pad');
    this.stats = { hits: 0, maxSun: this.sun.value, start: performance.now(), kills: 0 };
    this.shotCd = 0; this.chargeT = 0; this._chargeSfx = false;
    this.player.charging = 0; this.player.pushing = false;
    this.heroMp = this.party.hero.maxMp;
    this.enemies.clear(); this.bullets.clear();
    this.boss.despawn(); this.boss.cleanup(); this.coffin.hide();
    this.solar.end(); this.solar.cd = 0;
    this.enterSurface();
  }

  enterSurface() {
    this.phase = Phase.SURFACE;
    const mm = document.getElementById('minimap'); if (mm) mm.hidden = true;
    if (this.gfx) this.gfx.rescanLights();
    this.audio.startBGM('surface');
    this.enemies.clear();          // 地上に敵を持ち込まない
    this.bullets.clear();
    this.hostile.clear();
    this.boss.despawn(); this.boss.cleanup();
    if (this.interior.active) this.interior.clear();
    // 地下から戻った時は日が進む（伴侶との日々・依頼の貼り替え）
    if (this._wasUnder) { this._wasUnder = false; const born = this.guild.nextDay(); if (born) setTimeout(() => this.announceChild(born), 1500); }
    const reg = this.region;
    this.world.buildSurface(reg.theme);
    this.player.reset(this.world.playerStart);
    this.miko.reset(this.world.playerStart);
    this._snapCam = true;
    this.surfaceLights();
    this.camDist = 16.5;
    this.eliteRef = null;
    this.town.build(this.world.colliders, reg, { locals: this.localsOf(reg.id), homeHere: !!(this.guild.house && this.guild.house.town === reg.id) });
    this.town.group.visible = true;
    this.pile.place(this.world.purifierSpot ? this.world.purifierSpot.clone() : new THREE.Vector3(-52, 0, 0));
    UI.hp(this.player.hp, this.player.maxHp, this.player.guard, this.player.guardMax);
    UI.objective(reg.name + '　―　陽力を溜め、南の縦穴から地下へ');
    UI.hide('hud-boss');
    const bh = document.getElementById('hud-boss'); if (bh) bh.hidden = true;
  }

  enterDungeon() {
    this._wasUnder = true;
    if (this.phase === Phase.SURFACE || this.phase === Phase.TITLE || this.phase === Phase.INTERIOR) this._revived = false;   // 潜るたびに生玉の力が戻る
    this.phase = Phase.DUNGEON;
    this._snapCam = true;
    const mm2 = document.getElementById('minimap'); if (mm2) mm2.hidden = false;
    this.camDist = 16.5;
    if (this.town) this.town.group.visible = false;   // 地下に街を持ち込まない
    this.pile.group.visible = false;
    this.hasKey = false;
    if (this.floor > this.maxFloor) { this.maxFloor = this.floor; }
    if (this.guild) this.guild.onEvent('floor', this.floor);
    this.saveProgress();
    this.world.buildDungeon(Date.now() % 100000, this.floor);
    this.minimap.reset(this.world);
    this.goldenRef = null;
    this.gfx.rescanLights();
    this.player.reset(this.world.playerStart);
    this.miko.reset(this.world.playerStart);
    // 趣ごとの霧と灯り
    const B = this.world.biome;
    this.audio.startBGM(B.bgm === 'grave' ? 'dungeon' : B.bgm);
    this.sunLight.intensity = 1.1;
    this.ambient.intensity = 2.6;
    this.hemi.intensity = 2.3;
    this.hemi.color.setHex(B.sky); this.hemi.groundColor.setHex(B.ground);
    this.gfx.scene.fog.density = B.fogD;
    this.gfx.scene.background.setHex(B.fog);
    this.gfx.scene.fog.color.setHex(B.fog);
    this.gfx.scene.environmentIntensity = 0.3;
    if (this.motes) { this.motes.set('under', B.torch); this.sunLight.color.setHex(0xffffff); this._sunOff.set(18, 30, 12);
      // 層の色を残しつつ、足元と敵が必ず見える明るさにそろえる
      this.ambient.color.set(0xa4b4dc).lerp(new THREE.Color(B.sky), 0.4); this.ambient.intensity = 2.5; this.hemi.intensity = 2.2;
      this.hemi.color.set(B.sky).lerp(new THREE.Color(0xffffff), 0.35); this.hemi.groundColor.setHex(toneColor(B.ground, 0.12, 0.3));
      const fg = toneColor(new THREE.Color(B.fog).lerp(new THREE.Color(B.torch), 0.18).getHex(), 0.018, 0.12);
      this.gfx.scene.fog.color.setHex(fg); this.gfx.scene.background.setHex(fg); }
    this.enemies.clear();
    this.hostile.clear();
    this.enemies.setFloor(this.floor);
    // 湧き（趣ごとの顔ぶれ）
    const kinds = B.roster;
    this.world.spawnPoints.forEach((p, i) => {
      this.enemies.spawn(kinds[(i * 7 + (i >> 2)) % kinds.length], p);
    });
    // 中ボスは仕掛けを解くと目覚める（最初は居ない）
    this.eliteRef = null;
    this._eliteWoke = false;
    const band = Math.floor((this.floor - 1) / 10);
    UI.cutin('第 ' + this.floor + ' 層 ・ ' + B.name, 1300);
    UI.objective('第' + this.floor + '層 ' + B.name + '　―　封印の仕掛けを解き、中ボスを討て');
    UI.toast(B.sub + '。天窓の下でのみ陽力が戻る', 3200);
  }

  async enterBoss() {
    if (this._bossIntro) return;
    this._bossIntro = true;
    this._bossDying = false;
    this.phase = Phase.BOSS;
    const lord = (this.boss.powerK = this.bossPowerK(), this.boss.setFloor(this.floor));
    const st = this.world.bossStand || new THREE.Vector3(this.world.bossRoom.x, 0, this.world.bossRoom.z);
    this.boss.spawn(st.clone());
    if (this.motes) { this.ambient.intensity = 2.9; this.hemi.intensity = 2.8; this.sunLight.intensity = 1.6; }   // 主の姿がはっきり見える明るさに
    this.boss.alive = false;                 // 会話のあいだは動かない
    this.audio.stopBGM();

    // ── 対峙の会話 ──
    await UI.cutin('第 ' + this.floor + ' 層　主 の 間', 1500);
    const talks = this.floor >= LAST_FLOOR ? [
      { who: 'boss', t: lord + '「百の夜を越えたか。……我こそは、最初の夜」' },
      { who: 'hero', t: '「なら、ここが最後の夜だ」' },
      { who: 'miko', t: this.party.companion === 'hiyori' ? '日和「朝を、迎えに行きましょう。ふたりで」' : charOf(this.party.companion).name + '「朝を、迎えに行こう。一緒に」' },
      { who: 'boss', t: lord + '「ならば見せよ。夜を終わらせる、その灯りを」' }
    ] : [
      { who: 'boss', t: lord + '「……よくぞ来た、陽の子よ」' },
      { who: 'hero', t: '「お前で最後だ。地の底に、もう夜は残さない」' },
      { who: 'miko', t: this.party.companion === 'hiyori' ? '日和「……ご武運を。わたくしが、必ずお守りします」' : charOf(this.party.companion).name + '「背中は任せて。必ず、一緒に帰ろう」' },
      { who: 'boss', t: lord + '「その灯り、消してくれよう」' }
    ];
    for (const line of talks) {
      UI.shout('');
      const box = document.getElementById('talk');
      document.getElementById('talk-name').textContent = (line.who === 'boss') ? lord : charOf(line.who === 'miko' ? this.party.companion : this.party.leader).name;
      document.getElementById('talk-role').textContent = (line.who === 'boss') ? '階の主' : '';
      document.getElementById('talk-txt').textContent = line.t;
      document.getElementById('talk-btns').innerHTML = '';
      box.hidden = false;
      if (line.who === 'hero') this.voice.say(line.t.slice(1, 24), 'hero');
      else if (line.who === 'miko') this.voice.say('ご武運を', 'miko');
      await new Promise(r => setTimeout(r, 2100));
    }
    const box = document.getElementById('talk');
    if (box) box.hidden = true;

    // ── 戦闘開始 ──
    this.audio.startBGM('boss');
    this.boss.alive = true;
    const bn = document.querySelector('#hud-boss .boss-name');
    if (bn) bn.textContent = lord;
    const bh = document.getElementById('hud-boss'); if (bh) bh.hidden = false;
    UI.bossBar(1, '第一相');
    await UI.cutin(lord, 1400);
    UI.objective('第' + this.floor + '層の主 ' + lord + '　―　' + (this.boss.lord.moves.indexOf('mist') >= 0 ? '霧を散らし、闇を討て' : '攻めを見切り、陽を撃ち込め'));
    this.audio.sfx('phase');
    this._bossIntro = false;
  }

  async onBossPhase(p) {
    const txt = p === 2 ? '第 二 相 ／ ' + this.boss.p2text : '第 三 相 ／ 天 窓 を 撃 て';
    await UI.cutin(txt, 1500);
    UI.bossBar(this.boss.hp / this.boss.maxHp, p === 2 ? '第二相' : '第三相');
    const p2 = this.boss.lord.p2;
    UI.objective(p === 2 ? ({ clone: '最も影の濃い個体が本体', summon: '眷属を祓いつつ本体を撃て', zones: '赤い輪の外へ逃れよ', spiral: '渦を巻く弾の隙間を抜けよ', rage: '猛る主の突進をかわせ' })[p2] || '主を討て'
      : '天井の窓を撃ち割り、光の柱で縛れ');
    this.audio.sfx('phase');
  }

  async onBossDead() {
    if (this._bossDying) return;
    this._bossDying = true;
    setTimeout(() => { this._bossDying = false; }, 3000);
    this.grantExp(expOf(0, true));
    this.player.cheer();
    this.hostile.clear();
    this.boss.cleanup();
    this.boss.despawn();
    const bh = document.getElementById('hud-boss'); if (bh) bh.hidden = true;
    this.particles.emit(this.boss.p, 60, { color: [0.8, 0.8, 0.9], size: 4, up: 3.4 });
    this.audio.sfx('ash');
    await UI.cutin('灰 の 核', 1300);
    this.phase = Phase.SEAL;
    this.coffin.spawnCore(this.boss.p.clone());
    UI.objective('灰の核に近づき、拍に合わせて封じよ');
  }

  async finishPile() {
    if (this._finishing) return;       // ループから何度も呼ばれるのを防ぐ
    this._finishing = true;
    const bh3 = document.getElementById('hud-boss'); if (bh3) bh3.hidden = true;
    const res = this.pile.result(this.coffin.sealRatio, this.sun.value);

    // 褒美：この階の主を祓った証
    const exp = 900 + this.floor * 450;
    this.grantExp(exp);
    if (this.guild) { this.guild.onEvent('boss', 1); if (this.guild.readyCount()) UI.toast('ギルドの依頼を達成した。報酬を受け取りに行こう', 3600); }
    this.coin += 120 + this.floor * 60;
    const gid = rollGear(this.floor + 2, this.party.hero.get('LUK'));
    let gearMsg = '';
    if (gid && this.party.hero.pick(gid)) gearMsg = '　' + GEAR[gid].name + ' を得た';
    // 五層より深い主は、ときに伝説の品を遺す
    if (this.floor >= 5 && Math.random() < 0.22) {
      const pool = Object.keys(GEAR).filter(id => GEAR[id].rare === 5 && (GEAR[id].who || 'hero') === 'hero' && this.party.hero.bag.indexOf(id) < 0);
      const lid = pool[Math.floor(Math.random() * pool.length)];
      if (lid && this.party.hero.pick(lid)) { gearMsg += '　伝説「' + GEAR[lid].name + '」を得た！'; UI.shout('伝 説 の 品'); }
    }
    Party.save(this.party);

    // 記録は残すが、ここで終わりにはしない
    try {
      await Save.add({ rank: res.full ? 'S' : (res.rate >= 80 ? 'A' : 'B'),
        rate: res.rate, time: Math.round((performance.now() - this.stats.start) / 1000),
        maxSun: Math.round(this.stats.maxSun), hits: this.stats.hits, floor: this.floor });
    } catch (e) {}

    await UI.cutin(res.full ? '完 全 浄 化' : '浄 化 完 了', 1700);
    if (res.full) {
      this.audio.sfx('purify');
      this.particles.emit(this.pile.group.position, 90, { color: [1, 1, 0.9], size: 5, up: 5, life: 2.2 });
    }
    this.voice.say(null, 'hero', { segments: [{ t: 'ひとつ', p: 1.05, r: 1.05, gap: 140 }, { t: '祓ったな', p: 1.0, r: 1.0 }] });
    UI.toast('浄化率 ' + res.rate + '％　経験 ' + exp + gearMsg, 4200);

    // 次の階へ（百層が最後。浄めたら、夜明けを迎える）
    const last = this.floor >= LAST_FLOOR;
    if (last) { this.cleared++; if (this.cleared === 1) this.coin += 10000; }
    else this.floor++;
    if (this.floor > this.maxFloor) this.maxFloor = this.floor;
    this.checkpoint = null;
    this.saveProgress();
    if (last) { try { await this.dawn(); } catch (e) { console.warn('結末', e); } }
    else UI.toast('地の底がさらに深くなった　――　第 ' + this.floor + ' 層', 4000);
    this.coffin.hide();
    this.pile.active = false; this.pile.done = false;
    this.pile.group.visible = false;
    this.pile.setWraith(null);
    this.enterSurface();
    this.player.cheer();
    UI.objective(last ? '夜は明けた。――　望むなら、どの層へも降りられる' : '陽力を溜め、第' + this.floor + '層へ');
    if (last && this.cleared === 1) UI.toast('夜明けの祝いに、陽貨 10000 を授かった', 4200);
    this._finishing = false;
  }

  /** 百層を浄めた結末 */
  async dawn() {
    const G = this.guild, mate = this.party.companion, sp = (G && G.spouses) || [];
    UI.hide('hud'); UI.hide('pad');
    this.audio.startBGM('surface');
    try {
      await playEnding({ hero: charOf(this.party.leader).name, mate: charOf(mate).name, mateId: mate, married: sp.indexOf(mate) >= 0,
        spouses: sp.filter(id => id !== mate).slice(0, 4).map(id => charOf(id).name), times: this.cleared,
        stats: [['旅した日', ((G && G.day) || 1) + '日'], ['力量', 'Lv.' + this.party.hero.lv], ['伴侶', sp.length + '人'], ['子ども', ((G && G.children) || []).length + '人']] });
    } finally { UI.show('hud'); if ('ontouchstart' in window) UI.show('pad'); this.titleMark(); }
  }

  /** 百層を浄めた証を、表題に灯す */
  titleMark() { const t = document.getElementById('title'); if (t) t.classList.toggle('dawned', this.cleared > 0); }

  async showResult(res) {
    this.phase = Phase.RESULT;
    const time = Math.round((performance.now() - this.stats.start) / 1000);
    let rank = 'D';
    if (res.full) rank = 'S';
    else if (res.rate >= 88 && this.stats.hits <= 2) rank = 'A';
    else if (res.rate >= 70) rank = 'B';
    else if (res.rate >= 50) rank = 'C';

    if (res.full) {
      await UI.cutin('完 全 浄 化', 1800);
      this.audio.sfx('purify');
      this.particles.emit(this.pile.group.position, 120, { color: [1, 1, 0.9], size: 5, up: 5, life: 2.2 });
    }
    const ttl = document.getElementById('res-ttl');
    if (ttl) ttl.textContent = res.full ? '完全浄化' : (res.rate >= 60 ? '浄化' : '不完全');
    const body = document.getElementById('res-body');
    if (body) {
      body.innerHTML =
        `<div class="res-rank">${rank}</div>` +
        `<div class="res-line"><span>浄化率</span><b>${res.rate}％</b></div>` +
        `<div class="res-line"><span>タイム</span><b>${time}秒</b></div>` +
        `<div class="res-line"><span>最大陽力</span><b>${Math.round(this.stats.maxSun)}％</b></div>` +
        `<div class="res-line"><span>被弾数</span><b>${this.stats.hits}</b></div>` +
        `<div class="res-line"><span>祓った数</span><b>${this.stats.kills}</b></div>`;
    }
    UI.show('result');
    try { await Save.add({ rank, rate: res.rate, time, maxSun: Math.round(this.stats.maxSun), hits: this.stats.hits }); }
    catch (e) { UI.toast('記録の保存に失敗しました'); }
  }

  async gameOver() {
    // 天の生玉：一度の潜行につき一度だけ立ち上がる
    if (this.lg && this.lg.c && this.lg.c.ab === 'revive' && !this._revived && this.phase !== Phase.RESULT) {
      this._revived = true;
      const P = this.player;
      P.hp = P.maxHp; P.guard = P.guardMax; P.invuln = 3;
      UI.hp(P.hp, P.maxHp, P.guard, P.guardMax);
      UI.shout('生 玉 が 命 を 繋 ぐ');
      this.particles.emit(P.pos, 60, { color: [0.4, 1, 0.6], size: 4, up: 3 });
      this.audio.sfx('purify');
      return;
    }
    this.phase = Phase.RESULT;
    this.hostile.clear();
    this.floor = (this.checkpoint && this.checkpoint.floor) ? this.checkpoint.floor : 1;
    await UI.cutin('陽 は 落 ち た', 1500);
    const ttl = document.getElementById('res-ttl');
    if (ttl) ttl.textContent = '力尽きた';
    const body = document.getElementById('res-body');
    if (body) body.innerHTML = '<div class="res-rank">—</div><div class="res-line"><span>祓った数</span><b>' + this.stats.kills + '</b></div>';
    UI.show('result');
  }

  /* ── ループ ───────────────────────────── */
  loop(nowMs) {
    requestAnimationFrame(t => this.loop(t));
    // 120Hzの画面でも毎秒60コマに揃える（無理に120を狙って解像度を落としたり、熱で息切れしたりしない）
    if (this._lastFrameMs != null && nowMs - this._lastFrameMs < 12.5) return;
    this._lastFrameMs = nowMs;
    const now = nowMs / 1000;
    let dt = now - this.last;
    this.last = now;
    if (dt > 0.1) dt = 0.1;

    const fps = this.gfx.watchPerf(dt);
    UI.fps(fps);
    // 手応えの間：重い一撃の瞬間だけ、時の流れを絞る
    if (this._stop > 0) { this._stop -= dt; dt *= 0.08; }

    // キーボード
    if (this.phase !== Phase.TITLE && this.phase !== Phase.RESULT) {
      let mx = 0, mz = 0;
      if (this.keys['ArrowLeft']) this.camYaw += dt * 1.8;
      if (this.keys['ArrowRight']) this.camYaw -= dt * 1.8;
      if (this.keys['ArrowUp']) this.camPitch = Math.min(1.35, this.camPitch + dt * 1.0);
      if (this.keys['ArrowDown']) this.camPitch = Math.max(0.18, this.camPitch - dt * 1.0);
      if (this.keys['KeyW']) mz -= 1;
      if (this.keys['KeyS']) mz += 1;
      if (this.keys['KeyA']) mx -= 1;
      if (this.keys['KeyD']) mx += 1;
      if (mx || mz) { this.input.mx = mx; this.input.mz = mz; }
      else if (!('ontouchstart' in window)) { this.input.mx = 0; this.input.mz = 0; }
      this.input.dash = !!this.keys['ShiftLeft'] || !!this.keys['ShiftRight'] || this.input.dash;
    }

    this.world.update(now);
    const maxL = (this.cfg.quality === 'low') ? 3 : (this.cfg.quality === 'high' ? 8 : 5);
    // 場面じゅうの点光源をまとめて絞る（画質は変えずに軽くする）
    // 個別の間引きはやめ、場面全体でまとめて絞る（後から上書きされないように）
    this._maxL = maxL + 1;
    if (this.town && this.town.built && this.phase === Phase.SURFACE) this.town.update(now, this.player.pos);
    if (this.phase === Phase.INTERIOR) this.interior.update(now, this.player.pos);
    this.particles.update(dt);
    this.bullets.update(dt, this.world, this._bulletCtx || (this._bulletCtx = {
      seek: (b) => this.seekTarget(b),
      home: this.player.pos
    }));
    this.hostile.update(dt, this.world);
    this.slash.update(dt);
    this.coffin.update(dt, now);
    this.pile.update(dt, now, this.coffin.p, this.phase === Phase.PILE ? this.player.pos : null);

    if (this.phase !== Phase.TITLE && this.phase !== Phase.RESULT) {
      this.updatePlay(dt, now);
    }

    // カメラ追従（指でなぞると360度まわる）
    const p = this.player.pos;
    const dist = (this.camDist || 16.5) * (this.zoom || 1);
    const h = Math.sin(this.camPitch) * dist;
    const rad = Math.cos(this.camPitch) * dist;
    // 視点0のとき、従来と同じ「手前(+z)から見下ろす」位置になるようにする
    const camTarget = new THREE.Vector3(
      p.x + Math.sin(this.camYaw) * rad,
      p.y + h,
      p.z + Math.cos(this.camYaw) * rad
    );
    // 壁が視線を遮るなら、遮る手前まで寄せる（壁の裏に回り込まない）
    {
      const wallH = this.phase === Phase.INTERIOR ? 2.9 : (this.world.isSurface ? 4.5 : 6.5);
      const ox = p.x, oy = p.y + 1.4, oz = p.z;
      const dx = camTarget.x - ox, dy = camTarget.y - oy, dz = camTarget.z - oz;
      const L = Math.hypot(dx, dz);
      let k = 1;
      const cols = this.world.colliders;
      for (let sgm = 0.8; sgm < L; sgm += 0.45) {
        const f = sgm / L;
        const x = ox + dx * f, z = oz + dz * f, y = oy + dy * f;
        if (y > wallH + 0.3) break;
        let hit = false;
        for (let i = 0; i < cols.length; i++) {
          const c = cols[i];
          if (x > c.min.x - 0.2 && x < c.max.x + 0.2 && z > c.min.z - 0.2 && z < c.max.z + 0.2) { hit = true; break; }
        }
        if (hit) { k = Math.max(0.18, (sgm - 0.6) / L); break; }
      }
      this._camK = (this._camK == null ? k : this._camK + (k - this._camK) * (k < this._camK ? 0.5 : 0.08));
      camTarget.set(ox + dx * this._camK, oy + dy * this._camK, oz + dz * this._camK);
    }
    if (this._shkV) { this.gfx.camera.position.sub(this._shkV); this._shkV = null; }
    if (this._snapCam) { this.gfx.camera.position.copy(camTarget); this._snapCam = false; }   // 場面が変わったら一息に
    else this.gfx.camera.position.lerp(camTarget, 1 - Math.pow(0.0015, dt));
    const zk = Math.max(0, Math.min(1, (0.8 - (this.zoom || 1)) / 0.5));   // 寄るほど顔の高さを見る
    this.gfx.camera.lookAt(p.x, p.y + 1.4 + zk * 0.2, p.z);

    if (this._shake > 0.004) {
      const k = this._shake; this._shake *= Math.pow(0.0012, dt);
      this._shkV = new THREE.Vector3(Math.sin(now * 71) * k * 0.5, Math.sin(now * 93 + 1) * k * 0.6, Math.sin(now * 83 + 2) * k * 0.5);
      this.gfx.camera.position.add(this._shkV);
    }
    if (this.motes) this.motes.update(p, this.gfx.renderer.domElement.height);

    // 見取り図
    // 見取り図は、地下にいる間ずっと更新する
    // （封印・運搬の間も止めないこと。止めると自分の印が固まる）
    const inUnder = (this.phase === Phase.DUNGEON || this.phase === Phase.BOSS
      || this.phase === Phase.SEAL || this.phase === Phase.CARRY);
    if (this.minimap && inUnder) {
      this.minimap.tick(dt);
      this.minimap.mark(this.player.pos.x, this.player.pos.z);
      this.minimap.draw(this.player.pos.x, this.player.pos.z, this.camYaw,
        { elite: this.eliteRef && !this.eliteRef.dead ? this.eliteRef.p : null,
          secret: this.goldenRef && !this.goldenRef.dead ? this.goldenRef.p : null });
    }

    // 影の範囲は操作する者に付いて動く（地下の奥でも影が落ち、狭く取るぶん縁がくっきりする）
    { const sh = this.sunLight.shadow.camera, R = this.world.isSurface && this.phase !== Phase.INTERIOR ? 40 : 24;
      if (sh.right !== R) { sh.left = sh.bottom = -R; sh.right = sh.top = R; sh.updateProjectionMatrix(); }
      const g = 2, tx = Math.round(p.x / g) * g, tz = Math.round(p.z / g) * g;      // 2m刻みで動かし、影の縁のちらつきを防ぐ
      this.sunLight.target.position.set(tx, 0, tz); this.sunLight.position.set(tx + this._sunOff.x, this._sunOff.y, tz + this._sunOff.z); }

    // 描画の直前に灯りを絞る（この回に生まれた灯りも拾い、光源の数が変わらないようにする）
    this.gfx.cullPointLights(this.player.pos.x, this.player.pos.z, this._maxL || 6);
    this.gfx.render(now);
  }

  updatePlay(dt, now) {
    const P = this.player;
    // 入力を視点の向きへ回す。
    // 視点0度では必ず素通し（従来の操作感）になり、回した時だけ効く。
    // 端末によって回る向きが逆に感じる場合があるため、設定で反転できる。
    const relCam = (this.cfg.relmove !== 'world');
    const sgn = this.cfg.camflip ? -1 : 1;
    const cc = Math.cos(this.camYaw), ss = Math.sin(this.camYaw) * sgn;
    const conv = relCam
      ? (x, z) => ({ x: cc * x + ss * z, z: cc * z - ss * x })
      : (x, z) => ({ x: x, z: z });
    const mv = conv(this.input.mx, this.input.mz);
    const am = conv(this.input.ax, this.input.az);
    const rot = {
      mx: mv.x, mz: mv.z,
      ax: am.x, az: am.z,
      fire: this.input.fire, charge: this.input.charge, dash: this.input.dash
    };
    // 銃の構え（腰だめは駆けやすく、連射は足が鈍る）
    P.moveMul = this.wtype === 'gun' ? GUN_STANCES[this.stance].move : 1;
    P.update(dt, rot, this.world, now);

    // ── 家の中：歩いて話すだけ。暖簾から外へ ──
    if (this.phase === Phase.INTERIOR) {
      this.miko.update(dt, P, this.world, now, false);
      const near = this.interior.near(P.pos.x, P.pos.z, 3.0);
      const tb0 = document.getElementById('btn-talk');
      if (tb0) tb0.hidden = !near || !!this.talking;
      this._nearNpc = near;
      if (this.interior.atExit(P.pos.x, P.pos.z)) this.exitInterior();
      return;
    }

    // 攻撃
    this.shotCd -= dt;
    const chargeNeed = 1.1 / this.party.hero.chargeMul;
    if (this.input.charge) {
      this.chargeT += dt;
      P.charging = Math.min(1, this.chargeT / chargeNeed);
      if (this.chargeT > chargeNeed && !this._chargeSfx) { this.audio.sfx('charge'); this._chargeSfx = true; }
    } else if (this.chargeT > 0) {
      // 離した瞬間に放つ（銃は溜め弾、他は大技）
      if (this.chargeT >= chargeNeed) { if (this.wtype === 'gun') this.fire(true); else this.attack(true); }
      this.chargeT = 0; P.charging = 0; this._chargeSfx = false;
    }
    // 棺を運んでいる間も、鎖を掛けたままでも撃てる（鎖は専用のボタンで掛け外し）
    const canAtk = true;
    if (this.input.fire && !this.input.charge && canAtk) {
      this._holdT = (this._holdT || 0) + dt;
      if (this.shotCd <= 0) { if (this.wtype === 'gun') this.fire(false); else this.attack(false); }
    } else { this._holdT = 0; this._rapidK = 0; }

    // 天窓で補給
    const s = this.world.inShaft(P.pos.x, P.pos.z);
    if (s) {
      this.sun.charge(18 * dt);
      if (!this._inShaft) { this.audio.sfx('refill'); this._inShaft = true; }
    } else this._inShaft = false;

    // 供の巫女
    const danger = !!this.enemies.touching(P.pos.x, P.pos.z) || (this.phase === Phase.BOSS);
    this.miko.update(dt, P, this.world, now, danger);   // 回復は「祓い」ボタンで手動

    // 隠しの間：罅の入った壁を撃つ
    if (this.world.shootSecret) {
      for (let i = this.bullets.list.length - 1; i >= 0; i--) {
        const bb = this.bullets.list[i];
        const res = this.world.shootSecret(bb.p.x, bb.p.z);
        if (res) {
          this.bullets.list.splice(i, 1);
          const sc = this.world.secret;
          if (res === 'crack') {
            this.audio.sfx('hit');
            this.particles.emit(new THREE.Vector3(sc.x, 2, sc.z), 10,
              { color: [1, 0.85, 0.4], size: 2.6, up: 1.4 });
            UI.toast('壁が軋んだ……もう少し');
          } else {
            this.audio.sfx('phase');
            this.particles.emit(new THREE.Vector3(sc.x, 2.4, sc.z), 60,
              { color: [1, 0.88, 0.45], size: 4.2, up: 2.6 });
            UI.toast('隠された路が現れた', 4200);
            this.voice.say(null, 'hero', { segments: [{ t: '壁の向こうに、', p: 1.0, r: 1.05, gap: 150 }, { t: '何かある！', p: 1.12, r: 1.15 }] });
            this.goldenRef = this.enemies.spawnGolden(
              new THREE.Vector3(sc.roomX, 0, sc.roomZ), this.floor);
          }
          break;
        }
      }
    }

    // 祭壇を撃ったか（迷路の仕掛け）
    if (this.world.shootSwitch) {
      for (let i = this.bullets.list.length - 1; i >= 0; i--) {
        const b = this.bullets.list[i];
        if (this.world.shootSwitch(b.p.x, b.p.z)) {
          this.bullets.list.splice(i, 1);
          this.audio.sfx('phase');
          UI.toast('祭壇が灯り、封印がひとつ解けた');
          break;
        }
      }
    }

    // 中ボスを目覚めさせる仕掛け（陽光弾で祭壇を灯す／鏡を回す）
    if (this.phase === Phase.DUNGEON && this.world.shootGimmick) {
      // 置物に当たって消えた弾も数える（祭壇や鏡には当たりがある）
      const shots = this.bullets.list.concat(this.bullets.impacts || []);
      for (let i = shots.length - 1; i >= 0; i--) {
        const bb = shots[i];
        const r = this.world.shootGimmick(bb.p.x, bb.p.z);
        if (!r) continue;
        const li = this.bullets.list.indexOf(bb);
        if (li >= 0) this.bullets.list.splice(li, 1);
        if (r.kind === 'altar') {
          this.audio.sfx('refill');
          this.particles.emit(new THREE.Vector3(r.x, 1.6, r.z), 24, { color: [1, 0.85, 0.4], size: 3.2, up: 2.4 });
          UI.toast(r.left ? '祭壇が灯った（残り ' + r.left + '）' : '四つの祭壇が灯った……封印が解ける', 3000);
        } else if (r.kind === 'mirror') {
          this.audio.sfx(r.ok ? 'refill' : 'hit');
          if (r.ok) UI.toast('光が水晶に届いた……封印が砕ける', 3000);
        }
      }
      const stv = this.world.stoneStep(P.pos.x, P.pos.z, dt);
      if (stv === 'trap' && !this.solar.active && P.invuln <= 0) {
        const res = P.hurt(70, true);
        if (res && res !== 'evade') { this.stats.hits++; UI.hp(P.hp, P.maxHp, P.guard, P.guardMax); this.audio.sfx('hurt'); if (P.hp <= 0) { this.gameOver(); return; } }
      } else if (stv === 'hold' && !this._holdHint) { this._holdHint = true; UI.toast('封印石に触れている……離れるな'); setTimeout(() => { this._holdHint = false; }, 3000); }
      const G = this.world.eliteG;
      if (G && G.solved && !this._eliteWoke) this.wakeElite();
    }

    this.updateChainUI();
    this.legendTick(dt);
    this.updatePartyHud();
    // 鎖を外したら必ず身軽に戻す（以前は外した後も「押している」扱いが残り、撃てなかった）
    if (!this.coffin.chained) P.pushing = false;
    // 主人公の霊力
    const hh = this.party.hero;
    this.heroMp = Math.min(hh.maxMp, this.heroMp + hh.mpRegen * dt);
    // （以前はここで毎フレーム押下の受け口を足しており、押すたびに何重にも動いていた）
    const skb = document.getElementById('btn-skill');
    if (skb) {
      // 押せない状態（disabled）にすると押しても何も起きず理由も出ないため、見た目だけ変える
      const list = hh.activeSkills();
      const id = list.length ? list[(this._skillSel || 0) % list.length] : null;
      const sk = id ? SKILLS[id] : null;
      const cd = id ? (this.skillCd[id] || 0) - now : 0;
      const cost = sk ? this.skillCost(sk) : 0;
      const ok = !!sk && cd <= 0 && this.heroMp >= cost;
      const k = (id || '-') + (ok ? 1 : 0) + Math.ceil(Math.max(0, cd)) + '|' + Math.round(this.heroMp);
      if (k !== this._skKey) {
        this._skKey = k;
        skb.classList.toggle('wait', !ok); skb.classList.toggle('ready', ok);
        document.getElementById('sk-nm').textContent = sk ? sk.name : '技';
        document.getElementById('sk-mp').style.width = (sk ? Math.min(100, this.heroMp / Math.max(1, cost) * 100) : 0) + '%';
        document.getElementById('sk-cd').textContent = cd > 0 ? Math.ceil(cd) : '';
        const sel = document.getElementById('btn-sksel');
        if (sel) sel.hidden = list.length < 2;
      }
    }

    // 陽の化身
    this.solar.update(dt, P.pos, now);
    P.setSolar(this.solar.active);
    P.updateSolar(dt, now);
    if (this.solar.active) {
      P.invuln = Math.max(P.invuln, 0.3);      // 無敵を維持
      UI.solar(true, this.solar.remain);
      // 触れた不死者はその場で灰になる
      const burned = this.enemies.burnNear(P.pos.x, P.pos.z, 2.4, this._onKill);
      if (burned > 0) {
        this.audio.sfx('ash');
        this.particles.emit(P.pos, 10 * burned, { color: [1, 0.85, 0.35], size: 3.6, up: 2.6, yOff: 0.8 });
      }
    } else {
      UI.solar(false, 0);
    }
    const sb = document.getElementById('btn-solar');
    if (sb) sb.disabled = !this.solar.ready;
    const hb = document.getElementById('btn-heal');
    if (hb) {
      const C = charOf(this.party.companion), L = charOf(this.party.leader);
      const mode = C.role === 'healer' ? 'heal' : (L.role === 'healer' ? 'self' : 'burst');
      if (mode !== this._hbMode) { this._hbMode = mode; hb.dataset.mode = mode; const lab = hb.querySelector('span') || hb; lab.textContent = mode === 'heal' ? '祓い' : mode === 'self' ? '祈り' : '援護'; }
      const nowS = performance.now() / 1000;
      hb.classList.toggle('wait', mode === 'heal' ? this.miko.healCd > 0 : mode === 'self' ? (this._selfHealT || 0) > nowS : (this._burstCd || 0) > nowS);
    }
    this.companionFight(dt);

    // 敵
    this.enemies.update(dt, P.pos, this.world, this.audio, this._onKill);
    const killed = this.enemies.hitTest(this.bullets, this._onKill, this.audio);

    // 敵の弾・範囲攻撃
    const hshot = this.hostile.hitTest(P.pos.x, P.pos.y + 1.1, P.pos.z, 0.55);
    let hurtBy = hshot ? hshot.power : 0;
    for (const z of this.hostile.blasts) {
      this.particles.emit(new THREE.Vector3(z.x, 0.2, z.z), 18, { color: [1, 0.3, 0.3], size: 3.4, up: 3, spread: z.r * 1.4 });
      if (Math.hypot(P.pos.x - z.x, P.pos.z - z.z) < z.r) hurtBy = Math.max(hurtBy, z.power);
    }
    if (this.hostile.blasts.length) this.audio.sfx('hit');
    if (hurtBy && !this.solar.active) {
      const res = P.hurt(hurtBy, true);
      if (res === 'evade') UI.toast('かわした');
      else if (res) {
        this.stats.hits++;
        if (this.phase === Phase.PILE) this.pile.hitsTaken = (this.pile.hitsTaken || 0) + 1;
        UI.hp(P.hp, P.maxHp, P.guard, P.guardMax);
        this.audio.sfx('hurt');
        if (res === 'lost') this.line('hurt');
        if (P.hp <= 0) {
          if (this.phase === Phase.PILE) { this.failPurify(); return; }
          this.gameOver(); return;
        }
      }
    }

    // 中ボスの体力（近くにいる間だけ上に出す）
    if (this.phase === Phase.DUNGEON) {
      const el = this.eliteRef;
      const bh = document.getElementById('hud-boss');
      const show = el && !el.dead && Math.hypot(el.p.x - P.pos.x, el.p.z - P.pos.z) < 30;
      if (bh && show) {
        if (bh.hidden) { bh.hidden = false; const nm = bh.querySelector('.boss-name'); if (nm) nm.textContent = el.name || '中ボス'; }
        UI.bossBar(el.hp / el.maxHp, el.ward ? '守りの殻 ― 弾が通らない' : '中ボス');
      } else if (bh && !bh.hidden && this.eliteRef) bh.hidden = true;
    }

    // 被弾
    const hit = this.enemies.touching(P.pos.x, P.pos.z);
    if (hit) {
      const res = P.hurt(this.enemies.contactPower, false);
      if (res === 'evade') UI.toast('かわした');
      else if (res) {
        this.stats.hits++;
        UI.hp(P.hp, P.maxHp, P.guard, P.guardMax);
        this.audio.sfx('hurt');
        if (res === 'lost') this.line('hurt');
        if (res === 'lost' && P.hp <= 0) { this.gameOver(); return; }
      }
      if (hit.elite && hit.power && res && res !== 'evade') { /* 中ボスの体当たりは重い */ P.guard -= hit.power * 0.3; }
    }
    const mhit = this.enemies.touching(this.miko.pos.x, this.miko.pos.z);
    if (mhit && this.miko.stagger <= 0) {
      this.miko.knock();
      this.audio.sfx('hit');
      UI.toast('日和が打たれた');
      this.line('mikoHurt');
    }
    if (this.miko.sweep > 0) {
      this.enemies.pushAway(this.miko.pos.x, this.miko.pos.z, 1.8, this.miko.sweep * dt * 60);
    }

    // ボス
    if (this.phase === Phase.BOSS && this.boss.alive) {
      const act = this.boss.update(dt, P.pos, this.world, this.audio, p => this.onBossPhase(p));
      // 弾がボスに当たるか
      for (let i = this.bullets.list.length - 1; i >= 0; i--) {
        const b = this.bullets.list[i];
        if (b.probe) continue;
        const dx = b.p.x - this.boss.p.x, dz = b.p.z - this.boss.p.z;
        const dy = Math.max(0, Math.abs(b.p.y - this.boss.hitY) - this.boss.hitY * 0.6);
        const R = this.boss.hitR + b.r;
        if (dx * dx + dy * dy + dz * dz < R * R) {
          const ok = this.boss.takeHit(b.dmg * (b.pierce ? 6 : 3), b.pierce);
          this.particles.emit(new THREE.Vector3(this.boss.p.x, 1.4, this.boss.p.z), 5,
            { color: ok ? [1, 0.5, 0.4] : [0.6, 0.5, 0.8], size: 2.4 });
          this.audio.sfx('hit');
          if (!b.pierce) this.bullets.list.splice(i, 1);
          UI.bossBar(this.boss.hp / this.boss.maxHp);
          if (this.boss.hp <= 0) { this.onBossDead(); return; }
        }
      // P3：天井の窓を撃つ
        if (this.boss.phase === 3 && this.world.bossWindow && !this.world.bossWindow.broken) {
          const w = this.world.bossWindow;
          if (b.p.y > 3.2 && Math.hypot(b.p.x - w.x, b.p.z - w.z) < 3.0) {
            w.hp--; this.bullets.list.splice(i, 1);
            this.particles.emit(new THREE.Vector3(w.x, 4, w.z), 8, { color: [0.7, 0.8, 1], size: 2.6 });
            if (w.hp <= 0) {
              this.world.breakBossWindow();
              this.audio.sfx('refill');
              UI.toast('窓が割れた。光の柱に誘い込め');
            }
          }
        }
      }
      if (act === 'claw' && !this.solar.active && P.hurt(this.boss.power || 120, true)) {
        this.stats.hits++; UI.hp(P.hp, P.maxHp, P.guard, P.guardMax); this.audio.sfx('hurt');
        if (P.hp <= 0) { this.gameOver(); return; }
      }
    }

    const tb = document.getElementById('btn-talk');
    if (tb) {
      const near = (this.phase === Phase.SURFACE && this.town.built)
        ? this.town.near(P.pos.x, P.pos.z, 3.0) : null;
      tb.hidden = !near || !!this.talking;
      this._nearNpc = near;
    }

    // 進行の切り替え
    if (this.phase === Phase.SURFACE) {
      const e = this.world.entrance;
      // 頂上の祠だけが入口。ふもとで反応しないよう高さも見る
      if (e && Math.hypot(P.pos.x - e.x, P.pos.z - e.z) < e.r
          && Math.abs(P.pos.y - (e.y || 0)) < 3.0) {
        if (this.maxFloor > 1) {
          if (!this._floorsOpen) { this._floorsOpen = true; this.openFloors(); }
        } else this.enterDungeon();
        return;                    // この後のBGM判定に上書きされないよう抜ける
      }
      // 家の戸口：くぐると家の中へ場面が移る
      if (this._doorCool > 0) this._doorCool -= dt;
      const dr = this.town.doorAt && this.town.doorAt(P.pos.x, P.pos.z);
      if (dr && !(this._doorCool > 0) && !this.talking) { this.enterInterior(dr); return; }
      const sc = this.world.sanctuary;
      const inSanct = sc && Math.hypot(P.pos.x - sc.x, P.pos.z - sc.z) < sc.r;
      if (inSanct !== this._inSanct) {
        this._inSanct = inSanct;
        this.audio.startBGM(inSanct ? 'sacred' : 'surface');
        if (inSanct) UI.toast('祓いの聖域　――　墓と結界に囲まれた場所', 3200);
      }
      UI.objective(inSanct ? '聖域　――　浄化の陽輪盤がある'
        : ('陽力 ' + Math.round(this.sun.value) + '％／遺跡は南の彼方'));
    } else if (this.phase === Phase.DUNGEON) {
      const r = this.world.bossRoom;
      const doorOpen = !this.world.grandDoor || this.world.grandDoor.open;
      if (doorOpen && r && Math.hypot(P.pos.x - r.x, P.pos.z - r.z) < Math.max(r.w, r.d) * 0.35) {
        this.enterBoss();
      }
      // 仕掛け（鍵・扉・宝箱）
      const acts = this.world.interact(P.pos.x, P.pos.z, this.hasKey);
      acts.forEach(a => {
        if (a === 'key') {
          // 地面の鍵は廃止。中ボスからのみ手に入る
        } else if (a === 'door') {
          this.audio.sfx('phase');
          UI.toast('封印が解けた');
        } else if (a === 'grand') {
          this.openGrandChest();
        } else if (a === 'chest') {
          this.audio.sfx('good');
          const exp = 120 + this.floor * 60;
          this.grantExp(exp);
          this.line('chest');
          const gid = rollGear(this.floor, this.party.hero.get('LUK'));
          if (gid && this.party.hero.pick(gid)) {
            UI.toast('宝を開けた　' + GEAR[gid].name + ' を手に入れた（経験 ' + exp + '）', 3600);
          } else {
            UI.toast('宝を開けた（経験 ' + exp + '）');
          }
          Party.save(this.party);
        }
      });
      // 豪華な大扉（鍵で開く）
      const gd = this.world.grandDoor;
      const nearDoor = gd && !gd.open && Math.hypot(P.pos.x - gd.x, P.pos.z - gd.z) < 11.0;
      this._nearDoor = nearDoor;
      const kb = document.getElementById('btn-key');
      if (kb) kb.hidden = !(nearDoor && this.hasKey);
      if (nearDoor && !this.hasKey && !this._doorHint) {
        this._doorHint = true;
        UI.toast('固く閉ざされた大扉。鍵穴が光っている。封印の仕掛けを解き、中ボスを討て', 4000);
        setTimeout(() => { this._doorHint = false; }, 6000);
      }
      if (false) {
        if (this.hasKey) {
          if (this.world.openGrandDoor()) {
            this.hasKey = false;
            this.audio.sfx('phase');
            this.particles.emit(new THREE.Vector3(gd.x, 3, gd.z), 60,
              { color: [1, 0.85, 0.5], size: 4.4, up: 2.6 });
            UI.toast('大扉が軋みながら開いてゆく……', 4000);
            this.voice.say(null, 'hero', { segments: [{ t: '開いた……', p: 1.0, r: 0.95, gap: 240 }, { t: '行くぞ、日和！', p: 1.1, r: 1.1 }] });
            // 主は広間の中央で待っている
            const st = this.world.bossStand;
            if (st) { (this.boss.powerK = this.bossPowerK(), this.boss.setFloor(this.floor)); this.boss.spawn(st.clone()); this.boss.alive = false; this.boss.group.visible = true; }
          }
        } else if (!this._doorHint) {
          this._doorHint = true;
          UI.toast('固く閉ざされた大扉。中ボスを討てば鍵が手に入る', 4000);
          setTimeout(() => { this._doorHint = false; }, 6000);
        }
      }

      // 一時記録の祠
      const rs = this.world.rest;
      if (rs && Math.hypot(P.pos.x - rs.x, P.pos.z - rs.z) < rs.r) {
        this._restHold = (this._restHold || 0) + dt;
        if (this._restHold > 1.0 && (!this.checkpoint || this.checkpoint.floor !== this.floor)) {
          this._restHold = 0;
          this.checkpoint = { floor: this.floor };
          this.player.hp = this.player.maxHp;
          this.player.guard = this.player.guardMax;
          this.heroMp = this.party.hero.maxMp;
          this.miko.mp = this.miko.maxMp;
          UI.hp(this.player.hp, this.player.maxHp, this.player.guard, this.player.guardMax);
          this.saveProgress();
          this.audio.sfx('refill');
          UI.toast('栞を挟んだ　――　次はこの階から始められる', 3600);
        }
      } else this._restHold = 0;

      // 光の罠
      const hz = this.world.onHazard(P.pos.x, P.pos.z);
      if (hz && !this.solar.active) {
        const res = P.hurt(60, true);
        if (res === 'lost' || res === 'guard') {
          UI.hp(P.hp, P.maxHp, P.guard, P.guardMax); this.audio.sfx('hurt');
          if (P.hp <= 0) { this.gameOver(); return; }
        }
      }

      // 入口（最初の部屋の光の輪）に戻れば地上へ引き返せる
      const ex = this.world.exit;
      if (ex && Math.hypot(P.pos.x - ex.x, P.pos.z - ex.z) < ex.r) {
        if (!this._exitHint) {
          this._exitHint = true;
          UI.toast('光の輪の上で少し待つと地上へ戻れます');
        }
        this._exitHold = (this._exitHold || 0) + dt;
        if (this._exitHold > 1.2) {
          this._exitHold = 0; this._exitHint = false;
          this.enterSurface();
          UI.toast('地上へ戻った');
        }
      } else { this._exitHold = 0; this._exitHint = false; }
    } else if (this.phase === Phase.SEAL) {
      const d = Math.hypot(P.pos.x - this.coffin.p.x, P.pos.z - this.coffin.p.z);
      if (this.coffin.state === 'core' && d < 2.4) {
        this.coffin.startQte();
        UI.objective('円が縮みきる瞬間に合わせよ（残り ' + (4 - this.coffin.sealTry + 1) + '）');
      }
      if (this.coffin.state === 'carry') {
        this.phase = Phase.CARRY;
        UI.objective('棺を出口まで運べ（「鎖」ボタンで掛け外し）');
        UI.toast('封印 ' + this.coffin.sealHits + '/4');
        // 運搬中の追加湧き
        this.spawnT = 4;
      }
    } else if (this.phase === Phase.CARRY) {
      // 鎖は「鎖」ボタン（V キー）で掛け外し。掛けたまま歩けば棺が付いてくる。撃つのは自由
      P.pushing = this.coffin.chained;
      if (this.coffin.chained) {
        this.coffin.drag(P.pos.x, P.pos.z, dt, this.world);
        this.coffin.drawChain(P.pos.x, P.pos.z);
      }
      // 棺への攻撃
      const atk = this.enemies.touching(this.coffin.p.x, this.coffin.p.z);
      if (atk && !this._coffinCd) {
        this._coffinCd = 1.2;
        if (this.coffin.damage()) {
          UI.toast('封印が緩んだ。もう一度封じよ');
          this.coffin.state = 'core'; this.coffin.core.visible = true;
          this.coffin.box.visible = false; this.coffin.sealTry = 0;
          this.phase = Phase.SEAL;
        } else UI.toast('棺が狙われている');
        this.audio.sfx('hit');
      }
      if (this._coffinCd) this._coffinCd = Math.max(0, this._coffinCd - dt);
      // 追加湧き
      this.spawnT -= dt;
      if (this.spawnT <= 0) {
        this.spawnT = 6;
        const sp = this.world.spawnPoints[Math.floor(Math.random() * this.world.spawnPoints.length)];
        if (sp) this.enemies.spawn(Math.random() < 0.5 ? EnemyKind.WALKER : EnemyKind.RUNNER, sp);
      }
      // 出口へ
      const ex = this.world.exit;
      if (ex && Math.hypot(this.coffin.p.x - ex.x, this.coffin.p.z - ex.z) < ex.r) {
        this.enterPile();
      }
    } else if (this.phase === Phase.PILE) {
      const pl = this.pile;

      // ① 棺を鎖で曳いて台座へ。乗せると固定される
      if (pl.step === Step.WAIT) {
        P.pushing = this.coffin.chained;
        if (this.coffin.chained) {
          this.coffin.drag(P.pos.x, P.pos.z, dt, this.world);
          this.coffin.drawChain(P.pos.x, P.pos.z);
        }
        this.coffin.group.position.copy(this.coffin.p);
        if (pl.onSocket(this.coffin.p)) {
          this.coffin.release();
          this.coffin.p.copy(pl.socket);
          this.coffin.group.position.copy(this.coffin.p);
          pl.lock();
          this.audio.sfx('seal');
          this.particles.emit(pl.socket, 24, { color: [1, 0.9, 0.6], size: 3.4, up: 2.2, yOff: 0.6 });
          UI.toast('棺が鉤爪で固定された。四基の照射機を撃て', 3800);
          this.voice.say(null, 'hero', { segments: [{ t: '据えたぞ。', p: 1.05, r: 1.1, gap: 140 }, { t: '照射機だ！', p: 1.12, r: 1.15 }] });
        }
        UI.objective('棺を陣の中心へ運べ（「鎖」ボタンで掛け外し）');
      }

      // ② 照射機を撃って棺へ向ける
      else if (pl.step === Step.LOCKED) {
        for (let i = this.bullets.list.length - 1; i >= 0; i--) {
          const bb = this.bullets.list[i];
          const hit = pl.hitEmitter(bb.p.x, bb.p.z, bb.probe ? 0.14 : (bb.pierce ? 0.34 : 0.12));
          if (hit) {
            this.bullets.list.splice(i, 1);
            if (hit.full) continue;
            const e = pl.emitters[hit.index];
            this.particles.emit(new THREE.Vector3(pl.socket.x + e.x, 2.5, pl.socket.z + e.z), hit.aimed ? 30 : 6,
              { color: [1, 0.95, 0.7], size: hit.aimed ? 3.6 : 2.2, up: 1.6 });
            if (hit.aimed) {
              this.audio.sfx('refill');
              if (hit.left === 0) {
                UI.toast('四基すべてが棺を捉えた。陣の下端（集光台）へ', 4000);
                this.voice.say(null, 'hero', { segments: [{ t: '全機、', p: 1.05, r: 1.15, gap: 120 }, { t: '照準よし！', p: 1.12, r: 1.1 }] });
              } else UI.toast('ゲージが満ち、照射機が棺へ倒れた（残り ' + hit.left + '）');
            } else this.audio.sfx('hit');
          }
        }
        const gsum = pl.emitters.map(e => Math.round(e.gauge * 100) + '%').join(' ');
        UI.objective('照射機に陽光弾を当て、ゲージを満たせ（' + pl.aimedCount + '/4）　' + gsum);
      }

      // ③ 集光台で陽を集める
      else if (pl.step === Step.READY) {
        if (pl.onFocus(P.pos.x, P.pos.z)) {
          const c = pl.gather(dt, this.sun.value);
          P.charging = Math.min(1, c);          // 溜めの所作を借りる
          if (c >= 1) {
            P.charging = 0;
            this.audio.sfx('purify');
            UI.shout('陽 よ 、 満 ち よ');
            this.voice.say(null, 'hero', { style: 'shout', segments: [{ t: '陽よ、', p: 1.0, r: 0.8, gap: 160 }, { t: '満ちよ！', p: 0.9, r: 0.62 }] });
            this.particles.emit(pl.focusPos, 40, { color: [1, 0.98, 0.8], size: 4.4, up: 3.4, life: 1.6 });
            const bh = document.getElementById('hud-boss');
            if (bh) { bh.hidden = false; const nm = bh.querySelector('.boss-name'); if (nm) nm.textContent = (this.boss.lordName || '主') + 'の思念体'; }
            UI.cutin('思 念 体 が 現 れ た', 1200);
            UI.toast('主の思念体が照射機を一基ずつ黒ずませる。紫の機を撃って戻せ。反発の弾は避けよ', 5200);
          }
          UI.objective('陽を集めている……　' + Math.round(pl.charge * 100) + '％');
        } else {
          P.charging = 0;
          UI.objective('陣の下端（集光台）に立て');
        }
      }

      // ④ 浄化
      else if (pl.step === Step.PURIFY) {
        for (let i = this.bullets.list.length - 1; i >= 0; i--) {
          const bb = this.bullets.list[i];
          const r = pl.hitEmitter(bb.p.x, bb.p.z, bb.probe ? 0.14 : (bb.pierce ? 0.34 : 0.12));
          if (!r) continue;
          this.bullets.list.splice(i, 1);
          if (r.clean) continue;
          const e = pl.emitters[r.index];
          this.particles.emit(new THREE.Vector3(pl.socket.x + e.x, 3, pl.socket.z + e.z), r.restored ? 30 : 6,
            { color: [1, 0.95, 0.7], size: 3, up: 2 });
          if (r.restored) {
            this.audio.sfx('refill');
            UI.toast('輝きが戻った！　主は別の機を狙っている', 2400);
          } else this.audio.sfx('hit');
        }
        const left = Math.round((1 - pl.hp / 100) * 100);
        UI.bossBar(pl.hp / 100, '浄化 ' + left + '％' + (pl.darkIdx >= 0 ? '　― 黒ずみで止まりかけている' : ''));
        UI.objective(pl.darkIdx >= 0 ? '紫に黒ずんだ照射機を撃ち、ゲージを戻せ！' : '浄化中　―　反発の弾を避けよ（HPが尽きるとやり直し）');
      }

      if (pl.done) this.finishPile();
    }
  }

  /** 浄化に失敗：照射機からやり直し */
  async failPurify() {
    if (this._failing) return;
    this._failing = true;
    this.hostile.clear();
    this.pile.fail();
    this.player.hp = this.player.maxHp; this.player.guard = this.player.guardMax;
    this.player.invuln = 2.5;
    UI.hp(this.player.hp, this.player.maxHp, this.player.guard, this.player.guardMax);
    const bh = document.getElementById('hud-boss'); if (bh) bh.hidden = true;
    this.audio.sfx('bad');
    await UI.cutin('浄 化 失 敗', 1500);
    UI.toast('思念体に押し返された。照射機のゲージを満たし直せ', 4000);
    this._failing = false;
  }

  /** 仕掛けが解け、中ボスが目覚める */
  async wakeElite() {
    this._eliteWoke = true;
    const G = this.world.eliteG;
    const B = this.world.biome;
    const ids = (B && B.elites) || ['deathknight'];
    const id = ids[(this.floor - 1) % ids.length];
    this.world.releaseGimmick();
    this.audio.sfx('phase');
    this.particles.emit(G.spot, 80, { color: [1, 0.3, 0.4], size: 4.6, up: 4, life: 1.8 });
    this.eliteRef = this.enemies.spawnElite(G.spot.clone(), this.floor, id);
    UI.cutin('封 印 が 解 け た ― ' + ELITES[id].name, 1500);
    UI.objective(ELITES[id].name + 'を討ち、大扉の鍵を奪え');
    this.voice.say(null, 'hero', { segments: [{ t: '来るぞ、', p: 1.0, r: 1.05, gap: 120 }, { t: '日和、下がってろ！', p: 1.08, r: 1.12 }] });
  }

  /** 主が眷属を呼ぶ */
  summonAround(p, n) {
    if (this.enemies.alive > 14) return;
    const B = this.world.biome;
    const roster = (B && B.roster) || [EnemyKind.WALKER];
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const q = new THREE.Vector3(p.x + Math.cos(a) * 3.5, 0, p.z + Math.sin(a) * 3.5);
      this.world.resolve(q, 0.6);
      this.enemies.spawn(roster[Math.floor(Math.random() * roster.length)], q);
      this.particles.emit(q, 14, { color: [0.6, 0.2, 0.5], size: 3, up: 2 });
    }
  }

  /** 追尾弾の行き先 */
  seekTarget(b) {
    if (this.phase === Phase.BOSS && this.boss.alive) return new THREE.Vector3(this.boss.p.x, this.boss.hitY, this.boss.p.z);
    if (this.phase === Phase.PILE && this.pile.darkIdx >= 0) {
      const e = this.pile.emitters[this.pile.darkIdx];
      return new THREE.Vector3(this.pile.socket.x + e.x, 3, this.pile.socket.z + e.z);
    }
    return this.enemies.nearest(b.p, 16, 0.2, b.d);
  }

  /**
   * 銃以外の武器の攻撃。
   * 近接は扇形／直線の判定で当て、遠隔は弾・矢・投擲を放つ。
   * charged: 溜めの大技（近接は回転斬り、遠隔は連撃）
   */
  attack(charged) {
    const W = WEAPONS[this.wtype];
    if (!W) return;
    const P = this.player, h = this.party.hero;
    const cost = this.solar.active ? 0 : (charged ? CHARGE_COST * 0.6 : W.cost);
    if (cost > 0 && !this.sun.consume(cost)) {
      this.audio.sfx('empty');
      UI.toast('陽力が足りない。天窓を探せ');
      this.shotCd = 0.4;
      return;
    }
    const job = JOBS[h.job];
    const fit = !!(job && job.arms && job.arms.indexOf(W.id) >= 0);   // 得意な武器
    let mul = (this.solar.active ? SOLAR_DMG_MUL : 1) * (W.stat === 'MATK' ? h.matkMul : h.atkMul) * (fit ? 1.2 : 1);
    const crit = Math.random() < this.critRateOf() + (W.crit || 0);
    if (crit) mul *= this.critMulOf();
    const dmg = W.dmg * mul * (charged ? 2.6 : 1);
    // 狙い（近くの敵へ少し寄せる）
    let dir = P.aim.clone();
    const help = this.enemies.assistAim(new THREE.Vector3(P.pos.x, 1.3, P.pos.z), P.aim, W.kind === 'melee' ? 0.5 : 0.2);
    if (help) { dir.set(help.x, 0, help.z).normalize(); P.aim.copy(dir); }
    const yaw = Math.atan2(dir.x, dir.z);
    const step = this._combo++;
    this.shotCd = W.cd * h.fireRateMul * (fit ? 0.9 : 1) * (charged ? 2.2 : 1);

    if (W.kind === 'melee') {
      let opts = {};
      let shape = W.shape;
      // 忍者刀：駆けながら振ると居合の一閃
      if (W.dashLine && P.dashT > 0) { opts = { range: W.dashLine, width: 1.4 }; shape = 'line'; }
      if (charged) { opts = { range: W.range * 1.35, arc: Math.PI, width: W.width }; shape = 'arc'; }
      const lw = this.lg && this.lg.w;
      const WW = Object.assign({}, W, { shape });
      if (lw && lw.ab === 'giant') { WW.range = W.range * 1.5; if (opts.range) opts.range *= 1.5; if (WW.width) WW.width *= 1.4; }
      const hits = this.enemies.strike(P.pos.x, P.pos.z, dir.x, dir.z, WW, dmg, this._onKill, this.audio, opts);
      hits.forEach(e => this.legendHit(e, dmg));
      if (lw && lw.ab === 'wave') {   // 斬撃の波
        this.bullets.fire(new THREE.Vector3(P.pos.x, 1.2, P.pos.z), dir, { speed: 24, life: 0.7, pierce: true, dmg: dmg * 0.9, r: 0.9, look: 'wave', grow: 1.6 });
      }
      // 主にも届く
      if (this.phase === Phase.BOSS && this.boss.alive) {
        const range = (opts.range || W.range);
        if (inShape(P.pos.x, P.pos.z, dir.x, dir.z, this.boss.p.x, this.boss.p.z, shape, range,
          shape === 'line' ? (opts.width || W.width) : (opts.arc || W.arc), this.boss.hitR)) {
          const ok = this.boss.takeHit(dmg * 3, charged);
          this.particles.emit(new THREE.Vector3(this.boss.p.x, this.boss.hitY, this.boss.p.z), 8, { color: ok ? [1, 0.5, 0.4] : [0.6, 0.5, 0.8], size: 2.6, yOff: 0 });
          UI.bossBar(this.boss.hp / this.boss.maxHp);
          if (this.boss.hp <= 0) this.onBossDead();
        }
      }
      // 仕掛け・罅・照射機にも届くよう、見えない当たりを先端へ走らせる
      const reach = (opts.range || WW.range);
      this.bullets.fire(new THREE.Vector3(P.pos.x, 1.3, P.pos.z), dir, { probe: true, speed: 70, life: reach / 70, r: 0.6, dmg: 0 });
      // 見た目
      const col = crit ? 0xffe070 : (this.solar.active ? 0xffc040 : this.fxColor());
      if (hits.length) this.impact(crit || charged ? 0.26 : 0.08, crit || charged ? 0.05 : 0.02);
      if (charged) {
        this.slash.arc(P.pos, yaw, reach, Math.PI, col, false, 1.1);
        this.slash.ring(P.pos, reach, col);
        P.playAttack('swing', step);
        P.body.rotation.y = 0;
      } else if (shape === 'line') {
        this.slash.line(P.pos, yaw, opts.range || W.range, opts.width || W.width, col);
        P.playAttack(W.anim === 'iai' ? 'iai' : W.anim, step);
      } else {
        this.slash.arc(P.pos, yaw, W.range, W.arc, col, step % 2 === 1);
        P.playAttack(W.anim, step);
      }
      // 鈍器は地を打ち、周りも揺らす
      if (W.quake) {
        const fwd = new THREE.Vector3(P.pos.x + dir.x * 1.6, 0, P.pos.z + dir.z * 1.6);
        this.slash.ring(fwd, W.quake, 0xffb050);
        this.enemies.burnNear && this.enemies.list.forEach(e => {
          if (!e.dead && !e.elite && Math.hypot(e.p.x - fwd.x, e.p.z - fwd.z) < W.quake) e.stagger = Math.max(e.stagger, W.stun || 0.8);
        });
        this.particles.emit(fwd, 16, { color: [0.8, 0.7, 0.5], size: 3, up: 1.4, spread: 3, yOff: 0.1 });
      }
      this.audio.sfx(hits.length ? 'slashHit' : 'slash');
      if (crit && hits.length) UI.toast('会心！', 700);
      return;
    }

    // ── 遠隔（杖・弓・本・楽器・手裏剣） ──
    const pr = W.proj;
    const from = P.muzzleWorld();
    const lw = this.lg && this.lg.w;
    const n = (pr.count || 1) * (charged ? 3 : 1) * (lw && lw.ab === 'multi' ? (pr.count > 1 ? 2 : 3) : 1);
    for (let i = 0; i < n; i++) {
      const spread = pr.spread || (charged ? 0.18 : 0);
      const a = n === 1 ? 0 : (i - (n - 1) / 2) * (spread || 0.12) * (n > 4 ? 0.6 : 1);
      const d = dir.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), a);
      const bo = { speed: pr.speed, life: pr.life, r: pr.r * (lw && lw.ab === 'giant' ? 1.8 : 1), dmg, pierce: pr.pierce || (lw && lw.ab === 'giant'), look: pr.look,
        homing: pr.homing, boomerang: pr.boomerang, grow: pr.grow };
      this.legendShot(bo);
      this.bullets.fire(from, d, bo);
    }
    P.playAttack(W.anim, step);
    this.audio.sfx(W.id === 'bow' ? 'arrow' : W.id === 'lute' ? 'strum' : W.id === 'shuriken' ? 'throw' : 'shot');
    this.particles.emit(from, 4, { color: [1, 0.92, 0.6], size: 2, up: 0.3, yOff: 0 });
  }

  enterPile() {
    this.phase = Phase.PILE;
    this.world.buildSurface();
    const sp = this.world.purifierSpot ? this.world.purifierSpot.clone() : new THREE.Vector3(-52, 0, 0);
    this.player.reset(new THREE.Vector3(sp.x, 0, sp.z + 18));
    this.miko.reset(new THREE.Vector3(sp.x, 0, sp.z + 18));
    this.audio.startBGM('sacred');
    this._inSanct = true;
    this.surfaceLights();
    this.enemies.clear();
    this.pile.place(this.world.purifierSpot ? this.world.purifierSpot.clone() : new THREE.Vector3(-52, 0, 0));
    const sp2 = this.world.purifierSpot ? this.world.purifierSpot : new THREE.Vector3(-52, 0, 0);
    this.coffin.p.set(sp2.x + 8, 0, sp2.z + 9);
    this.coffin.group.position.copy(this.coffin.p);
    this.pile.begin(this.sun.value);
    this.pile.power = Math.round(90 * (1 + (this.floor - 1) * 0.2));
    this.pile.setWraith(this.boss.makeWraith());
    this.hostile.clear();
    const bh2 = document.getElementById('hud-boss');
    if (bh2) bh2.hidden = true;
    UI.objective('棺を陣の中心へ運べ（「鎖」ボタンで掛け外し）');
    UI.toast('聖域の陽輪盤。棺を据え、四基の照射機のゲージを陽光弾で満たせ', 5200);
    this.voice.say(null, 'hero', { segments: [{ t: '浄めるぞ、', p: 1.0, r: 1.05, gap: 150 }, { t: '日和！', p: 1.1, r: 1.1 }] });
  }

  /**
   * 黄金の宝箱の中身：主人公に種類の違うレア武器を三つ・レア防具・レア飾り（初回は伝説の三点も）、
   * 日和にもレアな装束を二つ。持っていない物を優先し、重なった分は陽貨に替える。
   */
  openGrandChest() {
    const H = this.party.hero, M = this.party.miko;
    const ids = Object.keys(GEAR);
    const shuffle = a => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
    const pickFrom = (pool, owner, n, distinctType) => {
      const out = [], types = {};
      const fresh = shuffle(pool.filter(id => owner.bag.indexOf(id) < 0));
      const old = shuffle(pool.filter(id => owner.bag.indexOf(id) >= 0));
      for (const id of fresh.concat(old)) {
        if (out.length >= n) break;
        const t = distinctType ? wtypeOf(id) : 0;
        if (distinctType && types[t]) continue;
        types[t] = 1; out.push(id);
      }
      return out;
    };
    const heroW = ids.filter(id => { const g = GEAR[id]; return g.slot === 'weapon' && (g.who || 'hero') === 'hero' && g.rare >= 3; });
    const loot = [];
    ['w5', 'a5', 't5'].forEach(id => { if (H.bag.indexOf(id) < 0) loot.push(['hero', id]); });
    pickFrom(heroW.filter(id => id !== 'w5'), H, 3, true).forEach(id => loot.push(['hero', id]));
    // 防具・護符は、まだ持っていない伝説の品を優先（無ければレア）
    const firstNew = (ids2, fallback) => { const nw = ids2.filter(id => H.bag.indexOf(id) < 0 && !loot.some(l => l[1] === id)); return nw.length ? pickFrom(nw, H, 1) : pickFrom(fallback, H, 1); };
    firstNew(['a5', 'a6', 'a7', 'a8'], ['a3', 'a4']).forEach(id => loot.push(['hero', id]));
    firstNew(['t5', 't6', 't7', 't8'], ['t3', 't4']).forEach(id => loot.push(['hero', id]));
    pickFrom(ids.filter(id => GEAR[id].who === 'miko' && GEAR[id].rare >= 3), M, 2).forEach(id => loot.push(['miko', id]));
    let bonus = 0;
    const RN = ['', '★', '★★', '★★★', '★★★★', '伝説'];
    const html = loot.map(([who, id], i) => {
      const g = GEAR[id];
      const fresh = this.party[who].pick(id);
      if (!fresh) bonus += 300 * g.rare;
      const icon = g.slot === 'weapon' ? (who === 'miko' ? '幣' : WEAPONS[wtypeOf(id)].icon) : g.slot === 'armor' ? '衣' : '飾';
      const kind = (who === 'miko' ? '日和・' : '') + (g.slot === 'weapon' ? (who === 'miko' ? '祭具' : WEAPONS[wtypeOf(id)].name) : g.slot === 'armor' ? '防具' : '飾り');
      return '<div class="loot-it r' + g.rare + (fresh ? '' : ' dup') + '" style="animation-delay:' + (i * 0.12) + 's"><b>' + icon + '</b><span>' + g.name +
        '<i>' + kind + '　' + RN[g.rare] + (fresh ? '' : '　（所持・陽貨に）') + '</i>' + (g.legend ? '<em>✦ ' + g.legend + '</em>' : '') + '</span></div>';
    }).join('');
    this.coin += bonus;
    Party.save(this.party);
    this.saveProgress && this.saveProgress();
    const el = document.getElementById('loot-list');
    if (el) el.innerHTML = html + (bonus ? '<div class="loot-it"><b>貨</b><span>陽貨 ' + bonus + '<i>重なった品の代わり</i></span></div>' : '');
    UI.show('loot');
    this.audio.sfx('purify');
    this.line('chest');
    UI.shout('黄 金 の 宝');
  }

  /** 撃破時の処理はひとつにまとめ、どの倒し方でも同じように働かせる */
  onKill(e) {
    this.stats.kills++;
    this.audio.sfx('ash');
    // 階が深いほど、レアなら大きく
    const gain = Math.round((2 + this.floor) * (e.rare ? 12 : 1) * (e.elite ? 8 : 1) * this.fortuneK());
    this.coin += gain;
    if (this.guild) { this.guild.onEvent('kill', 1); this.guild.onEvent('coin', gain); if (e.rare) this.guild.onEvent('rare', 1); if (e.elite && !e.golden) this.guild.onEvent('elite', 1); }
    if (e.golden) {
      const exp = Math.round(9000 * (1 + (this.floor - 1) * 0.8));
      this.grantExp(exp);
      this.coin += 1500 + this.floor * 400;
      // 豪華な宝箱が、隠しの間の中央（無ければ倒れた場所）に現れる
      const sc = this.world.secret;
      const cx = sc ? sc.roomX : e.p.x, cz = sc ? sc.roomZ : e.p.z;
      if (this.world.addGrandChest) this.world.addGrandChest(cx, cz);
      this.enemies.pushAway && this.enemies.pushAway(cx, cz, 2.5, 1);
      this.particles.emit(new THREE.Vector3(e.p.x, 2, e.p.z), 120,
        { color: [1, 0.88, 0.35], size: 5.4, up: 4, life: 2.2 });
      this.audio.sfx('purify');
      UI.shout('黄 金 の 守 り 手 を 討 っ た');
      this.voice.say(null, 'hero', { style: 'shout',
        segments: [{ t: '見ろ、', p: 1.0, r: 0.95, gap: 200 }, { t: '黄金の宝箱だ！', p: 1.1, r: 1.08 }] });
      UI.toast('経験 ' + exp.toLocaleString() + '　――　黄金の宝箱が現れた。近づいて開けよ', 6000);
      this.goldenRef = null;
    } else if (e.elite) {
      this.hasKey = true;
      this.audio.sfx('refill');
      this.particles.emit(new THREE.Vector3(e.p.x, 1.5, e.p.z), 44,
        { color: [1, 0.85, 0.35], size: 4.2, up: 3 });
      UI.toast((e.name || '中ボス') + 'を討った　――　大扉の鍵を手に入れた', 4200);
      UI.shout('鍵 を 得 た');
      const bh = document.getElementById('hud-boss'); if (bh && this.phase === Phase.DUNGEON) bh.hidden = true;
      this.voice.say(null, 'hero', { segments: [{ t: '鍵だ！', p: 1.12, r: 1.2, gap: 140 }, { t: '主の間へ行くぞ', p: 1.02, r: 1.05 }] });
      this.grantExp(Math.round(260 * (1 + (this.floor - 1) * 0.6)));
    }
    const base = specOf(e.kind).exp * (1 + (this.floor - 1) * 0.45);
    this.grantExp(Math.round(base * (e.rare ? 9 : 1)));
    if (e.rare) {
      this.particles.emit(new THREE.Vector3(e.p.x, e.y + 1, e.p.z), 30,
        { color: [0.6, 1, 0.82], size: 4, up: 3, life: 1.6 });
      const gid = rollGear(this.floor + 3, this.party.hero.get('LUK'));
      if (gid && this.party.hero.pick(gid)) {
        UI.toast('稀なる者を祓った　' + GEAR[gid].name + ' を得た', 3800);
        this.voice.say(null, 'hero', { segments: [{ t: 'すげぇ、', p: 1.15, r: 1.25, gap: 100 }, { t: 'いい物だ！', p: 1.1, r: 1.15 }] });
      } else UI.toast('稀なる者を祓った');
      Party.save(this.party);
    } else if (Math.random() < 0.05 + this.floor * 0.012) {
      const who = Math.random() < 0.3 ? 'miko' : 'hero';
      const gid = rollGear(this.floor, this.party.hero.get('LUK'), who);
      if (gid && this.party[who].pick(gid)) {
        UI.toast(GEAR[gid].name + ' を拾った' + (who === 'miko' ? '（日和の装備）' : ''), 2600);
        Party.save(this.party);
      }
    }
  }

  /** 経験値を配る（巫女は7割） */
  grantExp(n) {
    n = Math.round(n * this.fortuneK());
    const up1 = this.party.hero.gain(n);
    const up2 = this.party.miko.gain(Math.floor(n * 0.7));
    if (up1 || up2) {
      this.applyStats();
      Party.save(this.party);
      const who = [];
      if (up1) who.push('狩人 Lv.' + this.party.hero.lv);
      if (up2) who.push('日和 Lv.' + this.party.miko.lv);
      UI.shout('位 が 上 が っ た');
      this.line('levelUp');
      UI.toast(who.join('　／　') + '　（陣中帳で割り振れます）', 3600);
      this.audio.sfx('good');
    }
  }

  /** 銃を撃つ。構え（通常・連射・二丁・腰だめ）で撃ち方が変わる */
  fire(charged) {
    const cost = this.solar.active ? 0 : (charged ? CHARGE_COST : SHOT_COST);
    if (cost > 0 && !this.sun.consume(cost)) {
      this.audio.sfx('empty');
      UI.toast('陽力が足りない。天窓を探せ');
      this.shotCd = 0.3;
      return;
    }
    const P = this.player;
    const S = GUN_STANCES[this.stance] || GUN_STANCES.normal;
    // 二丁は左右の銃口を交互に
    const left = !charged && S.dual && (this._combo++ % 2 === 1);
    const from = P.muzzleWorld(left);
    let dir = P.aim.clone();
    const help = this.enemies && this.enemies.assistAim
      ? this.enemies.assistAim(from, P.aim, 0.20) : null;
    if (help) dir = new THREE.Vector3(help.x, help.y, help.z);
    // 連射・腰だめは散る
    const sp = charged ? 0 : S.spread * (S.ramp ? (0.4 + this._rapidK) : 1);
    if (sp) dir.applyAxisAngle(new THREE.Vector3(0, 1, 0), (Math.random() - 0.5) * sp * 2);
    const h = this.party.hero;
    const job = JOBS[h.job];
    const fit = !!(job && job.arms && job.arms.indexOf('gun') >= 0);
    let mul = this.solar.active ? SOLAR_DMG_MUL : 1;
    mul *= charged ? h.matkMul : h.atkMul;
    mul *= charged ? 1 : S.dmg;
    if (fit) mul *= 1.1;
    if (Math.random() < this.critRateOf()) { mul *= this.critMulOf(); this._crit = true; } else this._crit = false;
    const bo = charged
      ? { speed: 46, life: 1.4, pierce: true, dmg: 4 * mul, r: 0.4 }
      : { speed: 34 * S.speed, life: 1.2, dmg: 1 * mul, r: 0.2 };
    this.legendShot(bo);
    const lw = this.lg && this.lg.w;
    if (lw && lw.ab === 'multi') [-0.14, 0.14].forEach(a => this.bullets.fire(from, dir.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), a), Object.assign({}, bo)));
    this.bullets.fire(from, dir, bo);
    P.muzzleFlash(charged);
    P.playAttack('shoot', 0);
    this.audio.sfx(charged ? 'beam' : 'shot');
    // 連射は撃ち続けるほど間隔が縮む
    if (S.ramp && !charged) this._rapidK = Math.min(1, this._rapidK + 0.08);
    const rampK = S.ramp ? (1 - this._rapidK * 0.45) : 1;
    this.shotCd = (charged ? 0.5 : 0.14 * S.cd * rampK) * h.fireRateMul;
    this.particles.emit(from, charged ? 10 : 3, { color: [1, 0.92, 0.6], size: charged ? 3 : 1.8, up: 0.3, yOff: 0 });
  }
}

/* ── 起動 ─────────────────────────────── */
const game = new Game();
window.__g = game;   // 検証・デバッグ用
game.boot().catch(e => {
  const msg = (e && e.message) ? e.message : String(e);
  if (window.__solFail) window.__solFail('起動に失敗しました：' + msg);
  try { UI.init(); UI.toast('起動に失敗しました：' + msg, 8000); } catch (x) {}
  console.error(e);
});

if ('serviceWorker' in navigator) {
  addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
}
