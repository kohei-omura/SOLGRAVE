/* MOVE-BEGIN ---------- 引き継ぎコード（ヒキツギ） ----------
   ホーム画面アプリを入れ直す時に、端末の保存データ（進行・仲間・街・設定・記録）を、
   端末内のクリップボードだけで新しいアプリへ丸ごと運ぶ。ファイルにも外部にも出さない。
   使い方: window.Move = createMove({appName, codePrefix, keyPrefixes, isFresh, notify}); Move.renderBar('movebar'); */
(function(root){
  'use strict';
  function b64e(s){ return btoa(unescape(encodeURIComponent(s))); }
  function b64d(s){ return decodeURIComponent(escape(atob(s))); }
  function createMove(o){
    o = o || {};
    var P = o.codePrefix || 'APP-MOVE1:', KP = o.keyPrefixes || [], name = o.appName || 'アプリ';
    var note = o.notify || function(m){ try{ alert(m); }catch(e){} };
    var ls = o.storage || root.localStorage;
    function ours(k){ return !!k && KP.some(function(p){ return k.indexOf(p) === 0; }); }
    function snapshot(){ var st = {}; for (var i = 0; i < ls.length; i++){ var k = ls.key(i); if (ours(k)) st[k] = ls.getItem(k); } return st; }
    // localStorage の外にある物（IndexedDB の浄化記録）。iPhone では押した瞬間にしかコピーできないので、先に読んでおく
    var X = o.extra || null, held = null;
    function prepare(){ return X ? X.get().then(function(v){ held = v; }, function(){ held = null; }) : Promise.resolve(); }
    function code(){ return P + b64e(JSON.stringify({ at: new Date().toISOString(), store: snapshot(), extra: held })); }
    function parse(raw){
      raw = String(raw || ''); var i = raw.indexOf(P); if (i < 0) return null;
      try{ var d = JSON.parse(b64d(raw.slice(i + P.length).replace(/\s/g, '')));
           return d && d.store && typeof d.store === 'object' ? d : null; }catch(e){ return null; }
    }
    function apply(raw){
      var d = parse(raw); if (!d) return 0; var n = 0;
      Object.keys(d.store).forEach(function(k){
        if (!ours(k) || typeof d.store[k] !== 'string') return;
        try{ ls.setItem(k, d.store[k]); n++; }catch(e){}
      });
      return n;
    }
    function copyFallback(t){
      try{ var ta = document.createElement('textarea'); ta.value = t; ta.setAttribute('readonly', '');
           ta.style.cssText = 'position:fixed;left:-9999px;top:0'; document.body.appendChild(ta);
           ta.select(); ta.setSelectionRange(0, t.length); var ok = document.execCommand('copy'); ta.remove(); return ok; }
      catch(e){ return false; }
    }
    function copy(){
      var c = code(), n = Object.keys(parse(c).store).length;
      var done = function(ok){ note(ok ? '引き継ぎコードをコピーしました。新しいアプリで「貼り付けて引き継ぐ」を押してください' : 'コピーできませんでした', 5000); };
      if (!n){ note('まだ引き継ぐ記録がありません'); return; }
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(c).then(function(){ done(true); }, function(){ done(copyFallback(c)); });
      else done(copyFallback(c));
    }
    function paste(taId){
      var ta = taId && document.getElementById(taId), typed = ta && ta.value.trim();
      var read = typed ? Promise.resolve(typed)
        : (navigator.clipboard && navigator.clipboard.readText ? navigator.clipboard.readText().catch(function(){ return ''; }) : Promise.resolve(''));
      return read.then(function(raw){
        var n = apply(raw), d = parse(raw);
        if (!n){ if (ta){ ta.style.display = ''; ta.focus(); } note('引き継ぎコードが見つかりません。下の欄に長押しで貼り付けてから、もう一度押してください'); return 0; }
        var clear = (navigator.clipboard && navigator.clipboard.writeText) ? navigator.clipboard.writeText('').catch(function(){}) : Promise.resolve();
        var more = X && d.extra ? X.set(d.extra).catch(function(){}) : Promise.resolve();
        return Promise.all([clear, more]).then(function(){ note('引き継ぎました。読み込み直します');
          // 待つ間にゲームが今の（空の）状態を保存しても負けないよう、直前にもう一度書く
          setTimeout(function(){ apply(raw); location.reload(); }, 1200); return n; });
      });
    }
    function renderBar(elId){
      var el = document.getElementById(elId || 'movebar'); if (!el) return;
      var fresh = false; try{ fresh = (o.isFresh ? o.isFresh() : !Object.keys(snapshot()).length) && !sessionStorage.getItem(P + 'off'); }catch(e){}
      if (!fresh){ el.innerHTML = ''; return; }
      var id = (elId || 'movebar') + '_ta';
      el.innerHTML = '<div class="mv-t">前のアプリから引き継ぎますか？</div>'
        + '<div class="mv-d">前の' + name + 'の「設定」→「引き継ぎコードをコピー」を押してから、ここで貼り付けます。</div>'
        + '<div class="mv-b"><button class="btn btn-fill btn-sm" data-move="paste">貼り付けて引き継ぐ</button>'
        + '<button class="btn btn-line btn-sm" data-move="close">閉じる</button></div>'
        + '<textarea id="' + id + '" class="mv-ta" rows="2" aria-label="引き継ぎコード" placeholder="ここに長押しで貼り付け" style="display:none"></textarea>';
      el.querySelector('[data-move=paste]').onclick = function(){ paste(id); };
      el.querySelector('[data-move=close]').onclick = function(){ try{ sessionStorage.setItem(P + 'off', '1'); }catch(e){} renderBar(elId); };
    }
    return { code: code, parse: parse, apply: apply, copy: copy, paste: paste, renderBar: renderBar, snapshot: snapshot, prepare: prepare };
  }
  root.createMove = createMove;
})(typeof window !== 'undefined' ? window : globalThis);
/* MOVE-END */

/* ── SOLGRAVE での使い方 ── */
import { Save } from './save.js';
import { UI } from './ui.js';

// 入れ直した直後（何も遊んでいない）か。ゲームが初期値を保存する前、読み込んだ瞬間に見る
let fresh = false;
try { fresh = !localStorage.getItem('solgrave_progress') && !localStorage.getItem('solgrave_party'); } catch (e) {}

export const Move = window.Move = window.createMove({
  appName: 'SOLGRAVE', codePrefix: 'SOLGRAVE-MOVE1:', keyPrefixes: ['solgrave_'],
  isFresh: () => fresh,
  notify: (m, ms) => UI.toast(m, ms || 4200),
  extra: {
    get: () => Save.all(),
    // 同じ時刻の記録は二重に入れない
    set: async rows => { if (!Array.isArray(rows)) return; const have = new Set((await Save.all()).map(r => r.at));
      for (const r of rows) if (r && r.at && !have.has(r.at)) { const c = Object.assign({}, r); delete c.id; await Save.add(c); } }
  }
});
