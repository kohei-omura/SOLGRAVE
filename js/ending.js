/* ══════════════════════════════════════════════════════════════
   ending.js ── 百層を浄めた時の結末「夜明け」
     地の底から見上げる夜空に、陽が昇る。言葉を一つずつ、触れて送る。
     描くのは CSS だけ（3D の描画に重ねても軽い）。
   ══════════════════════════════════════════════════════════════ */

const esc = t => String(t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/** 結末の言葉。o：{ hero, mate, mateId, married, spouses, times, stats } */
export function endingLines(o) {
  const L = [
    { t: '百の夜の、その底で。最後の灰が、光にほどけた。' },
    { t: 'もう、誰の声も聞こえない。\nただ、頭の上のずっと遠くで——鳥が鳴いた。' },
    { who: o.mate, t: '……聞こえる？　あれは、朝を告げる鳥の声だ。' },
    { who: o.hero, t: '長かったな。……でも、ひとりじゃなかった。' }
  ];
  // 日和は、いつもの丁寧な口ぶりで
  if (o.mateId === 'hiyori') L[2].t = '……聞こえますか。あれは、朝を告げる鳥の声です。';
  if (o.married) L.push({ who: o.mate, t: o.mateId === 'hiyori' ? '帰りましょう。わたくしたちの家へ。' : '帰ろう。ふたりの家へ。' });
  else L.push({ who: o.mate, t: o.mateId === 'hiyori' ? '帰りましょう。皆が、待っています。' : '帰ろう。みんなが、待っている。' });
  if (o.spouses && o.spouses.length > (o.married ? 1 : 0)) L.push({ t: '地上では、' + o.spouses.join('、') + 'が、\n東の空を見つめて待っていた。' });
  L.push({ t: '夜は、明けた。' });
  return L;
}

/** 結末を見せる。押し終わるまで待つ */
export function playEnding(o) {
  return new Promise(done => {
    const el = document.createElement('div');
    el.id = 'ending'; el.className = 'end'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', '結末');
    el.innerHTML = '<div class="end-stars"></div><div class="end-dawn"></div><div class="end-rays"></div><div class="end-sun"></div>'
      + '<div class="end-hill h1"></div><div class="end-hill h2"></div><div class="end-txt" aria-live="polite"></div><div class="end-tap">触れて進む</div>';
    document.body.appendChild(el);
    const tx = el.querySelector('.end-txt'), L = endingLines(o);
    let i = 0, ready = 0;
    const last = () => {
      el.classList.add('fin');
      el.querySelector('.end-tap').remove();
      tx.innerHTML = '<div class="end-logo">SOLGRAVE</div><div class="end-ttl">' + (o.times > 1 ? '夜明け　——　' + o.times + '度目' : '夜 明 け') + '</div>'
        + '<div class="end-stat">' + o.stats.map(([k, v]) => '<span>' + esc(k) + '<b>' + esc(v) + '</b></span>').join('') + '</div>'
        + '<button class="btn btn-fill end-go">旅を続ける</button>';
      tx.classList.remove('in'); void tx.offsetWidth; tx.classList.add('in');
      tx.querySelector('.end-go').onclick = e => { e.stopPropagation(); el.classList.add('out'); setTimeout(() => { el.remove(); done(); }, 700); };
    };
    const next = () => {
      const now = performance.now(); if (now < ready) return; ready = now + 450;     // 連打で読み飛ばさない
      if (i >= L.length) { el.onclick = null; last(); return; }
      const s = L[i++];
      el.style.setProperty('--p', (i / L.length).toFixed(3));                        // 進むほど陽が昇る
      tx.innerHTML = (s.who ? '<div class="end-who">' + esc(s.who) + '</div>' : '') + '<div class="end-line">' + esc(s.t).replace(/\n/g, '<br>') + '</div>';
      tx.classList.remove('in'); void tx.offsetWidth; tx.classList.add('in');
    };
    el.onclick = next;
    next();
  });
}
