/* 自動テストの土台：手元のファイルを配り、ブラウザで本物のゲームを動かす。
   three.js と three-vrm は tests/vendor/ に置いた物を使う（無ければ npm から取る） */
import http from 'http'; import fs from 'fs'; import path from 'path'; import { execSync } from 'child_process'; import { pathToFileURL } from 'url'; import { createRequire } from 'module';
const HERE = path.dirname(new URL(import.meta.url).pathname), ROOT = path.join(HERE, '..'), VENDOR = path.join(HERE, 'vendor');
const PKG = { 'three@0.169.0': 'three-0.169.0', '@pixiv/three-vrm@3.5.5': 'pixiv-three-vrm-3.5.5' };
const TYPES = { '.js': 'text/javascript', '.html': 'text/html', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png' };

export function vendor() {
  fs.mkdirSync(VENDOR, { recursive: true });
  for (const [spec, dir] of Object.entries(PKG)) {
    const to = path.join(VENDOR, dir); if (fs.existsSync(path.join(to, 'package'))) continue;
    execSync('npm pack ' + spec + ' --silent', { cwd: VENDOR }); fs.mkdirSync(to, { recursive: true });
    execSync('tar xzf ' + dir + '.tgz -C ' + dir, { cwd: VENDOR }); fs.unlinkSync(path.join(VENDOR, dir + '.tgz'));
  }
}
async function playwright() {
  for (const p of ['playwright', execSync('npm root -g').toString().trim() + '/playwright/index.mjs']) { try { const m = await import(p.startsWith('/') ? pathToFileURL(p) : createRequire(import.meta.url).resolve(p)); const c = m.chromium || (m.default && m.default.chromium); if (c) return c; } catch (e) {} }
  throw new Error('playwright が見つかりません（npm i -g playwright）');
}
/** ゲームを開いて fn({ ev, page, errors, wait }) を走らせる */
export async function withGame(opt, fn) {
  opt = Object.assign({ style: 'anime', quality: 'low', w: 480, h: 222 }, opt);
  const srv = http.createServer((q, r) => {
    let p = decodeURIComponent(q.url.split('?')[0]); if (p === '/') p = '/index.html';
    const f = path.join(ROOT, p); if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); return r.end(); }
    r.writeHead(200, { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream' }); r.end(fs.readFileSync(f));
  });
  await new Promise(ok => srv.listen(0, ok));
  const chromium = await playwright(), exe = '/opt/pw-browsers/chromium';
  const browser = await chromium.launch({ executablePath: fs.existsSync(exe) ? exe : undefined, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const page = await browser.newPage({ viewport: { width: opt.w, height: opt.h } }), errors = [];
  const add = t => { if (errors.length < 8 && !errors.includes(t)) errors.push(t); };
  page.on('pageerror', e => add('例外 ' + e.message + ' ' + (e.stack || '').split('\n').slice(1, 4).join(' | ')));
  page.on('console', m => { if (m.type() === 'error' && !/ERR_FAILED|404/.test(m.text())) add('記録 ' + m.text().slice(0, 400)); });
  for (const [spec, dir] of Object.entries(PKG)) await page.route('https://unpkg.com/' + spec + '/**', rt => { const rel = new URL(rt.request().url()).pathname.replace('/' + spec + '/', ''); rt.fulfill({ status: 200, contentType: 'text/javascript', body: fs.readFileSync(path.join(VENDOR, dir, 'package', rel)) }); });
  await page.addInitScript(o => { window.__shaderCheck = true; if (!localStorage.getItem('solgrave_cfg')) localStorage.setItem('solgrave_cfg', JSON.stringify({ practice: true, manual: 100, allowCamera: false, quality: o.quality, style: o.style, q2: true, s2: true, voice: false, mute: true })); }, opt);
  const boot = async () => { await page.goto('http://localhost:' + srv.address().port + '/'); await page.waitForFunction(() => window.__g && !document.getElementById('title').hidden, null, { timeout: 60000 }); await page.waitForTimeout(300); };
  try { await boot(); return await fn({ page, errors, boot, ev: (f, a) => page.evaluate(f, a), wait: ms => page.waitForTimeout(ms) }); }
  finally { await browser.close(); srv.close(); }
}
