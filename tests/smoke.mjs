/* 通し動作：ギルド・恋愛・地図・旅・屋内・地下・技・交代を、両方の描き方と縦画面で一巡する */
import { withGame } from './harness.mjs';
export const name = '通し動作（一巡）';
export default (opt = {}) => withGame(opt, async ({ ev, wait, errors }) => {
  const bad = []; let ok = 0;
  const step = async (label, f, check) => { try { const r = await ev(f); if (check && !check(r)) bad.push(label + '：' + JSON.stringify(r)); else ok++; } catch (e) { bad.push(label + '：' + e.message.slice(0, 200)); } await wait(250); };
  // 会話・旅の演出を自動で送る
  await ev(() => { setInterval(() => { const s = document.getElementById('scene'); if (s && !s.hidden) { const b = s.querySelector('.sc-choices button'); b ? b.click() : s.click(); } const t = document.getElementById('travel'); if (t) t.click(); }, 100); __g.maxFloor = 80; __g.coin = 999999; });
  await step('はじめる', () => { __g.startRun(); return __g.phase; }, r => r === 'surface');
  for (const t of ['quest', 'recruit', 'party', 'bond', 'home']) await step('ギルド ' + t, new Function('__g.guildUI.show("' + t + '"); return document.getElementById("gd-body").children.length'), r => r > 0);
  await step('恋愛から結婚まで', async () => {
    const g = __g, G = g.guild, U = g.guildUI; G.rank = 'LEGEND'; G.visited.push('luminas', 'elvin');
    await U.act('take', G.questsOf(G.town, 1)[0].id); await U.act('recruit', 'olivia'); await U.act('recruit', 'tia'); await U.act('buygift', '花束'); await U.act('gift', 'olivia');
    G.bond.olivia = 50; await U.act('talk', 'olivia'); await U.act('date', 'olivia'); G.bond.olivia = 95; await U.act('confess', 'olivia'); await U.act('buyhouse'); await U.act('buyring'); await U.act('propose', 'olivia');
    G.talkedDay = {}; await U.act('talk', 'olivia'); await U.act('lead', 'tia'); await U.act('comp', 'olivia'); U.hide(); return [G.spouses.join(), g.party.leader, g.party.companion, !!G.house];
  }, r => r.join() === 'olivia,tia,olivia,true');
  await step('編成どおりの姿', () => [__g.player.avatar && __g.player.avatar.texKey, __g.miko.avatar && __g.miko.avatar.texKey], r => r.join() === 'f_tia,f_olivia');
  await step('交代の連打', async () => { const g = __g; await Promise.all([g.swapLeader(), g.swapLeader()]); await g.swapLeader(); return [g.party.leader, g._swapping]; }, r => r.join() === 'tia,false');
  await step('地図', () => { __g.guildUI.showMap(); __g.guildUI.pickTown('luminas'); const n = document.querySelectorAll('.at-node').length; __g.guildUI.hideMap(); return n; }, r => r === 11);
  await step('旅', () => __g.travelTo('luminas', 'walk').then(() => __g.guild.town), r => r === 'luminas');
  await step('屋内へ', async () => { const g = __g; g._doorCool = 0; await g.enterInterior(g.town.doors.find(d => d.kind === 'guild')); return [g.phase, g.interior.kind]; }, r => r.join() === 'interior,guild');
  await step('屋内から', async () => { await __g.exitInterior(); return __g.phase; }, r => r === 'surface');
  await step('地下へ', () => { __g.enterDungeon(); return __g.phase; }, r => r === 'dungeon');
  await step('技ひととおり', async () => { for (const effect of [{ nova: 5 }, { slash: 4 }, { lance: 1 }, { pillar: 1 }, { rush: 1 }, { blink: 1 }, { shield: 5 }, { rally: 1 }, { decoy: 1 }, { shotgun: 5 }, { orb: 1 }]) { __g.castSkill({ name: '試', effect }); await new Promise(r => setTimeout(r, 60)); } const c = __g.gfx.camera.position; return isFinite(c.x + c.y + c.z); }, r => r === true);
  await step('陣中帳', () => { __g.menu.show('hero'); const r = !document.getElementById('menu').hidden; __g.menu.hide(); return r; }, r => r === true);
  await step('横はみ出し', () => document.documentElement.scrollWidth <= innerWidth, r => r === true);
  return { info: ok + '項目', bad: bad.concat(errors) };
});
