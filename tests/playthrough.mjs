/* 通しプレイ：主を討つ → 封印 → 運搬 → 浄化 → 次の層。終わった後に続きから始められるかも見る */
import { withGame } from './harness.mjs';
export const name = '通しプレイ（主→封印→運搬→浄化→次の層→再開）';
export default (floor = 5, last = floor === 100) => withGame({ w: 320, h: 150 }, async ({ ev, wait, page, errors, boot }) => {
  await ev(f => {
    const g = window.__g; g.maxFloor = f; g.floor = f; g.startRun(); g.enterDungeon();
    // 会話を送り、場面ごとに、人がするのと同じ入力を入れる
    window.__log = [g.phase];
    setInterval(() => {
      const t = document.getElementById('talk'); if (t && !t.hidden) t.click();
      const E = document.getElementById('ending'); if (E) { const go = E.querySelector('.end-go'), l = E.querySelector('.end-line'); if (l && l.textContent !== window.__endT) { window.__endT = l.textContent; window.__end = (window.__end || 0) + 1; } if (go) go.click(); else E.click(); }
      g.player.hp = g.player.maxHp; g.player.invuln = 9; g.enemies.clear(); g.hostile.clear();
      if (window.__log[window.__log.length - 1] !== g.phase) window.__log.push(g.phase);
      const C = g.coffin, P = g.player.pos, pl = g.pile;
      if (g.phase === 'boss' && g.boss.alive && !g._bossDying) { g.boss.takeHit(1e9, true); if (g.boss.hp <= 0) g.onBossDead(); }
      else if (g.phase === 'seal') { P.set(C.p.x + 1, 0, C.p.z); if (C.qte && !C.qte.hit && C.qte.t / C.qte.dur > 0.72) g.coffin.tapQte(); }
      else if (g.phase === 'carry') { const e = g.world.exit; if (!C.chained) { P.set(C.p.x + 1, 0, C.p.z); C.grab(P.x, P.z); } else { C.p.set(e.x, 0, e.z); P.set(e.x + 1, 0, e.z); } }
      else if (g.phase === 'pile') {
        const L = [pl.socket.x, pl.socket.z];
        const at = (x, y, z) => P.clone().set(x, y, z);
        if (pl.step === 'wait') { if (!C.chained) { P.set(C.p.x + 1, 0, C.p.z); C.grab(P.x, P.z); } C.p.set(L[0], 0, L[1]); P.set(L[0] + 2, 0, L[1]); }
        else if (pl.step === 'ready') P.set(pl.focusPos.x, 0, pl.focusPos.z);
        else pl.emitters.forEach(e => { if (!e.aimed || e.dark) g.bullets.fire(at(L[0] + e.x * 0.8, 1.4, L[1] + e.z * 0.8), at(e.x, 0, e.z).normalize(), { speed: 12, life: 0.6, pierce: true, dmg: 1, r: 0.3 }); });
      }
    }, 120);
    g.enterBoss();
  }, floor);
  const t0 = Date.now(); let s;
  while (Date.now() - t0 < 165000) { s = await ev(() => ({ phase: __g.phase, floor: __g.floor, step: __g.pile.step, log: window.__log, fin: !!__g._finishing })); if ((s.floor > floor || (last && s.log.length > 1)) && s.log.includes("surface") && !s.fin) break; await wait(500); }
  const bad = [];
  for (const p of ['boss', 'seal', 'carry', 'pile', 'surface']) if (!s.log.includes(p)) bad.push(p + ' に進めない（いま ' + s.phase + ' 段階 ' + s.step + '）');
  if (s.floor !== (last ? floor : floor + 1)) bad.push('次の層へ進んでいない：' + s.floor);
  if (last) { const e = await ev(() => [window.__end || 0, __g.cleared, document.getElementById('ending') ? 1 : 0, document.getElementById('hud').hidden]); if (e[0] < 6 || e[1] !== 1 || e[2] || e[3]) bad.push('結末がおかしい ' + JSON.stringify(e)); }
  // 閉じて開き直しても、続きから遊べるか
  const before = await ev(() => ({ coin: __g.coin, max: __g.maxFloor, cleared: __g.cleared, lv: __g.party.hero.lv }));
  await boot(); const after = await ev(() => ({ coin: __g.coin, max: __g.maxFloor, cleared: __g.cleared, lv: __g.party.hero.lv }));
  if (JSON.stringify(before) !== JSON.stringify(after)) bad.push('保存が戻らない ' + JSON.stringify([before, after]));
  return { info: s.log.join('→') + ' ' + Math.round((Date.now() - t0) / 1000) + '秒 ' + JSON.stringify(after), bad: bad.concat(errors) };
});
