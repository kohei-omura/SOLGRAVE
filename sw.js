/* SOLGRAVE ── Service Worker
   自前資産は Cache First、CDN(three.js)は Stale-While-Revalidate */
const CACHE = 'solgrave-v60';
const CDN = 'solgrave-cdn-v60';
/* 人物の模型（VRM、1体数MB）は版を上げても消さない。模型を差し替えた時だけ、この名前を上げる */
const MODELS = 'solgrave-models-v1';
/* 置き方が「フォルダ分け」でも「直下まとめ」でも動くよう、
   両方の場所を候補に入れる。無い物は取得に失敗しても無視される。 */
const ASSETS = [
  './',
  './index.html',
  './manifest.json',
  './css/style.css',
  './style.css',
  './js/audio.js',
  './js/boss.js',
  './js/coffin.js',
  './js/ending.js',
  './js/enemy.js',
  './js/gfx.js',
  './js/jobs.js',
  './js/town.js',
  './js/minimap.js',
  './js/main.js',
  './js/menu.js',
  './js/miko.js',
  './js/move.js',
  './js/player.js',
  './js/purifier.js',
  './js/save.js',
  './js/solar.js',
  './js/stats.js',
  './js/sun.js',
  './js/ui.js',
  './js/world.js',
  './js/weapons.js',
  './js/forms.js',
  './js/biomes.js',
  './js/interior.js',
  './js/figure.js',
  './js/avatar.js',
  './js/attire.js',
  './js/bestiary.js',
  './js/legend.js',
  './js/roster.js',
  './js/atlas.js',
  './js/guild.js',
  './js/guildui.js',
  './js/scenes.js',
  './js/townplan.js',
  './js/travelfx.js',
  './js/anime.js',
  './audio.js',
  './boss.js',
  './coffin.js',
  './enemy.js',
  './gfx.js',
  './main.js',
  './menu.js',
  './miko.js',
  './player.js',
  './purifier.js',
  './save.js',
  './solar.js',
  './stats.js',
  './sun.js',
  './ui.js',
  './world.js',
  './weapons.js',
  './forms.js',
  './biomes.js',
  './interior.js',
  './figure.js',
  './avatar.js',
  './attire.js',
  './bestiary.js',
  './legend.js',
  './roster.js',
  './atlas.js',
  './guild.js',
  './guildui.js',
  './icons/favicon-32.png',
  './icons/icon-192.png',
  './icon-192.png',
  './icons/icon-512.png',
  './icon-512.png',
  './icons/icon-maskable.png',
  './icon-maskable.png',
  './icons/apple-touch-icon.png',
  './apple-touch-icon.png'
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c =>
    Promise.all(ASSETS.map(u => c.add(u).catch(() => {})))
  ).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks =>
    Promise.all(ks.map(k => (k === CACHE || k === CDN || k === MODELS) ? null : caches.delete(k)))
  ).then(async () => {
    // 主人公と日和の模型は、同じ見た目のまま軽い物へ差し替えた。端末に残る重い版を一度だけ捨てて取り直す
    const c = await caches.open(MODELS), mark = './models/.slim-1';
    if (!(await c.match(mark))) { await c.delete('./models/hero.vrm'); await c.delete('./models/heroine.vrm'); await c.put(mark, new Response('1')); }
  }).catch(() => {}).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // 天気APIは常にネットワーク（キャッシュしない）
  if (url.hostname.indexOf('open-meteo') >= 0) return;

  // CDN：まずキャッシュを返しつつ裏で更新
  if (url.origin !== location.origin) {
    e.respondWith(caches.open(CDN).then(async c => {
      const hit = await c.match(req);
      const net = fetch(req).then(res => {
        if (res && (res.ok || res.type === 'opaque')) c.put(req, res.clone()).catch(() => {});
        return res;
      }).catch(() => hit);
      return hit || net;
    }));
    return;
  }

  // 模型：専用の倉に置き、版上げのたびに数十MBを取り直さない
  if (url.pathname.indexOf('/models/') >= 0) {
    e.respondWith(caches.open(MODELS).then(async c => {
      const hit = await c.match(req);
      if (hit) return hit;
      const res = await fetch(req);
      if (res && res.status === 200) c.put(req, res.clone()).catch(() => {});
      return res;
    }));
    return;
  }

  // 自前：Cache First
  e.respondWith(caches.match(req).then(hit => hit || fetch(req).then(res => {
    if (res && res.status === 200) {
      const copy = res.clone();
      caches.open(CACHE).then(c => c.put(req, copy).catch(() => {}));
    }
    return res;
  }).catch(() => req.mode === 'navigate' ? caches.match('./index.html') : new Response('', { status: 503 }))));
});
