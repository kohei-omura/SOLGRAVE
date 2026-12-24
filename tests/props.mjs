/* 小物のまとめ：three.js の素直な計算（複製して変形）と、同じ形になるか */
import { withGame } from './harness.mjs';
export const name = '小物の組み立ての正しさ';
export default () => withGame({ w: 320, h: 150 }, async ({ ev }) => {
  const r = await ev(async () => {
    const THREE = await import('three'), { World } = await import('/js/world.js');
    const G = [new THREE.BoxGeometry(1, 1, 1), new THREE.CylinderGeometry(0.3, 0.5, 1, 10), new THREE.ConeGeometry(0.5, 1, 7), new THREE.SphereGeometry(0.5, 9, 7), new THREE.OctahedronGeometry(0.5, 0), new THREE.TorusGeometry(0.5, 0.08, 6, 12)];
    let s = 7; const R = () => (s = (s * 16807) % 2147483647) / 2147483647, mat = new THREE.MeshBasicMaterial(), W = { group: new THREE.Group(), colliders: [] }, exp = [];
    for (let i = 0; i < 600; i++) {
      const geo = G[i % 6], a = [R() * 30, R() * 8, R() * 30], ry = i % 5 ? R() * 6 : 0, sc = i % 3 === 0 ? R() * 3 + 0.1 : i % 3 === 1 ? [R() * 4 + 0.1, R() * 4 + 0.1, R() * 4 + 0.1] : null, rx = i % 4 ? 0 : R() * 6, rz = i % 7 ? 0 : R() * 6;
      World.prototype._prop.call(W, geo, mat, ...a, ry, sc, rx, rz);
      const g = geo.clone(); if (sc != null) typeof sc === 'number' ? g.scale(sc, sc, sc) : g.scale(...sc); if (rx) g.rotateX(rx); if (rz) g.rotateZ(rz); if (ry) g.rotateY(ry); g.translate(...a); exp.push(g);
    }
    World.prototype._flushGeos.call(W);
    // 面の順に頂点をたどって比べる（まとめ方の違いに左右されない）
    const flat = g => { g = g.index ? g.toNonIndexed() : g; return ['position', 'normal', 'uv'].map(k => g.attributes[k].array); };
    const got = [[], [], []]; W.group.children.forEach(m => flat(m.geometry).forEach((a, k) => got[k].push(a)));
    const want = [[], [], []]; exp.forEach(g => flat(g).forEach((a, k) => want[k].push(a)));
    const cat = L => { const o = new Float32Array(L.reduce((n, a) => n + a.length, 0)); let i = 0; L.forEach(a => { o.set(a, i); i += a.length; }); return o; };
    return got.map((L, k) => { const a = cat(L), b = cat(want[k]); if (a.length !== b.length) return 99; let d = 0; for (let i = 0; i < a.length; i++) d = Math.max(d, Math.abs(a[i] - b[i])); return d; });
  });
  return { info: '最大の差 位置・法線・絵の座標 ' + r.map(v => v.toExponential(1)).join(' / '), bad: r.some(v => !(v < 1e-4)) ? ['計算が合わない ' + r] : [] };
});
