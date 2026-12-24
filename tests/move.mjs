/* 引き継ぎ：古いアプリのコードを、別の保存場所の空のアプリへ貼り付けて、同じ所から遊べるか */
import { withGame } from './harness.mjs';
export const name = '引き継ぎ（入れ直し）';
const read = () => ({ coin: __g.coin, max: __g.maxFloor, cleared: __g.cleared, rank: __g.guild.rank, lv: __g.party.hero.lv, vol: __g.cfg.volume });
export default async () => {
  const bad = [], small = { w: 844, h: 390 };
  const old = await withGame(small, async ({ ev, errors, wait }) => {
    const r = await ev(async read => { const { Save } = await import('./js/save.js'); const g = __g;
      g.coin = 4321; g.maxFloor = 37; g.cleared = 1; g.guild.rank = 'A'; g.party.hero.lv = 23; g.cfg.volume = 41; localStorage.setItem('solgrave_cfg', JSON.stringify(g.cfg)); localStorage.setItem('other_app', 'x');
      await Save.add({ rank: 'S', rate: 98, time: 77, floor: 37 }); await Save.add({ rank: 'A', rate: 88, time: 99, floor: 36, at: 1000 });
      let t = ''; navigator.clipboard.writeText = x => { t = x; return Promise.resolve(); };
      document.getElementById('btn-config').click(); await new Promise(k => setTimeout(k, 300)); document.getElementById('mv-copy').click();
      return { t, state: new Function('return (' + read + ')()')() }; }, read.toString());
    bad.push(...errors); return r; });
  if (!old.t.startsWith('SOLGRAVE-MOVE1:')) bad.push('コードが作れない');
  const res = await withGame(small, async ({ ev, errors, wait, page }) => {
    const bar = await ev(() => { const r = document.getElementById('movebar').getBoundingClientRect(), b = document.querySelector('.title-btns').getBoundingClientRect(); return { w: r.width, in: r.top >= 0 && r.bottom <= innerHeight, hit: r.right > b.left && r.left < b.right && r.bottom > b.top && r.top < b.bottom }; });
    if (!bar.w || !bar.in || bar.hit) bad.push('案内の出方がおかしい ' + JSON.stringify(bar));
    const junk = await ev(() => [Move.apply(''), Move.apply('ただの文'), Move.apply('SOLGRAVE-MOVE1:こわれた'), Move.apply('OTHER-MOVE1:e30=')]);
    if (junk.some(Boolean)) bad.push('壊れたコードを受け入れた ' + junk);
    await ev(() => { navigator.clipboard.readText = () => Promise.reject(new Error('不許可')); window.__clip = null; navigator.clipboard.writeText = x => { window.__clip = x; return Promise.resolve(); }; document.querySelector('#movebar [data-move=paste]').click(); });
    await wait(300);
    if (await ev(() => document.getElementById('movebar_ta').style.display === 'none')) bad.push('自動で読めない時の貼り付け欄が出ない');
    await page.fill('#movebar_ta', old.t);
    await Promise.all([page.waitForNavigation({ timeout: 20000 }), ev(() => { document.querySelector('#movebar [data-move=paste]').click(); __g.saveProgress(); })]);
    await page.waitForFunction(() => window.__g && !document.getElementById('title').hidden, null, { timeout: 60000 });
    const r = await ev(async read => { const { Save } = await import('./js/save.js'); return { state: new Function('return (' + read + ')()')(), rec: (await Save.all()).length, other: localStorage.getItem('other_app'), bar: document.getElementById('movebar').innerHTML }; }, read.toString());
    bad.push(...errors); return r; });
  if (JSON.stringify(res.state) !== JSON.stringify(old.state)) bad.push('中身が違う ' + JSON.stringify([old.state, res.state]));
  if (res.rec !== 2) bad.push('浄化記録が運べていない：' + res.rec); if (res.other) bad.push('別のアプリの物まで運んだ'); if (res.bar) bad.push('引き継いだ後も案内が残る');
  return { info: JSON.stringify(res.state) + ' 記録' + res.rec + '件 コード' + Math.round(old.t.length / 1000) + 'k字', bad };
};
