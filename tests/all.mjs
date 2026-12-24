/* すべての自動テスト：  node tests/all.mjs          （一部だけ： node tests/all.mjs 通し 保存）
   三つずつ並べて走らせ、最後にまとめを出す。一つでも駄目なら終了値は 1 */
import fs from 'fs'; import path from 'path'; import { execFileSync } from 'child_process';
import { vendor } from './harness.mjs';
import * as smoke from './smoke.mjs'; import * as play from './playthrough.mjs'; import * as robust from './robust.mjs'; import * as budget from './budget.mjs'; import * as props from './props.mjs'; import * as move from './move.mjs';
const JS = path.join(path.dirname(new URL(import.meta.url).pathname), '..', 'js');
const syntax = async () => { const bad = [], L = fs.readdirSync(JS).filter(f => f.endsWith('.js')); for (const f of L) try { execFileSync('node', ['--input-type=module', '--check'], { input: fs.readFileSync(path.join(JS, f)), stdio: ['pipe', 'ignore', 'pipe'] }); } catch (e) { bad.push(f + ' ' + String(e.stderr).slice(0, 200)); }
  // 配る一覧（sw.js）に載せ忘れたファイルがないか
  const sw = fs.readFileSync(path.join(JS, '..', 'sw.js'), 'utf8'); L.forEach(f => { if (!sw.includes("'./js/" + f + "'")) bad.push('sw.js の一覧に無い：' + f); });
  return { info: L.length + 'ファイル', bad }; };
const T = [['文法と配布一覧', syntax], [smoke.name + ' アニメ調', () => smoke.default()], [smoke.name + ' 写実', () => smoke.default({ style: 'real' })], [smoke.name + ' 縦画面・高画質', () => smoke.default({ quality: 'high', w: 375, h: 700 })],
  [play.name, () => play.default(5)], ['百層の結末', () => play.default(100)], [robust.name, robust.default], [budget.name, budget.default], [props.name, props.default], [move.name, move.default]];
const want = process.argv.slice(2), jobs = T.filter(([n]) => !want.length || want.some(w => n.includes(w)));
vendor(); let ng = 0; const t0 = Date.now();
await Promise.all([0, 1, 2].map(async () => { while (jobs.length) { const [n, f] = jobs.shift(), t = Date.now(); let r; try { r = await f(); } catch (e) { r = { info: '', bad: [String(e.stack || e).slice(0, 500)] }; } if (r.bad.length) ng++; console.log((r.bad.length ? '✗ ' : '✓ ') + n + '　' + r.info + '　' + Math.round((Date.now() - t) / 1000) + '秒'); r.bad.forEach(b => console.log('    ' + b)); } }));
console.log(ng ? ng + '件が不合格' : 'すべて合格', Math.round((Date.now() - t0) / 1000) + '秒'); process.exit(ng ? 1 : 0);
