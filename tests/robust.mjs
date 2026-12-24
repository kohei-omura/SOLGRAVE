/* 壊れた・古い保存データでも、必ず起動して遊び始められるか */
import { withGame } from './harness.mjs';
export const name = '壊れた保存データからの起動';
const KEYS = ['solgrave_cfg', 'solgrave_progress', 'solgrave_guild', 'solgrave_party'];
const CASES = { 途中で切れた文字: '{"a":[1,', 空: '', null値: 'null', 数だけ: '7', 配列: '[]', 空の入れ物: '{}',
  中身が欠けた: '{"bond":null,"quests":null,"gifts":null,"spouses":null,"children":null,"visited":null,"town":"nowhere","members":null,"bag":null,"leader":"nobody","companion":null,"maxFloor":-5,"coin":"x","quality":"zzz","volume":null}' };
export default () => withGame({ w: 320, h: 150 }, async ({ ev, page, errors, boot, wait }) => {
  const bad = [];
  for (const [label, v] of Object.entries(CASES)) for (const only of [null, ...(label === '中身が欠けた' ? KEYS : [])]) {
    errors.length = 0;
    await ev(([K, v, only]) => { localStorage.clear(); K.forEach(k => { if (!only || k === only) localStorage.setItem(k, v); }); }, [KEYS, v, only]);
    const at = label + (only ? '（' + only + 'だけ）' : '');
    try {
      await boot();
      const r = await ev(async () => { const g = __g; g.cfg.practice = true; g.sun.setManual && g.sun.setManual(100); g.startRun(); for (const t of ['quest', 'recruit', 'party', 'bond', 'home']) g.guildUI.show(t); g.guildUI.hide(); g.guildUI.showMap(); g.guildUI.hideMap(); g.menu.show('hero'); g.menu.hide(); g.enterDungeon(); await new Promise(r => setTimeout(r, 500)); return [g.phase, isFinite(g.coin), g.maxFloor >= 1]; });
      if (r[0] !== 'dungeon' || !r[1] || !r[2]) bad.push(at + '：' + JSON.stringify(r));
    } catch (e) { bad.push(at + '：' + e.message.split('\n')[0].slice(0, 200)); }
    errors.slice(0, 2).forEach(e => bad.push(at + '：' + e.slice(0, 260)));
  }
  // 逆に、正しい保存は一つも落とさずに戻ること
  const full = { rank: 'SS', pts: 77, quests: { hinomori: [] }, done: 9, bond: { hiyori: 40 }, talkedDay: { hiyori: 3 }, datedDay: { hiyori: 2 }, spouses: ['hiyori'], lovers: ['hiyori'], engaged: [], rings: 2,
    gifts: { 花束: 3 }, house: { town: 'hinomori', name: '我が家' }, children: [{ name: '陽菜', g: 'f', mother: 'hiyori', day: 4 }], day: 12, visited: ['hinomori'], town: 'hinomori', _wedDay: 5 };
  const lost = await ev(async f => { const { Guild } = await import('./js/guild.js'); const K = 'solgrave_guild', old = localStorage.getItem(K); localStorage.setItem(K, JSON.stringify(f)); const G = Guild.load(); old === null ? localStorage.removeItem(K) : localStorage.setItem(K, old);
    return Object.keys(f).filter(k => JSON.stringify(G[k]) !== JSON.stringify(f[k])); }, full);
  if (lost.length) bad.push('正しい保存から消えた項目：' + lost.join(' '));
  return { info: Object.keys(CASES).length + KEYS.length + '通り＋正常な保存の往復', bad };
});
