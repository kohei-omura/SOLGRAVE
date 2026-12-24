/* 重さの上限：どの層・街でも描く三角形が増えすぎないか、行き来や仲間の入れ替えで記憶が膨らまないか */
import { withGame } from './harness.mjs';
export const name = '重さの上限と記憶の漏れ';
const MAX_K = 1000, MAX_MB = 40;                     // 一つの場面に置く三角形（千）と、形のデータの上限
export default () => withGame({ quality: 'high' }, async ({ ev, wait, errors }) => {
  const bad = [], seen = [];
  await ev(() => { __g.maxFloor = 100; __g.guild.visited = ['hinomori', 'luminas']; __g.startRun(); });
  for (let i = 0; i < 60 && !(await ev(() => !!(__g.player.avatar && __g.miko.avatar))); i++) await wait(500);
  const mem = () => ev(() => { const g = __g, R = g.gfx.renderer; g.gfx.render(1); let t = 0, by = 0; g.world.group.traverse(o => { if (o.isMesh) { const G = o.geometry; t += (G.index ? G.index.count : G.attributes.position.count) / 3 * (o.isInstancedMesh ? o.count : 1); by += Object.values(G.attributes).reduce((n, a) => n + a.array.byteLength, 0) + (G.index ? G.index.array.byteLength : 0); } }); return { mb: Math.round(by / 1e6), tris: Math.round(t / 1000), geo: R.info.memory.geometries, tex: R.info.memory.textures }; });
  for (const f of [3, 13, 23, 33, 43, 53, 63, 73, 83, 93]) { await ev(f => { __g.floor = f; __g.enterDungeon(); }, f); const m = await mem(); seen.push(f + '層' + m.tris + 'k/' + m.mb + 'MB'); if (m.mb > MAX_MB) bad.push(f + '層の形が大きすぎる：' + m.mb + 'MB'); if (m.tris > MAX_K) bad.push(f + '層の三角形が多すぎる：' + m.tris + 'k'); }
  // 同じ往復を二周して、二周目に増えていなければ漏れていない
  const lap = async () => { for (const f of [3, 13]) { await ev(f => { __g.floor = f; __g.enterDungeon(); }, f); await mem(); } await ev(() => { __g.enterSurface(); }); return mem(); };
  await lap(); const a = await lap(), b = await lap();
  if (b.geo > a.geo + 8 || b.tex > a.tex + 4) bad.push('場面の行き来で増え続ける ' + JSON.stringify([a, b]));
  await ev(async () => { const g = __g, U = g.guildUI; g.coin = 1e6; g.guild.rank = 'LEGEND'; for (const id of ['tia', 'olivia', 'leon']) await U.act('recruit', id); });
  const party = async () => { for (const id of ['tia', 'olivia', 'leon']) await ev(id => __g.setParty(id, 'hiyori'), id); return mem(); };
  const p1 = await party(), p2 = await party();
  if (p2.tex > p1.tex + 6 || p1.tex > 190) bad.push('仲間の入れ替えで絵が残る ' + JSON.stringify([p1, p2]));
  return { info: seen.join(' ') + '　往復 ' + a.geo + '→' + b.geo + '　絵 ' + p1.tex + '→' + p2.tex, bad: bad.concat(errors) };
});
