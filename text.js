/* 司法書士スマホ学習：テキスト（基本書）の画面。パソコン・タブレット用
 * 画像はドライブから直接（ログインしたブラウザで本人だけが見られる）。印・メモ・問題とのリンクは GAS 経由で T_テキスト へ。
 * 問題の文は、同じアドレスの問題集アプリが端末にしまったもの（IndexedDB）を読むだけ。 */
(function () {
  'use strict';
  var VER = '1.15.1';
  var URL_KEY = 'sms.url', PEND_KEY = 'sms.text.pending', POS_KEY = 'sms.text.pos', VIEW_KEY = 'sms.text.view';
  var BOOK_FILE = '_book';
  var COLORS = { hl: ['#ffe14d', '#8be28b', '#ff9ec4', '#8cc8ff'], pen: ['#d92d20', '#1d4ed8', '#111111', '#15803d'] };
  var $ = function (id) { return document.getElementById(id); };
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function toast(msg, ms) { var t = $('toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toast.t); toast.t = setTimeout(function () { t.classList.remove('show'); }, ms || 2400); }
  function lsGet(k, d) { try { var v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } }
  function lsSet(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
  function gasUrl() { try { return localStorage.getItem(URL_KEY) || ''; } catch (e) { return ''; } }

  /* ---------- 画像：GAS から受け取り、PC の中（IndexedDB）にしまう ---------- */
  var IMG = { db: null, url: new Map(), wait: new Map(), queue: [], running: 0, MAX: 3, KEEP: 1500 };
  function imgDb() {
    if (IMG.db) return IMG.db;
    IMG.db = new Promise(function (ok, ng) {
      var r = indexedDB.open('sms-text', 1);
      r.onupgradeneeded = function () { r.result.createObjectStore('img'); };
      r.onsuccess = function () { ok(r.result); };
      r.onerror = function () { ng(r.error); };
    });
    return IMG.db;
  }
  function idb(mode, fn) {
    return imgDb().then(function (db) {
      return new Promise(function (ok, ng) {
        var tx = db.transaction('img', mode), out, rq = fn(tx.objectStore('img'));
        if (rq) rq.onsuccess = function () { out = rq.result; };
        tx.oncomplete = function () { ok(out); }; tx.onerror = function () { ng(tx.error); };
      });
    });
  }
  function b64Blob(b64, mime) {
    var bin = atob(b64), a = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) a[i] = bin.charCodeAt(i);
    return new Blob([a], { type: mime || 'image/jpeg' });
  }
  function haveImg(file) { return IMG.url.has(file) ? Promise.resolve(true) : idb('readonly', function (st) { return st.getKey(file); }).then(function (k) { return k != null; }); }
  // 画像の URL（しまってあればすぐ、なければ GAS から。急ぎは先に並べる）
  function getImg(file, urgent) {
    if (IMG.url.has(file)) return Promise.resolve(IMG.url.get(file));
    if (IMG.wait.has(file)) { if (urgent) bump(file); return IMG.wait.get(file).p; }
    var w = {}; w.p = new Promise(function (ok, ng) { w.ok = ok; w.ng = ng; });
    IMG.wait.set(file, w);
    idb('readonly', function (st) { return st.get(file); }).then(function (rec) {
      if (rec && rec.blob) { done(file, rec.blob); return; }
      if (urgent) IMG.queue.unshift(file); else IMG.queue.push(file);
      pump();
    }).catch(function () { IMG.queue.push(file); pump(); });
    return w.p;
  }
  function bump(file) { var i = IMG.queue.indexOf(file); if (i > 0) { IMG.queue.splice(i, 1); IMG.queue.unshift(file); } }
  function done(file, blob) {
    var u = URL.createObjectURL(blob), w = IMG.wait.get(file);
    IMG.url.set(file, u); IMG.wait.delete(file);
    if (w) w.ok(u);
    var th = $('thumbs').querySelector('.th[data-f="' + file + '"] img'); if (th && !th.getAttribute('src')) th.src = u;
  }
  function pump() {
    while (IMG.running < IMG.MAX && IMG.queue.length) {
      var file = IMG.queue.shift(); IMG.running++;
      (function (file) {
        var tries = 0;
        (function once() {
          api({ action: 'textImg', file: file }).then(function (j) {
            var blob = b64Blob(j.data, j.mime);
            idb('readwrite', function (st) { return st.put({ blob: blob, at: Date.now() }, file); }).catch(function () {});
            done(file, blob); IMG.running--; pump(); trim();
          }).catch(function (e) {
            if (++tries < 3) { setTimeout(once, 1500 * tries); return; }
            var w = IMG.wait.get(file); IMG.wait.delete(file); if (w) w.ng(e);
            IMG.running--; pump();
          });
        })();
      })(file);
    }
  }
  // しまう枚数の上限（古いものから消す）
  function trim() {
    clearTimeout(trim.t);
    trim.t = setTimeout(function () {
      idb('readonly', function (st) { return st.count(); }).then(function (n) {
        if (n <= IMG.KEEP) return;
        var list = [];
        return idb('readonly', function (st) {
          var c = st.openCursor();
          c.onsuccess = function () { var x = c.result; if (x) { list.push([x.key, x.value.at]); x.continue(); } };
          return null;
        }).then(function () {
          list.sort(function (a, b) { return a[1] - b[1]; });
          var del = list.slice(0, n - IMG.KEEP);
          return idb('readwrite', function (st) { del.forEach(function (d) { st.delete(d[0]); }); return null; });
        });
      }).catch(function () {});
    }, 5000);
  }

  async function api(params) {
    var r = await fetch(gasUrl() + '?' + new URLSearchParams(params).toString(), { redirect: 'follow' });
    var j = await r.json();
    if (!j.ok) throw new Error(j.error || '失敗しました');
    return j;
  }
  async function post(body) {
    var r = await fetch(gasUrl(), { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(body), redirect: 'follow' });
    var j = await r.json();
    if (!j.ok) throw new Error(j.error || '失敗しました');
    return j;
  }

  var view = Object.assign({ spread: 1, fit: 'h', tool: 'hl', hl: COLORS.hl[0], pen: COLORS.pen[0], fill: 0, split: 0, qw: 440, thumbs: 1, rf: '', holeAll: 0, idx: 0, idxTab: 'toc' }, lsGet(VIEW_KEY, {}));
  var S = { books: [], book: null, idx: 0, act: 0, notes: {}, anchors: [], undo: [], shown: [], curQ: null, open: new Set(), auto: [], m: [], ocrN: 0, tagsOk: false }; // open＝今 答えを見せている穴
  var RULER = new MarkTools.Ruler(); RULER.file = null;

  /* ---------- 問題（問題集アプリが端末にしまったもの） ---------- */
  var Q = { ready: false, none: false, metas: [], byId: new Map(), text: new Map() };
  function loadQuestions() {
    return new Promise(function (ok) {
      var r = indexedDB.open('shihoshoshi-study', 1), fresh = false;
      r.onupgradeneeded = function () { fresh = true; r.transaction.abort(); };
      r.onerror = function () { Q.none = true; ok(); };
      r.onsuccess = function () {
        if (fresh) { Q.none = true; ok(); return; }
        var db = r.result, tx = db.transaction(['meta', 'text'], 'readonly');
        var a = tx.objectStore('meta').getAll(), b = tx.objectStore('text').getAll();
        tx.oncomplete = function () {
          Q.metas = a.result || [];
          Q.metas.forEach(function (m) { Q.byId.set(m.id, m); });
          (b.result || []).forEach(function (t) { Q.text.set(t.id, t); });
          Q.none = !Q.metas.length; Q.ready = true; db.close(); ok();
        };
        tx.onerror = function () { Q.none = true; ok(); };
      };
    });
  }

  /* ---------- 保存（送れなかった分は端末に残して次に送る） ---------- */
  var pending = lsGet(PEND_KEY, {}), saveTimer = 0, saving = false;
  function noteOf(file) {
    var n = S.notes[file];
    if (!n) n = S.notes[file] = { marks: [], memo: '', qids: [], reads: [], tags: {}, ts: 0 };
    return n;
  }
  function splitReads(s) { return s ? String(s).split(',').map(function (x) { return x.trim(); }).filter(Boolean) : []; }
  function nowStr() {
    var d = new Date(), p = function (v) { return (v < 10 ? '0' : '') + v; };
    return d.getFullYear() + '/' + p(d.getMonth() + 1) + '/' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
  }
  function hasData(x) { return x.qids.length || x.marks.length || x.memo || x.reads.length || tagsStr(x.tags); }
  function pageName(file) { var p = S.book.pages.find(function (x) { return x[0] === file; }); return p ? p[1] : file; }
  function touch(file) {
    var n = noteOf(file); n.ts = Date.now();
    pending[S.book.id + '|' + file] = {
      book: S.book.id, file: file, name: file === BOOK_FILE ? '本の設定' : pageName(file),
      marks: file === BOOK_FILE ? '' : JSON.stringify(n.marks), memo: n.memo, qids: n.qids.join(','), reads: n.reads.join(','), tags: tagsStr(n.tags), ts: n.ts,
      label: file === BOOK_FILE ? '' : 'p.' + label(S.book.pages.findIndex(function (p) { return p[0] === file; }))
    };
    lsSet(PEND_KEY, pending); paintSave();
    clearTimeout(saveTimer); saveTimer = setTimeout(flush, 1500);
    paintThumbDot(file);
  }
  async function flush() {
    clearTimeout(saveTimer); saveTimer = 0;
    var keys = Object.keys(pending);
    if (saving || !keys.length || !gasUrl()) { paintSave(); return; }
    saving = true; paintSave();
    var items = keys.map(function (k) { return pending[k]; });
    try {
      var j = await post({ action: 'textSave', items: items });
      items.forEach(function (it) {
        var k = it.book + '|' + it.file;
        if (pending[k] && pending[k].ts === it.ts && j.saved.indexOf(it.file) >= 0) delete pending[k];
      });
      lsSet(PEND_KEY, pending);
    } catch (e) {
      toast('保存できませんでした：' + e.message + '（あとで送り直します）', 4000);
      clearTimeout(saveTimer); saveTimer = setTimeout(flush, 20000);
    }
    saving = false; paintSave();
    if (Object.keys(pending).length && !saveTimer) saveTimer = setTimeout(flush, 1500);
  }
  function paintSave() {
    var n = Object.keys(pending).length;
    $('saveState').textContent = saving ? '保存中…' : n ? '未保存 ' + n + ' ページ' : '保存済み';
  }
  window.addEventListener('beforeunload', function () {
    var keys = Object.keys(pending);
    if (keys.length && gasUrl() && navigator.sendBeacon) {
      navigator.sendBeacon(gasUrl(), new Blob([JSON.stringify({ action: 'textSave', items: keys.map(function (k) { return pending[k]; }) })], { type: 'text/plain;charset=utf-8' }));
    }
  });

  /* ---------- 本を開く ---------- */
  async function openBook(id, want) {
    $('pages').innerHTML = '<div class="msg">本を読み込んでいます…</div>';
    $('thumbs').innerHTML = '';
    var j = await api({ action: 'textBook', book: id });
    S.book = { id: id, name: j.name, pages: j.pages };
    S.notes = {};
    Object.keys(j.notes).forEach(function (f) {
      var n = j.notes[f], marks = [];
      try { marks = n.marks ? JSON.parse(n.marks) : []; } catch (e) {}
      S.notes[f] = { marks: marks, memo: n.memo || '', qids: n.qids ? n.qids.split(',').map(Number).filter(Boolean) : [], reads: splitReads(n.reads), tags: parseTags(n.tags), ts: n.ts };
    });
    // 端末に残っている未保存の分を上に重ねる（送る前に閉じた場合）
    Object.keys(pending).forEach(function (k) {
      var it = pending[k]; if (it.book !== id) return;
      var n = noteOf(it.file);
      if (it.ts >= n.ts) { try { n.marks = it.marks ? JSON.parse(it.marks) : []; } catch (e) {} n.memo = it.memo; n.qids = it.qids ? it.qids.split(',').map(Number).filter(Boolean) : []; n.reads = splitReads(it.reads); if (it.tags != null) n.tags = parseTags(it.tags); n.ts = it.ts; }
    });
    S.anchors = bookSet().anchors || [];
    S.tagsOk = !!j.tagsOk; S.ocrN = 0; S.auto = TextTags.readBook(S.book.pages.map(function () { return null; })); remerge();
    var pos = lsGet(POS_KEY, {});
    var idx = want != null ? want : (pos[id] || 0);
    S.idx = Math.max(0, Math.min(idx, S.book.pages.length - 1));
    S.undo = [];
    renderThumbs(); paintFilter(); go(S.idx, true);
    renderIdx(); flush(); loadOcr(id);
  }
  /* ページ番号：直したページ（目印）から後ろは、そこから 1 ずつ数える。目印より前は 画像の番号のまま */
  function bookSet() { var bs = {}; try { bs = JSON.parse(noteOf(BOOK_FILE).memo || '{}'); } catch (e) {} return bs; }
  function label(i) {
    var a = null;
    for (var k = 0; k < S.anchors.length; k++) if (S.anchors[k][0] <= i && (!a || S.anchors[k][0] > a[0])) a = S.anchors[k];
    return a ? a[1] + (i - a[0]) : i + 1;
  }
  function idxOfLabel(p) {
    for (var i = 0; i < S.book.pages.length; i++) if (label(i) === p) return i;
    var best = 0; for (var j = 0; j < S.book.pages.length; j++) if (label(j) <= p) best = j; // 抜けている番号は手前のページへ
    return best;
  }

  /* ---------- 左のページ一覧 ---------- */
  function renderThumbs() {
    $('thumbs').innerHTML = S.book.pages.map(function (p, i) {
      var u = IMG.url.get(p[0]);
      return '<button class="th" data-i="' + i + '" data-f="' + p[0] + '"><img alt=""' + (u ? ' src="' + u + '"' : '') + '><span>p.' + label(i) + '</span>' + dotHtml(p[0]) + '</button>';
    }).join('');
    // しまってあるページは一覧に小さく出す（取りには行かない）
    if (!IMG.obs) IMG.obs = new IntersectionObserver(function (es) {
      es.forEach(function (e) {
        if (!e.isIntersecting) return;
        var b = e.target, f = b.dataset.f, im = b.querySelector('img');
        IMG.obs.unobserve(b);
        if (im.getAttribute('src')) return;
        haveImg(f).then(function (yes) { if (yes) getImg(f).then(function (u) { if (!im.getAttribute('src')) im.src = u; }); });
      });
    }, { root: $('thumbs') });
    $('thumbs').querySelectorAll('.th').forEach(function (b) { IMG.obs.observe(b); });
    filterThumbs();
  }
  function dotHtml(file) {
    var n = S.notes[file]; if (!n) return '';
    var hs = holesOf(file), s = (n.marks.length > hs.length ? '🖍' : '') + (hs.length ? '穴' : '') + (n.qids.length ? n.qids.length : '') + (n.memo ? '✎' : '');
    return (s ? '<i class="dot">' + s + '</i>' : '') + (n.reads.length ? '<i class="rd" title="読んだ回数">✓' + n.reads.length + '</i>' : '');
  }
  function paintThumbDot(file) {
    var b = $('thumbs').querySelector('[data-f="' + file + '"]'); if (!b) return;
    b.querySelectorAll('.dot, .rd').forEach(function (d) { d.remove(); });
    b.insertAdjacentHTML('beforeend', dotHtml(file));
  }
  $('thumbs').addEventListener('click', function (e) {
    var b = e.target.closest('.th'); if (!b) return;
    go(Number(b.dataset.i));
  });

  /* ---------- 読んだ回数で絞る（view.rf：''＝すべて、'=0'＝ちょうど 0 回、'<2'＝2 回以下） ---------- */
  function readsAt(i) { var n = S.notes[S.book.pages[i][0]]; return n ? n.reads.length : 0; }
  function fits(c, rf) { var v = Number(rf.slice(1)); return !rf || (rf.charAt(0) === '<' ? c <= v : c === v); }
  function inFilter(i) { return fits(readsAt(i), view.rf); }
  function filterName(rf) { return rf === '=0' ? 'まだ読んでいない' : rf.slice(1) + (rf.charAt(0) === '<' ? ' 回以下' : ' 回読んだ'); }
  function paintFilter() {
    var counts = S.book.pages.map(function (p, i) { return readsAt(i); }), max = Math.max.apply(null, counts.concat([0])), opts = ['=0'], v;
    for (v = 1; v <= max; v++) if (counts.indexOf(v) >= 0) opts.push('=' + v);
    for (v = 1; v < max; v++) if (counts.indexOf(v) >= 0) opts.push('<' + v);
    if (view.rf && opts.indexOf(view.rf) < 0) opts.push(view.rf);
    $('readSel').innerHTML = '<option value="">すべてのページ</option>' + opts.map(function (rf) {
      return '<option value="' + esc(rf) + '">' + filterName(rf) + '（' + counts.filter(function (c) { return fits(c, rf); }).length + '）</option>';
    }).join('');
    $('readSel').value = view.rf; $('readSel').classList.toggle('on', !!view.rf);
    filterThumbs();
  }
  function filterThumbs() {
    $('thumbs').querySelectorAll('.th').forEach(function (b) { b.classList.toggle('off', !inFilter(Number(b.dataset.i))); });
  }
  // from から dir の向きに、絞り込みに合う最初のページ（なければ -1）
  function findPage(from, dir) {
    for (var i = from; i >= 0 && i < S.book.pages.length; i += dir) if (inFilter(i)) return i;
    return -1;
  }
  function step(dir) {
    if (!S.book) return;
    if (!view.rf) { go(S.idx + dir * view.spread); return; }
    var i = findPage(dir > 0 ? S.idx + view.spread : S.idx - 1, dir);
    if (i < 0) { toast((dir > 0 ? 'この先' : 'この前') + 'に「' + filterName(view.rf) + '」ページはありません'); return; }
    if (dir < 0 && view.spread === 2 && i > 0 && inFilter(i - 1)) i--;
    go(i);
  }
  $('readSel').addEventListener('change', function () {
    view.rf = this.value; lsSet(VIEW_KEY, view); this.blur(); // ← → がすぐ効くように
    if (!S.book) return;
    paintFilter();
    if (inFilter(S.idx)) return;
    var i = findPage(S.idx, 1); if (i < 0) i = findPage(S.idx, -1);
    if (i < 0) toast('「' + filterName(view.rf) + '」ページはありません'); else go(i);
  });

  /* ---------- ページの表示 ---------- */
  function go(i, first) {
    if (!S.book) return;
    var n = S.book.pages.length, sp = view.spread;
    i = Math.max(0, Math.min(i, n - 1));
    if (!first && i === S.idx && S.shown.length) return;
    S.idx = i; S.act = 0; S.open.clear(); closePop();
    var pos = lsGet(POS_KEY, {}); pos[S.book.id] = i; lsSet(POS_KEY, pos);
    location.replace('#b=' + S.book.id + '&f=' + S.book.pages[i][0]);
    renderPages();
    $('pgIn').value = label(i);
    $('pgInfo').textContent = '（' + (i + 1) + (sp === 2 && i + 1 < n ? '・' + (i + 2) : '') + ' / ' + n + ' 枚）';
    $('thumbs').querySelectorAll('.th.cur').forEach(function (b) { b.classList.remove('cur'); });
    for (var k = 0; k < sp; k++) {
      var b = $('thumbs').querySelector('[data-i="' + (i + k) + '"]');
      if (b) { b.classList.add('cur'); if (k === 0) b.scrollIntoView({ block: 'nearest' }); }
    }
    // 先読み
    for (var j = 0, a = i + sp - 1; j < sp * 2 + 2 && (a = findPage(a + 1, 1)) >= 0; j++) getImg(S.book.pages[a][0]).catch(function () {});
    if (i > 0) getImg(S.book.pages[i - 1][0]).catch(function () {});
    renderSide();
  }
  function renderPages() {
    var box = $('pages'); box.innerHTML = ''; S.shown = [];
    for (var k = 0; k < view.spread && S.idx + k < S.book.pages.length; k++) {
      var p = S.book.pages[S.idx + k], fixed = S.anchors.some(function (a) { return a[0] === S.idx + k; });
      var pv = document.createElement('div');
      pv.className = 'pv' + (k === S.act ? ' act' : '');
      pv.innerHTML = '<img alt="">' + '<canvas class="hl"></canvas><canvas class="top"></canvas><div class="ld">読み込み中…</div><div class="pno">p.' + label(S.idx + k) + (fixed ? ' 📍' : '') + '</div>';
      box.appendChild(pv);
      var o = { k: k, i: S.idx + k, file: p[0], el: pv, img: pv.querySelector('img'), cHl: pv.querySelector('canvas.hl'), cTop: pv.querySelector('canvas.top'), W: 0, H: 0, sc: 1 };
      S.shown.push(o);
      wirePage(o);
      o.img.onload = (function (o) { return function () { o.W = o.img.naturalWidth; o.H = o.img.naturalHeight; o.el.querySelector('.ld').remove(); layout(); }; })(o);
      (function (o) {
        getImg(o.file, true).then(function (u) { if (S.shown.indexOf(o) >= 0) o.img.src = u; })
          .catch(function (e) { var ld = o.el.querySelector('.ld'); if (ld) ld.textContent = '画像を読めませんでした：' + (e.message || e); });
      })(o);
    }
    box.classList.toggle('fw', view.fit === 'w');
  }
  function layout() {
    closePop();
    var box = $('pages'), cs = getComputedStyle(box);
    var availH = box.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom) - 22;
    var availW = box.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - 10 * (S.shown.length - 1);
    S.shown.forEach(function (o) {
      if (!o.W) return;
      var w = view.fit === 'w' ? availW / S.shown.length : o.W * availH / o.H;
      if (view.fit === 'h') w = Math.min(w, availW / S.shown.length); // 横に入らないときは幅で
      w = Math.floor(w);
      var h = Math.round(w * o.H / o.W);
      o.img.style.width = w + 'px'; o.img.style.height = h + 'px';
      o.sc = w / o.W;
      var dpr = window.devicePixelRatio || 1;
      [o.cHl, o.cTop].forEach(function (c) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); });
      if (RULER.on && RULER.file === o.file && !RULER.placed) { RULER.place(o.W, o.H); RULER.placed = true; }
      draw(o);
    });
  }
  window.addEventListener('resize', function () { clearTimeout(layout.t); layout.t = setTimeout(function () { if (!$('qPane').hidden !== (!!view.split && wide())) applySplit(); else layout(); }, 100); });

  /* ---------- 印を描く ---------- */
  function draw(o, live) {
    if (!o.W) return;
    var dpr = window.devicePixelRatio || 1, k = o.sc * dpr, marks = noteOf(o.file).marks.slice();
    if (live && live.o === o) marks.push(live.m);
    var gh = o.cHl.getContext('2d'), gt = o.cTop.getContext('2d');
    [gh, gt].forEach(function (g) { g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, g.canvas.width, g.canvas.height); g.setTransform(k, 0, 0, k, 0, 0); });
    marks.forEach(function (m) { if (m.t !== 'hole') drawMark(m.t === 'hl' ? gh : gt, m); });
    marks.forEach(function (m) { if (m.t === 'hole') drawHole(gt, m, o.sc, live && live.m === m); }); // 穴はほかの印の上
    if (RULER.on && RULER.file === o.file) RULER.draw(gt, o.sc);
  }
  function drawMark(g, m) {
    g.save();
    g.lineCap = 'round'; g.lineJoin = 'round';
    if (m.t === 'hl' || m.t === 'pen') {
      g.strokeStyle = m.c; g.lineWidth = m.lw; g.globalAlpha = m.t === 'hl' ? 0.55 : 1;
      if (m.t === 'hl') g.lineCap = 'butt';
      g.beginPath();
      m.pts.forEach(function (p, i) { if (i) g.lineTo(p[0], p[1]); else g.moveTo(p[0], p[1]); });
      if (m.pts.length === 1) g.lineTo(m.pts[0][0] + 0.1, m.pts[0][1]);
      g.stroke();
    } else if (m.t === 'rect') {
      if (m.f) { g.fillStyle = m.c; g.fillRect(m.x, m.y, m.w, m.h); }
      g.strokeStyle = m.c; g.lineWidth = m.lw; g.strokeRect(m.x, m.y, m.w, m.h);
    }
    g.restore();
  }
  function markBox(m) {
    if (m.t === 'rect' || m.t === 'hole') return { x: m.x, y: m.y, w: m.w, h: m.h };
    var xs = m.pts.map(function (p) { return p[0]; }), ys = m.pts.map(function (p) { return p[1]; });
    var x = Math.min.apply(null, xs), y = Math.min.apply(null, ys);
    return { x: x, y: y, w: Math.max.apply(null, xs) - x, h: Math.max.apply(null, ys) - y };
  }
  function pushUndo(file) { S.undo.push({ file: file, marks: JSON.stringify(noteOf(file).marks) }); if (S.undo.length > 100) S.undo.shift(); }
  function undo() {
    var u = S.undo.pop(); if (!u) { toast('元に戻すものはありません'); return; }
    closePop();
    if (u.hole) { // ○× の押しまちがい：その穴の数だけ戻す
      var h0 = holeById(u.file, u.hole); if (h0) Object.assign(h0, u.rec);
    } else {      // 印を戻すときは、そのあとに付けた ○× の数を巻き戻さない
      var now = {}; holesOf(u.file).forEach(function (h) { now[h.id] = h; });
      noteOf(u.file).marks = JSON.parse(u.marks).map(function (m) { return m.t === 'hole' && now[m.id] ? now[m.id] : m; });
    }
    touch(u.file); renderHoles();
    var o = S.shown.find(function (x) { return x.file === u.file; });
    if (o) draw(o); else toast('ほかのページの印を元に戻しました');
  }
  function r1(v) { return Math.round(v * 10) / 10; }

  /* ---------- 穴埋め：印の 1 つ（t:'hole'）として、ページの印と一緒に保存する ----------
     id・x・y・w・h（画像の点）・ok（正解の数）・ng（不正解の数）・bad（1＝最後が×で赤）・at（最後に答えた日時）。
     答えを見せているかどうかは保存しない（ページを移ると、また隠れる） */
  function holesOf(file) { var n = S.notes[file]; return n ? n.marks.filter(function (m) { return m.t === 'hole'; }) : []; }
  function holeById(file, id) { return holesOf(file).find(function (h) { return h.id === id; }); }
  function holeAt(file, p) {
    var hs = holesOf(file);
    for (var i = hs.length - 1; i >= 0; i--) { var h = hs[i]; if (p.x >= h.x && p.x <= h.x + h.w && p.y >= h.y && p.y <= h.y + h.h) return h; }
    return null;
  }
  function holeOpen(h) { return !!view.holeAll || S.open.has(h.id); }
  function drawHole(g, m, sc, live) {
    g.save();
    if (live) { g.fillStyle = 'rgba(0,0,0,.5)'; g.fillRect(m.x, m.y, m.w, m.h); }
    else if (holeOpen(m)) {
      g.strokeStyle = m.bad ? '#d92d20' : '#166534'; g.lineWidth = 1.5 / sc; g.setLineDash([5 / sc, 3 / sc]); g.strokeRect(m.x, m.y, m.w, m.h);
    } else {
      g.fillStyle = m.bad ? '#d92d20' : '#000'; g.fillRect(m.x, m.y, m.w, m.h);
      if (m.ok || m.ng) { // 正解／不正解の数
        var s = m.ok + '/' + m.ng, fs = Math.min(m.h * 0.75, m.w / (s.length * 0.62), 20 / sc);
        g.fillStyle = '#fff'; g.font = 'bold ' + fs + 'px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
        g.fillText(s, m.x + m.w / 2, m.y + m.h / 2);
      }
    }
    g.restore();
  }
  function shownOf(file) { return S.shown.find(function (x) { return x.file === file; }); }
  var pop = null; // 今出ている ○× の小窓 { el, file, id }
  function closePop() { if (pop) { pop.el.remove(); pop = null; } }
  function openPop(o, h) {
    closePop();
    var el = document.createElement('div'); el.className = 'hPop';
    el.innerHTML = '<div class="b"><button class="ok" data-h="ok" title="キーボードの 2 でも">○ 正解</button><button class="ng" data-h="ng" title="キーボードの 1 でも">× 不正解</button></div>' +
      '<div class="s"><span>正解 ' + h.ok + '・不正解 ' + h.ng + '</span>' + (h.ok || h.ng ? '<button data-h="zero" title="この穴の ○× の数を 0 に戻す（穴は残る）">この穴の履歴をリセット</button>' : '') + '<button data-h="del">穴を消す</button></div>';
    o.el.appendChild(el);
    var w = o.img.clientWidth, H = o.img.clientHeight, x = (h.x + h.w / 2) * o.sc - el.offsetWidth / 2, y = (h.y + h.h) * o.sc + 6;
    if (y + el.offsetHeight > H) y = h.y * o.sc - el.offsetHeight - 6;
    el.style.left = Math.max(4, Math.min(x, w - el.offsetWidth - 4)) + 'px'; el.style.top = Math.max(4, y) + 'px';
    pop = { el: el, file: o.file, id: h.id };
    el.addEventListener('click', function (e) { var b = e.target.closest('[data-h]'); if (b) holeAct(b.dataset.h); });
  }
  function holeAct(what) {
    if (!pop) return;
    var file = pop.file, h = holeById(file, pop.id), o = shownOf(file);
    if (!h) { closePop(); return; }
    if (what === 'del') {
      if ((h.ok || h.ng) && !confirm('この穴と、○× の記録（正解 ' + h.ok + '・不正解 ' + h.ng + '）を消しますか？')) return;
      pushUndo(file); noteOf(file).marks = noteOf(file).marks.filter(function (m) { return m !== h; });
    } else {
      S.undo.push({ file: file, hole: h.id, rec: { ok: h.ok, ng: h.ng, bad: h.bad, at: h.at } });
      if (S.undo.length > 100) S.undo.shift();
      if (what === 'zero') clearHole(h);
      else { if (what === 'ok') h.ok++; else h.ng++; h.bad = what === 'ng' ? 1 : 0; h.at = nowStr(); }
    }
    S.open.delete(h.id); closePop();
    touch(file); if (o) draw(o); renderHoles();
  }
  function clearHole(h) { h.ok = 0; h.ng = 0; h.bad = 0; h.at = ''; }
  // ○× の記録をまとめて 0 に戻す（穴そのもの・ほかの印・メモ・既読は残す）
  function resetHoles(files, name) {
    var tried = function (h) { return h.ok || h.ng; };
    files = files.filter(function (f) { return holesOf(f).some(tried); });
    var n = files.reduce(function (a, f) { return a + holesOf(f).filter(tried).length; }, 0);
    if (!n || !confirm(name + 'の穴 ' + n + ' 個の ○× の履歴を消して 0 に戻しますか？\n（元に戻せません。穴・印・メモ・読んだ履歴は残ります）')) return;
    closePop(); S.open.clear();
    files.forEach(function (f) { holesOf(f).forEach(clearHole); touch(f); });
    S.undo = S.undo.filter(function (u) { return !u.hole || files.indexOf(u.file) < 0; }); // ［↶］で消した数が戻らないように
    S.shown.forEach(function (o) { draw(o); }); renderHoles();
    toast(name + 'の穴の履歴をリセットしました（' + n + ' 個）', 4000);
  }
  // 穴を押した：隠れていれば見せて ○× を出す。見えていれば隠す
  function holeClick(o, h) {
    var was = pop && pop.id === h.id; closePop();
    if (view.holeAll) { if (!was) openPop(o, h); return; }
    if (S.open.has(h.id)) S.open.delete(h.id); else { S.open.add(h.id); openPop(o, h); }
    draw(o);
  }
  // 右の欄：このページと、この本の穴の数
  function renderHoles() {
    var o = actPage(), box = $('holes'); if (!o) return;
    var sum = function (hs) { var r = { n: hs.length, ok: 0, ng: 0, bad: 0 }; hs.forEach(function (h) { r.ok += h.ok; r.ng += h.ng; r.bad += h.bad ? 1 : 0; }); return r; };
    var txt = function (r) { return '穴 ' + r.n + '・正解 ' + r.ok + '・不正解 ' + r.ng + (r.bad ? '・<b>赤 ' + r.bad + '</b>' : ''); };
    var all = []; S.book.pages.forEach(function (p) { all = all.concat(holesOf(p[0])); });
    box.hidden = !all.length; if (!all.length) return;
    var a = sum(all);
    box.innerHTML = '<h3>穴埋め</h3><div>このページ：' + txt(sum(holesOf(o.file))) + '</div><div class="note">この本：' + txt(a) + '</div>' +
      (a.bad ? '<button id="nextBad" title="×のままの穴があるページへ（最後まで行くと始めに戻る）">次の赤い穴のページへ ▶</button>' : '') +
      '<div class="readReset">穴の履歴をリセット：<button class="link" data-hr="page"' + (sum(holesOf(o.file)).ok + sum(holesOf(o.file)).ng ? '' : ' disabled') + '>このページ</button><button class="link" data-hr="book"' + (a.ok + a.ng ? '' : ' disabled') + '>この本ぜんぶ</button></div>';
  }
  $('holes').addEventListener('click', function (e) {
    var r = e.target.closest('[data-hr]'), op = actPage();
    if (r && op) {
      if (r.dataset.hr === 'page') resetHoles([op.file], 'p.' + label(op.i) + ' ');
      else resetHoles(S.book.pages.map(function (p) { return p[0]; }), '「' + S.book.name + '」');
      return;
    }
    if (!e.target.closest('#nextBad')) return;
    var n = S.book.pages.length, from = S.idx + S.shown.length - 1;
    for (var k = 1; k <= n; k++) {
      var i = (from + k) % n;
      if (!holesOf(S.book.pages[i][0]).some(function (h) { return h.bad; })) continue;
      if (S.shown.some(function (x) { return x.i === i; })) break;
      go(i); return;
    }
    toast('赤い穴があるのは、このページだけです');
  });

  function wirePage(o) {
    var c = o.cTop, cur = null;
    function pt(e) { var r = c.getBoundingClientRect(); return { x: (e.clientX - r.left) / o.sc, y: (e.clientY - r.top) / o.sc }; }
    c.addEventListener('pointerdown', function (e) {
      if (e.button !== 0 || !o.W) return;
      setActive(o.k); closePop();
      var p = pt(e), tool = view.tool, onR = RULER.on && RULER.file === o.file;
      c.setPointerCapture(e.pointerId);
      if (onR) {
        var edge = (tool === 'hl' || tool === 'pen') ? RULER.snap(p, o.sc) : null;
        if (edge == null) {
          var h = RULER.hit(p, o.sc);
          if (h) { RULER.startDrag(p, h); cur = { ruler: true }; return; }
        } else {
          var lw0 = lineW(tool), q = RULER.project(p, edge, tool === 'pen' ? lw0 : 0);
          cur = { edge: edge, m: { t: tool, c: view[tool], lw: lw0, pts: [[r1(q.x), r1(q.y)]] } };
          return;
        }
      }
      var h1 = holeAt(o.file, p);
      if (h1 && tool === 'eraser') toast('穴は消しゴムでは消えません。穴を押して［穴を消す］で消します');
      if (h1 && tool !== 'eraser') { cur = { press: h1, p: p }; return; } // 押しただけなら答え、動かしたら印を描く
      begin(p);
    });
    function begin(p) {
      var tool = view.tool; cur = null;
      if (tool === 'hl' || tool === 'pen') cur = { m: { t: tool, c: view[tool], lw: lineW(tool), pts: [[r1(p.x), r1(p.y)]] } };
      else if (tool === 'rect') cur = { sx: p.x, sy: p.y, m: { t: 'rect', c: view.pen, lw: 3, x: p.x, y: p.y, w: 0, h: 0, f: view.fill ? 1 : 0 } };
      else if (tool === 'hole') cur = { sx: p.x, sy: p.y, m: { t: 'hole', id: Date.now().toString(36) + Math.random().toString(36).slice(2, 5), x: p.x, y: p.y, w: 0, h: 0, ok: 0, ng: 0, bad: 0, at: '' } };
      else if (tool === 'eraser') { cur = { erase: true, saved: false }; eraseAt(p); }
    }
    c.addEventListener('pointermove', function (e) {
      if (!cur) {
        var hv = holeAt(o.file, pt(e)), tip = hv ? '正解 ' + hv.ok + '・不正解 ' + hv.ng + (hv.at ? '（最後 ' + hv.at + '）' : '') : '';
        if (c.title !== tip) c.title = tip;
        if (hv && view.tool !== 'eraser') { c.style.cursor = 'pointer'; return; }
        if (view.tool === 'eraser') c.style.cursor = MarkTools.ERASER_CURSOR;
        else if (RULER.on && RULER.file === o.file && RULER.hit(pt(e), o.sc) && RULER.snap(pt(e), o.sc) == null) c.style.cursor = 'move';
        else c.style.cursor = view.tool === 'none' ? 'default' : 'crosshair';
        return;
      }
      var p = pt(e);
      if (cur.ruler) { RULER.moveDrag(p, e.shiftKey); draw(o); return; }
      if (cur.erase) { eraseAt(p); return; }
      if (cur.press) {
        if (view.tool === 'none' || Math.hypot(p.x - cur.p.x, p.y - cur.p.y) * o.sc < 6) return;
        begin(cur.p); if (!cur) return;
      }
      var m = cur.m;
      if (m.t === 'rect' || m.t === 'hole') { m.x = r1(Math.min(cur.sx, p.x)); m.y = r1(Math.min(cur.sy, p.y)); m.w = r1(Math.abs(p.x - cur.sx)); m.h = r1(Math.abs(p.y - cur.sy)); }
      else if (cur.edge != null) { var q = RULER.project(p, cur.edge, m.t === 'pen' ? m.lw : 0); m.pts = [m.pts[0], [r1(q.x), r1(q.y)]]; }
      else {
        var last = m.pts[m.pts.length - 1];
        if (Math.hypot(p.x - last[0], p.y - last[1]) * o.sc < 2) return;
        if (m.t === 'hl' && e.shiftKey) m.pts = [m.pts[0], [r1(p.x), r1(m.pts[0][1])]]; // Shift で横にまっすぐ
        else m.pts.push([r1(p.x), r1(p.y)]);
      }
      draw(o, { o: o, m: m });
    });
    function end(e) {
      if (!cur) return;
      var c0 = cur; cur = null;
      if (c0.press) { if (e.type === 'pointerup') holeClick(o, c0.press); return; }
      if (c0.ruler) { RULER.endDrag(); return; }
      if (c0.erase) { if (c0.saved) touch(o.file); return; }
      var m = c0.m;
      if ((m.t === 'rect' || m.t === 'hole') && (m.w * o.sc < 4 || m.h * o.sc < 4)) { draw(o); return; }
      pushUndo(o.file);
      noteOf(o.file).marks.push(m);
      touch(o.file); draw(o); if (m.t === 'hole') renderHoles();
    }
    c.addEventListener('pointerup', end);
    c.addEventListener('pointercancel', end);
    c.addEventListener('wheel', function (e) {
      if (RULER.on && RULER.file === o.file && RULER.wheel(pt(e), e.deltaY, e.shiftKey, o.sc)) { e.preventDefault(); draw(o); }
    }, { passive: false });
    function eraseAt(p) {
      var n = noteOf(o.file), rest = n.marks.filter(function (m) { return m.t !== 'hole'; }); // 穴（○×の記録つき）は消しゴムで消さない
      if (MarkTools.erase(rest, p, 10 / o.sc, markBox, function () { if (!cur.saved) { pushUndo(o.file); cur.saved = true; } })) { n.marks = rest.concat(holesOf(o.file)); draw(o); }
    }
  }
  function lineW(tool) { return tool === 'hl' ? 22 : 3; }
  function setActive(k) {
    if (S.act === k) return;
    S.act = k;
    S.shown.forEach(function (o) { o.el.classList.toggle('act', o.k === k); });
    renderSide();
  }
  function actPage() { return S.shown[S.act] || S.shown[0]; }

  /* ---------- 今どこか・キーワード・条文（自動＋手入力。拾い方は text-tags.js） ---------- */
  function parseTags(s) { try { var t = s ? JSON.parse(s) : {}; return t && typeof t === 'object' ? t : {}; } catch (e) { return {}; } }
  function tagsStr(t) {
    var o = {}; ['h', 'c', 's'].forEach(function (k) { if (t[k]) o[k] = t[k]; });
    ['k', 'a', 'x'].forEach(function (k) { if (t[k] && t[k].length) o[k] = t[k]; });
    return Object.keys(o).length ? JSON.stringify(o) : '';
  }
  // 読み取った文字：PC にしまってあるものをすぐ使い、裏で新しいものを取りに行く
  async function loadOcr(id) {
    var key = 'ocr|' + id, had = '';
    try { var c = await idb('readonly', function (st) { return st.get(key); }); if (c && c.text && S.book.id === id) { had = JSON.stringify(c.text); useOcr(c.text); } } catch (e) {}
    try {
      var j = await api({ action: 'textOcr', book: id });
      if (S.book.id !== id || JSON.stringify(j.text) === had) return;
      useOcr(j.text);
      idb('readwrite', function (st) { return st.put({ text: j.text, at: 9e15 }, key); }).catch(function () {});
    } catch (e) { if (!had) console.warn('ページの文字を読めません', e); }
  }
  function useOcr(text) {
    S.ocrN = Object.keys(text).length;
    S.auto = TextTags.readBook(S.book.pages.map(function (p) { try { return text[p[0]] ? JSON.parse(text[p[0]]) : null; } catch (e) { return null; } }));
    remerge(); renderPlace(); renderIdx();
  }
  function remerge() {
    S.m = TextTags.merge(S.auto, S.book.pages.map(function (p) { var n = S.notes[p[0]]; return n ? n.tags : null; }));
  }
  function tagsChanged(files) { files.forEach(touch); remerge(); renderPlace(); renderIdx(); }
  function chipsHtml(list, kind) {
    return list.map(function (x) {
      return '<span class="chip' + (x.m ? ' m' : '') + '"><button data-find="' + esc(x.s) + '" title="' + (x.m ? '手で登録' : '自動で登録') + '。押すとこの本の中を探す">' + esc(x.s) + '</button><button class="x" data-rm="' + kind + '" data-v="' + esc(x.s) + '" title="' + (x.m ? '消す' : 'このページから外す（読み直しても戻らない）') + '">×</button></span>';
    }).join('');
  }
  function renderPlace() {
    var o = actPage(), box = $('place'); if (!o || !S.m[o.i]) { box.innerHTML = ''; return; }
    // 入力の途中の字を消さない（ページが同じとき）
    var keep = box.dataset.f === o.file ? { k: ($('kwIn') || {}).value || '', a: ($('arIn') || {}).value || '' } : { k: '', a: '' }, foc = document.activeElement && document.activeElement.id;
    var m = S.m[o.i], n = noteOf(o.file), hid = (n.tags.x || []).length;
    box.dataset.f = o.file;
    box.innerHTML = '<div class="where">' + (m.hen ? '<div class="muted">' + esc(m.hen) + '</div>' : '') +
      (m.sho ? '<div class="c">' + esc(m.sho) + '</div><div class="bar"><i style="width:' + Math.round(m.at / m.of * 100) + '%"></i></div><div class="note">この章の ' + m.at + ' / ' + m.of + ' ページ目</div>' : m.hen ? '' : '<div class="muted">章はまだ登録がありません</div>') +
      (m.secs.length ? '<div class="s">▸ ' + m.secs.map(esc).join('<br>▸ ') + '</div>' : m.cont ? '<div class="s">▸ ' + esc(m.cont) + ' <span class="muted">（つづき）</span></div>' : '') + '</div>' +
      (S.tagsOk ? '<button class="link" id="plFix">章・見出しを直す</button>' : '') +
      '<div class="pf" id="plForm" hidden><span>編</span><input id="plH"><span>章</span><input id="plC" placeholder="第3章 人権の妥当領域"><span>見出し</span><input id="plS" placeholder="2 つ以上は ／ で区切る">' +
      '<div class="btns"><button id="plOk">決める</button><button class="link" id="plNo">やめる</button></div><div class="btns note">空にすると自動の登録に戻ります。同じ番号の章の名前を直すと、その章の全部のページが直ります。番号を変えると、このページから後ろが新しい章になります。</div></div>' +
      '<h4>キーワード</h4><div class="chips">' + chipsHtml(m.kw, 'k') + '</div>' +
      (S.tagsOk ? '<input id="kwIn" list="kwDl" placeholder="足す（Enter。、で区切ると一度に）  K キー"><datalist id="kwDl"></datalist>' : '') +
      '<h4>条文</h4><div class="chips">' + chipsHtml(m.ar, 'a') + '</div>' +
      (S.tagsOk ? '<input id="arIn" placeholder="足す（例 民177、不登法59条1項）">' : '<div class="note">サーバーが前の版なので、登録はまだできません。</div>') +
      (hid ? '<button class="link" id="plBack">外した自動の登録 ' + hid + ' 件を戻す</button>' : '') +
      (!S.ocrN ? '<div class="note">この本はまだ文字を読み取っていません。家の PC で「文字を読み取る」を実行すると、章・キーワード・条文が自動で入ります。</div>' : S.ocrN < S.book.pages.length ? '<div class="note">文字を読み取ったページ ' + S.ocrN + ' / ' + S.book.pages.length + '</div>' : '');
    if ($('kwIn')) { $('kwIn').value = keep.k; $('arIn').value = keep.a; if (foc === 'kwIn' || foc === 'arIn') $(foc).focus(); }
  }
  // 言葉・条文を足す。前に外した自動のものを打ったら、外したのを取り消す
  function addTags(kind, text) {
    var o = actPage(); if (!o || !S.tagsOk) return;
    var t = noteOf(o.file).tags, list = text.split(/[、,，\n]+/).map(function (s) { return kind === 'a' ? TextTags.cleanArticle(s) : s.trim(); }).filter(Boolean), done = 0;
    list.forEach(function (s) {
      t.x = (t.x || []).filter(function (v) { return v !== s; });
      if ((t[kind] || []).indexOf(s) >= 0) return;
      t[kind] = (t[kind] || []).concat([s]); done++;
    });
    if (list.length) { tagsChanged([o.file]); if (!done) toast('もう登録してあります'); }
  }
  function runOf(i, L) { // 自動の編・章が i と同じ、ひと続きのはじめのページ
    var v = S.auto[i][L]; while (i > 0 && S.auto[i - 1][L] === v) i--; return i;
  }
  function savePlace() {
    var o = actPage(), was = S.m[o.i], files = {}, num = function (s) { var m = /第\s*(\d+)/.exec(TextTags.norm(s)); return m ? m[1] : ''; };
    [['h', 'hen', 'plH'], ['c', 'sho', 'plC']].forEach(function (L) {
      var v = $(L[2]).value.trim(), au = S.auto[o.i][L[1]], j;
      if (v === was[L[1]]) return;
      var from = au && (!v || (num(v) && num(v) === num(au))) ? runOf(o.i, L[1]) : o.i;
      // 同じ章の中で前に直したものは、いったん消してから入れる
      for (j = from; j <= o.i || (from < o.i && j < S.auto.length && S.auto[j][L[1]] === au); j++) {
        var f = S.book.pages[j][0], n = S.notes[f]; if (n && n.tags[L[0]]) { delete n.tags[L[0]]; files[f] = 1; }
      }
      if (v) { var g = S.book.pages[from][0]; noteOf(g).tags[L[0]] = v; files[g] = 1; }
    });
    var s = $('plS').value.trim(), t = noteOf(o.file).tags;
    if (s !== was.secs.join('／')) { if (s && s !== S.auto[o.i].secs.join('／')) t.s = s; else delete t.s; files[o.file] = 1; }
    $('plForm').hidden = true;
    tagsChanged(Object.keys(files));
  }
  $('place').addEventListener('click', function (e) {
    var b = e.target.closest('button'), o = actPage(); if (!b || !o) return;
    var t = noteOf(o.file).tags, m = S.m[o.i];
    if (b.dataset.find) { view.idx = 1; $('idxQ').value = b.dataset.find; paintBar(); applySplit(); renderIdx(); }
    else if (b.dataset.rm) {
      if (!S.tagsOk) return;
      var k = b.dataset.rm, v = b.dataset.v, own = (t[k] || []).indexOf(v) >= 0;
      if (own) t[k] = t[k].filter(function (x) { return x !== v; });
      if (S.auto[o.i][k === 'k' ? 'kw' : 'ar'].indexOf(v) >= 0) t.x = (t.x || []).concat([v]);
      tagsChanged([o.file]);
    } else if (b.id === 'plFix') {
      $('plForm').hidden = !$('plForm').hidden;
      $('plH').value = m.hen; $('plC').value = m.sho; $('plS').value = m.secs.join('／');
    } else if (b.id === 'plNo') $('plForm').hidden = true;
    else if (b.id === 'plOk') savePlace();
    else if (b.id === 'plBack') { delete t.x; tagsChanged([o.file]); }
  });
  $('place').addEventListener('keydown', function (e) {
    if (e.key === 'Escape') { e.target.blur(); return; }
    if (e.key !== 'Enter' || e.isComposing || e.keyCode === 229) return; // 変換を決める Enter では足さない
    var id = e.target.id;
    if (id === 'kwIn' || id === 'arIn') { var v = e.target.value; e.target.value = ''; addTags(id === 'kwIn' ? 'k' : 'a', v); }
    else if (/^pl[HCS]$/.test(id)) savePlace();
  });
  // 入力の候補：この本で使った言葉
  $('place').addEventListener('focusin', function (e) {
    if (e.target.id !== 'kwIn') return;
    var set = new Set(); S.m.forEach(function (m) { m.kw.forEach(function (x) { set.add(x.s); }); });
    $('kwDl').innerHTML = Array.from(set).map(function (s) { return '<option value="' + esc(s) + '">'; }).join('');
  });

  /* ---------- 索引（目次・キーワード・条文・本文の検索） ---------- */
  function pBtn(i) { return '<button data-go="' + i + '">p.' + label(i) + '</button>'; }
  function gather(kind) { // 言葉 → 出てくるページ
    var map = new Map();
    S.m.forEach(function (m, i) { m[kind].forEach(function (x) { var r = map.get(x.s); if (!r) map.set(x.s, r = { s: x.s, p: [], m: 0 }); r.p.push(i); if (x.m) r.m = 1; }); });
    return Array.from(map.values());
  }
  function wordRow(r) { return '<div class="w' + (r.m ? ' m' : '') + '"><b>' + esc(r.s) + '</b>' + r.p.slice(0, 15).map(pBtn).join('') + (r.p.length > 15 ? '<span class="note">ほか ' + (r.p.length - 15) + '</span>' : '') + '</div>'; }
  function tocHtml() {
    var hen = null, sho = null, o = actPage(), cur = o ? o.i : -1, rows = [];
    S.m.forEach(function (m, i) {
      if (m.hen !== hen) { hen = m.hen; sho = null; if (hen) rows.push({ c: 'h', t: hen, i: i }); }
      if (m.sho !== sho) { sho = m.sho; if (sho) rows.push({ c: 'c', t: sho, i: i, n: m.of }); }
      m.secs.forEach(function (s) { rows.push({ c: 's', t: s, i: i }); });
    });
    var at = -1; rows.forEach(function (r, k) { if (r.i <= cur) at = k; });
    return rows.length ? rows.map(function (r, k) { return '<button class="r ' + r.c + (k === at ? ' cur' : '') + '" data-go="' + r.i + '"><span>' + esc(r.t) + '</span><em>p.' + label(r.i) + (r.n ? '（' + r.n + '）' : '') + '</em></button>'; }).join('')
      : '<div class="note">まだ章の登録がありません。右の欄の［章・見出しを直す］で入れるか、家の PC で「文字を読み取る」を実行します。</div>';
  }
  function findHtml(q) {
    var words = q.split(/[\s　]+/).map(TextTags.norm).filter(Boolean), art = TextTags.cleanArticle(q), isArt = /\d条/.test(art), h = '';
    var hit = function (s) { s = TextTags.norm(s); return words.every(function (w) { return s.indexOf(w) >= 0; }); };
    // 「民法9条」で「民法90条」は出さず、「民法9条1項」は出す。法律の名前なしの「177条」はどの法律でも
    var artHit = function (s) { var i = s.indexOf(art); return i >= 0 && !/\d/.test(s.charAt(i - 1)) && !/^の\d/.test(s.slice(i + art.length)); };
    var sec = []; S.m.forEach(function (m, i) { [i === 0 || S.m[i - 1].sho !== m.sho ? m.sho : ''].concat(m.secs).forEach(function (s) { if (s && hit(s)) sec.push([s, i]); }); });
    if (sec.length) h += '<h5>見出し</h5>' + sec.slice(0, 30).map(function (r) { return '<button class="r" data-go="' + r[1] + '"><span>' + esc(r[0]) + '</span><em>p.' + label(r[1]) + '</em></button>'; }).join('');
    var ar = gather('ar').filter(function (r) { return isArt ? artHit(r.s) : hit(r.s); }).sort(function (a, b) { return TextTags.cmpArticle(a.s, b.s); });
    if (ar.length) h += '<h5>条文</h5>' + ar.slice(0, 40).map(wordRow).join('');
    var kw = gather('kw').filter(function (r) { return hit(r.s); });
    if (kw.length) h += '<h5>キーワード</h5>' + kw.slice(0, 40).map(wordRow).join('');
    var tx = [];
    S.m.forEach(function (m, i) {
      var s = m.text.replace(/\n/g, '') + '\n' + TextTags.norm((S.notes[S.book.pages[i][0]] || {}).memo || '');
      if (!words.every(function (w) { return s.indexOf(w) >= 0; })) return;
      var k = s.indexOf(words[0]), a = Math.max(0, k - 14);
      tx.push('<button class="r" data-go="' + i + '"><span>' + esc(s.slice(a, k)) + '<mark>' + esc(words[0]) + '</mark>' + esc(s.slice(k + words[0].length, k + words[0].length + 24)) + '</span><em>p.' + label(i) + '</em></button>');
    });
    if (tx.length) h += '<h5>本文・メモ（' + tx.length + ' ページ）</h5>' + tx.slice(0, 80).join('');
    return h || '<div class="note">見つかりません。</div>';
  }
  function renderIdx() {
    if (!view.idx || !S.book) return;
    var q = $('idxQ').value.trim(), tab = view.idxTab, h;
    $('idxTabs').querySelectorAll('button').forEach(function (b) { b.classList.toggle('on', !q && b.dataset.tab === tab); });
    if (q) h = findHtml(q);
    else if (tab === 'kw') h = gather('kw').sort(function (a, b) { return b.m - a.m || b.p.length - a.p.length || a.p[0] - b.p[0]; }).map(wordRow).join('') || '<div class="note">まだありません。</div>';
    else if (tab === 'ar') {
      var law = null;
      h = gather('ar').sort(function (a, b) { return TextTags.cmpArticle(a.s, b.s); }).map(function (r) {
        var l = /^\D*/.exec(r.s)[0], t = l === law ? '' : '<h5>' + esc(l || '法律の名前なし') + '</h5>'; law = l; return t + wordRow(r);
      }).join('') || '<div class="note">まだありません。</div>';
    } else h = tocHtml();
    var list = $('idxList'), key = q + '|' + tab, top = list.scrollTop;
    list.innerHTML = h; list.scrollTop = renderIdx.key === key ? top : 0; renderIdx.key = key;
    var c = !q && tab === 'toc' && list.querySelector('.cur'); if (c) c.scrollIntoView({ block: 'nearest' });
  }
  $('idxQ').addEventListener('input', function () { clearTimeout(renderIdx.t); renderIdx.t = setTimeout(renderIdx, 200); });
  $('idxTabs').addEventListener('click', function (e) {
    var b = e.target.closest('[data-tab]'); if (!b) return;
    view.idxTab = b.dataset.tab; $('idxQ').value = ''; lsSet(VIEW_KEY, view); renderIdx();
  });
  $('idxList').addEventListener('click', function (e) { var b = e.target.closest('[data-go]'); if (b) go(Number(b.dataset.go)); });
  $('idxBtn').addEventListener('click', function () { view.idx = view.idx ? 0 : 1; paintBar(); applySplit(); renderIdx(); });

  /* ---------- 右の欄：問題・メモ ---------- */
  function renderSide() {
    var o = actPage(); if (!o) return;
    renderCurQ(); renderPlace(); renderHoles(); renderIdx();
    var n = noteOf(o.file);
    $('sideTitle').textContent = 'p.' + label(o.i) + (view.spread === 2 ? (o.k ? '（右）' : '（左）') : '');
    $('memo').value = n.memo;
    renderReads(o);
    $('qCount').textContent = n.qids.length ? n.qids.length + ' 問' : '';
    if (Q.none) {
      $('qLinked').innerHTML = '<div class="note">この PC には問題のデータがまだありません。<a href="./">問題集</a>を開いて同期すると、ここで問題を探してつなげます。' +
        (n.qids.length ? '<br>つながっている問題：ID ' + n.qids.join('、') : '') + '</div>';
    } else if (!Q.ready) {
      $('qLinked').innerHTML = '<div class="note">問題を読み込んでいます…</div>';
    } else {
      $('qLinked').innerHTML = n.qids.length ? n.qids.map(function (id) { return qCard(id, true); }).join('') : '<div class="note">まだありません。下で探して［＋ つなぐ］を押します。</div>';
    }
    search();
  }
  /* 既読：押すたびに 1 回ふえ、読んだ日時を残す（× でその 1 回を消す） */
  function renderReads(o) {
    var r = noteOf(o.file).reads, done = 0;
    S.book.pages.forEach(function (p) { var x = S.notes[p[0]]; if (x && x.reads.length) done++; });
    $('readCount').textContent = r.length;
    $('readBook').textContent = 'この本：読んだページ ' + done + ' / ' + S.book.pages.length;
    $('readList').innerHTML = r.length ? r.map(function (t, i) { return { t: t, i: i }; }).reverse().map(function (x, k) {
      return '<li><span>' + (r.length - k) + ' 回目</span>' + esc(x.t) + '<button class="del" data-rd="' + x.i + '" title="この 1 回を消す">×</button></li>';
    }).join('') : '<li class="note">まだ読んでいません。読み終えたら［✓ 読んだ］を押します（キーボードの R でも）。</li>';
    $('resetPage').disabled = !r.length; $('resetBook').disabled = !done;
  }
  // 履歴をまとめて消す（印・メモ・問題とのつながりは残す）
  function resetReads(files) {
    files.forEach(function (f) { noteOf(f).reads = []; touch(f); });
    paintFilter(); renderReads(actPage());
  }
  $('resetPage').addEventListener('click', function () {
    var o = actPage(); if (!o) return;
    var c = noteOf(o.file).reads.length;
    if (!c || !confirm('p.' + label(o.i) + ' の読んだ履歴 ' + c + ' 回分を消して 0 回に戻しますか？\n（元に戻せません。印・メモは残ります）')) return;
    resetReads([o.file]); toast('p.' + label(o.i) + ' を 0 回に戻しました');
  });
  $('resetBook').addEventListener('click', function () {
    if (!S.book || !actPage()) return;
    var files = S.book.pages.map(function (p) { return p[0]; }).filter(function (f) { return S.notes[f] && S.notes[f].reads.length; });
    if (!files.length || !confirm('「' + S.book.name + '」の読んだ履歴を、' + files.length + ' ページ分ぜんぶ消して 0 回に戻しますか？\n（元に戻せません。印・メモは残ります。ほかの本はそのままです）')) return;
    resetReads(files); toast('この本の読んだ履歴を消しました（' + files.length + ' ページ）', 4000);
  });
  // 記録したら ▶ と同じように次へ進む。見開きで左を読んだときは、先に右のページを選ぶ（右を飛ばさない）
  var readAt = 0;
  function addRead() {
    var o = actPage(); if (!o) return;
    if (Date.now() - readAt < 500) return; // 二度押しで次のページまで「読んだ」にしない
    readAt = Date.now();
    var n = noteOf(o.file);
    n.reads.push(nowStr()); touch(o.file); paintFilter(); renderReads(o);
    toast('p.' + label(o.i) + '：' + n.reads.length + ' 回目を記録しました');
    var right = S.shown[o.k + 1];
    if (right && inFilter(right.i)) setActive(right.k); else step(1);
  }
  $('readBtn').addEventListener('click', addRead);
  $('readList').addEventListener('click', function (e) {
    var b = e.target.closest('[data-rd]'), o = actPage(); if (!b || !o) return;
    var n = noteOf(o.file), i = Number(b.dataset.rd);
    if (!confirm(n.reads[i] + ' の記録を消しますか？')) return;
    n.reads.splice(i, 1); touch(o.file); paintFilter(); renderReads(o);
  });

  function preview(q) { return String(q || '').replace(/^\s*(問\s*\d+|Q\s*\d+|[□■☐✓✔]+)\s*$/gm, '').trim(); }
  function rateTxt(m) { var a = (m.c || 0) + (m.w || 0); return a ? Math.round(m.c / a * 100) + '%（○' + m.c + ' ×' + m.w + '）' : '未学習'; }
  function qCard(id, linked) {
    var m = Q.byId.get(id), t = Q.text.get(id) || { q: '', a: '' };
    if (!m) return '<div class="qc"><div class="h"><b>ID ' + id + '</b><span class="sp">（問題集にありません）</span>' + (linked ? '<button class="del" data-del="' + id + '">外す</button>' : '') + '</div></div>';
    return '<div class="qc' + (linked ? ' linked' : '') + '" data-id="' + id + '"><div class="h"><b>ID ' + id + '</b><span>' + esc(m.l || '') + '</span><span class="sp">' + rateTxt(m) + '</span>' +
      (linked ? '<button class="del" data-del="' + id + '" title="このページから外す">外す</button>' : '<button class="add" data-add="' + id + '">＋ つなぐ</button>') +
      '</div><div class="t clip"><span class="q">' + esc(preview(t.q)) + '</span></div></div>';
  }
  function linkQ(id, o, on) {
    var n = noteOf(o.file), has = n.qids.indexOf(id) >= 0;
    if (on === has) return;
    n.qids = on ? n.qids.concat([id]) : n.qids.filter(function (x) { return x !== id; });
    touch(o.file);
    tellFrame({ type: 'link', op: on ? 'add' : 'del', l: [id, S.book.id, o.file, 'p.' + label(o.i)], name: S.book.name });
    if (on) toast('ID ' + id + ' を p.' + label(o.i) + ' につなぎました');
    renderSide();
  }
  function cardClick(e) {
    var o = actPage(); if (!o) return;
    var add = e.target.closest('[data-add]'), del = e.target.closest('[data-del]'), t = e.target.closest('.t');
    if (add) linkQ(Number(add.dataset.add), o, true);
    else if (del) linkQ(Number(del.dataset.del), o, false);
    else if (t) {
      var card = t.closest('.qc'), qid = Number(card.dataset.id), tx = Q.text.get(qid) || { q: '', a: '' };
      if (t.classList.toggle('clip')) { var a = card.querySelector('.a'); if (a) a.remove(); }
      else card.insertAdjacentHTML('beforeend', '<div class="a">' + esc(tx.a) + '</div>');
    }
  }
  $('qLinked').addEventListener('click', cardClick);
  $('qResult').addEventListener('click', cardClick);

  function fillFilters() {
    var subj = new Set(), large = new Set();
    Q.metas.forEach(function (m) { if (m.s) subj.add(m.s); if (m.l) large.add(m.l); });
    var f = lsGet('sms.text.filter', { s: '不動産登記法', l: '' });
    $('qSubj').innerHTML = '<option value="">科目：すべて</option>' + Array.from(subj).sort().map(function (v) { return '<option' + (v === f.s ? ' selected' : '') + '>' + esc(v) + '</option>'; }).join('');
    $('qLarge').innerHTML = '<option value="">大分類：すべて</option>' + Array.from(large).sort().map(function (v) { return '<option' + (v === f.l ? ' selected' : '') + '>' + esc(v) + '</option>'; }).join('');
  }
  function search() {
    var box = $('qResult');
    if (!Q.ready) { box.innerHTML = ''; return; }
    var s = $('qSearch').value.trim(), subj = $('qSubj').value, large = $('qLarge').value;
    if (!s) { box.innerHTML = '<div class="note">言葉や ID を入れると、ここに出ます（科目・大分類で絞れます）。</div>'; return; }
    var o = actPage(), linked = o ? noteOf(o.file).qids : [], words = s.split(/[\s　]+/).filter(Boolean), out = [], total = 0;
    var ids = words.every(function (w) { return /^\d+$/.test(w); }) ? words.map(Number) : null;
    for (var i = 0; i < Q.metas.length; i++) {
      var m = Q.metas[i];
      if (ids) { if (ids.indexOf(m.id) < 0) continue; }
      else {
        if (subj && m.s !== subj) continue;
        if (large && m.l !== large) continue;
        var t = Q.text.get(m.id); if (!t) continue;
        var hay = t.q + '\n' + t.a;
        if (!words.every(function (w) { return hay.indexOf(w) >= 0; })) continue;
      }
      total++;
      if (out.length < 40 && linked.indexOf(m.id) < 0) out.push(m.id);
    }
    box.innerHTML = '<div class="note">' + total + ' 問' + (total > 40 ? '（はじめの 40 問）' : '') + '</div>' + out.map(function (id) { return qCard(id, false); }).join('');
  }
  $('qSearch').addEventListener('input', function () { clearTimeout(search.t); search.t = setTimeout(search, 200); });
  ['qSubj', 'qLarge'].forEach(function (id) {
    $(id).addEventListener('change', function () { lsSet('sms.text.filter', { s: $('qSubj').value, l: $('qLarge').value }); search(); });
  });
  $('memo').addEventListener('input', function () {
    var o = actPage(); if (!o) return;
    noteOf(o.file).memo = $('memo').value; touch(o.file);
  });

  /* ---------- 左に問題集（パソコンだけ）。右のテキストは勝手に動かさない ---------- */
  function wide() { return window.innerWidth >= 1000; }
  function tellFrame(msg) { var f = $('qFrame'); if (view.split && f.contentWindow) try { msg.sms = 1; f.contentWindow.postMessage(msg, location.origin); } catch (e) {} }
  function applySplit() {
    var on = !!view.split && wide();
    $('qPane').hidden = !on; $('splitter').hidden = !on;
    $('qPane').style.width = view.qw + 'px';
    if (on && !$('qFrame').getAttribute('src')) $('qFrame').src = './';
    if (!on) { S.curQ = null; }
    $('thumbs').hidden = !view.thumbs; $('idx').hidden = !view.idx;
    renderCurQ(); layout();
  }
  $('qFrame').addEventListener('load', function () { tellFrame({ type: 'hello' }); });
  window.addEventListener('message', function (e) {
    var d = e.data;
    if (e.origin !== location.origin || !d || !d.sms || e.source !== $('qFrame').contentWindow) return;
    if (d.type === 'q') { S.curQ = d.id == null ? null : Number(d.id); renderCurQ(); }
    else if (d.type === 'open') openPage(d.b, d.f);
  });
  // 本とページを開く（ほかの本なら本を替える）
  async function openPage(b, f) {
    if (!S.book || b !== S.book.id) {
      if (!S.books.some(function (x) { return x.id === b; })) { toast('その本は「アプリ用」フォルダにありません'); return; }
      flush(); $('bookSel').value = b; lsSet('sms.text.book', b);
      await openBook(b, null);
    }
    var i = S.book.pages.findIndex(function (p) { return p[0] === f; });
    if (i >= 0) go(i);
  }
  // この本で、その問題とつないだページ
  function pagesOf(id) {
    var out = [];
    if (!S.book) return out;
    S.book.pages.forEach(function (p, i) { var n = S.notes[p[0]]; if (n && n.qids.indexOf(id) >= 0) out.push(i); });
    return out;
  }
  function renderCurQ() {
    var box = $('curQ'), o = actPage();
    if (S.curQ == null || !view.split || !o) { box.hidden = true; return; }
    var id = S.curQ, m = Q.byId.get(id), t = Q.text.get(id), on = noteOf(o.file).qids.indexOf(id) >= 0, pages = pagesOf(id);
    box.hidden = false;
    box.innerHTML = '<div class="h"><b>解いている問題 ID ' + id + '</b><span>' + esc(m ? m.l || '' : '') + '</span></div>' +
      (t ? '<div class="t">' + esc(preview(t.q)) + '</div>' : '') +
      '<div class="btns">' + (on
        ? '<span>✓ p.' + label(o.i) + ' につないであります</span><button class="off" data-cq="off">外す</button>'
        : '<button class="main" data-cq="on" title="キーボードの L でも同じ">＋ この p.' + label(o.i) + ' につなぐ</button>') + '</div>' +
      (pages.filter(function (i) { return i !== o.i; }).length ? '<div class="btns" style="margin-top:6px">つないだページ：' + pages.filter(function (i) { return i !== o.i; }).map(function (i) {
        return '<button data-jump="' + i + '">p.' + label(i) + ' へ</button>';
      }).join('') + '</div>' : '');
  }
  $('curQ').addEventListener('click', function (e) {
    var b = e.target.closest('button'), o = actPage(); if (!b || !o || S.curQ == null) return;
    if (b.dataset.cq) linkQ(S.curQ, o, b.dataset.cq === 'on');
    else if (b.dataset.jump) go(Number(b.dataset.jump));
  });
  $('dlBtn').addEventListener('click', async function () {
    if (!S.book) return;
    var btn = this, files = S.book.pages.map(function (p) { return p[0]; }), need = [];
    for (var i = 0; i < files.length; i++) if (!(await haveImg(files[i]))) need.push(files[i]);
    if (!need.length) { toast('この本は全部 PC にしまってあります'); return; }
    var total = need.length, got = 0, bad = 0;
    btn.disabled = true;
    var paint = function () { btn.textContent = '⬇ ' + got + ' / ' + total; };
    paint();
    await Promise.all(need.map(function (f) { return getImg(f).then(function () { got++; paint(); }, function () { bad++; }); }));
    btn.disabled = false; btn.textContent = '⬇ 本をしまう';
    toast(bad ? bad + ' ページ取れませんでした。もう一度押すと続きから' : 'この本を全部 PC にしまいました（これからはすぐ開きます）', 4000);
  });
  $('splitBtn').addEventListener('click', function () { view.split = view.split ? 0 : 1; paintBar(); applySplit(); });
  $('thumbBtn').addEventListener('click', function () { view.thumbs = view.thumbs ? 0 : 1; paintBar(); applySplit(); });
  $('splitter').addEventListener('pointerdown', function (e) {
    var sp = this, x0 = e.clientX, w0 = view.qw;
    sp.setPointerCapture(e.pointerId); sp.classList.add('drag'); document.body.classList.add('dragging');
    function mv(ev) { view.qw = Math.max(320, Math.min(900, w0 + ev.clientX - x0)); $('qPane').style.width = view.qw + 'px'; }
    function up() { sp.removeEventListener('pointermove', mv); sp.removeEventListener('pointerup', up); sp.classList.remove('drag'); document.body.classList.remove('dragging'); lsSet(VIEW_KEY, view); layout(); }
    sp.addEventListener('pointermove', mv); sp.addEventListener('pointerup', up);
  });

  /* ---------- 上の帯 ---------- */
  function paintBar() {
    $('spreadBtn').classList.toggle('on', view.spread === 2);
    $('splitBtn').classList.toggle('on', !!view.split);
    $('thumbBtn').classList.toggle('on', !!view.thumbs);
    $('fitBtn').textContent = view.fit === 'h' ? '↕ 高さ' : '↔ 幅';
    document.querySelectorAll('#tools [data-tool]').forEach(function (b) { b.classList.toggle('on', b.dataset.tool === view.tool); });
    $('idxBtn').classList.toggle('on', !!view.idx);
    $('fillBtn').classList.toggle('on', !!view.fill);
    $('rulerBtn').classList.toggle('on', RULER.on);
    $('holeBtn').classList.toggle('on', !!view.holeAll);
    var kind = view.tool === 'hl' ? 'hl' : 'pen';
    $('colors').innerHTML = view.tool === 'hole' ? '' : COLORS[kind].map(function (c) { return '<button class="sw' + (view[kind] === c ? ' on' : '') + '" data-c="' + c + '" style="background:' + c + '" title="色"></button>'; }).join('');
    lsSet(VIEW_KEY, view);
  }
  $('tools').addEventListener('click', function (e) {
    var b = e.target.closest('[data-tool]'); if (!b) return;
    view.tool = b.dataset.tool; paintBar();
  });
  $('colors').addEventListener('click', function (e) {
    var b = e.target.closest('[data-c]'); if (!b) return;
    view[view.tool === 'hl' ? 'hl' : 'pen'] = b.dataset.c; paintBar();
  });
  $('fillBtn').addEventListener('click', function () { view.fill = view.fill ? 0 : 1; if (view.tool !== 'rect') view.tool = 'rect'; paintBar(); });
  $('rulerBtn').addEventListener('click', function () {
    var o = actPage();
    if (RULER.on) { RULER.on = false; }
    else if (o) { RULER.on = true; RULER.file = o.file; RULER.placed = false; if (o.W) { RULER.place(o.W, o.H); RULER.placed = true; } }
    paintBar(); S.shown.forEach(function (x) { draw(x); });
  });
  $('undoBtn').addEventListener('click', undo);
  $('holeBtn').addEventListener('click', function () {
    view.holeAll = view.holeAll ? 0 : 1; S.open.clear(); closePop(); paintBar(); S.shown.forEach(function (x) { draw(x); });
  });
  $('spreadBtn').addEventListener('click', function () { view.spread = view.spread === 2 ? 1 : 2; paintBar(); go(S.idx, true); });
  $('fitBtn').addEventListener('click', function () { view.fit = view.fit === 'h' ? 'w' : 'h'; paintBar(); layout(); });
  $('prevBtn').addEventListener('click', function () { step(-1); });
  $('nextBtn').addEventListener('click', function () { step(1); });
  $('pgIn').addEventListener('keydown', function (e) {
    if (e.key !== 'Enter') return;
    var p = Number(this.value.replace(/[^\d-]/g, ''));
    if (!isFinite(p)) return;
    go(idxOfLabel(p)); this.blur();
  });
  $('bookSel').addEventListener('change', function () { flush(); openBook(this.value).catch(fail); });
  $('pgFixBtn').addEventListener('click', function () {
    var o = actPage(); if (!o) return;
    var box = $('pgFix'); box.hidden = !box.hidden;
    if (!box.hidden) { $('pgFixIn').value = label(o.i); $('pgFixIn').select(); }
  });
  function setAnchor(p) {
    var o = actPage(); if (!o) return;
    S.anchors = S.anchors.filter(function (a) { return a[0] !== o.i; });
    if (p != null) S.anchors.push([o.i, p]);
    S.anchors.sort(function (a, b) { return a[0] - b[0]; });
    var bn = noteOf(BOOK_FILE), bs = bookSet();
    delete bs.off; bs.anchors = S.anchors; bn.memo = JSON.stringify(bs); touch(BOOK_FILE);
    Object.keys(S.notes).forEach(function (f) { var x = S.notes[f]; if (f !== BOOK_FILE && hasData(x)) touch(f); });
    $('pgFix').hidden = true;
    renderThumbs(); go(S.idx, true);
  }
  $('pgFixOk').addEventListener('click', function () {
    var p = Number($('pgFixIn').value.replace(/[^\d-]/g, ''));
    if (!$('pgFixIn').value.trim() || !isFinite(p)) { toast('ページ番号を数字で入れてください'); return; }
    setAnchor(p);
  });
  $('pgFixIn').addEventListener('keydown', function (e) { if (e.key === 'Enter') $('pgFixOk').click(); });
  $('pgFixDel').addEventListener('click', function () { setAnchor(null); });
  document.addEventListener('keydown', function (e) {
    var tag = (e.target.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); undo(); return; }
    if (pop && (e.key === '1' || e.key === '2')) { holeAct(e.key === '2' ? 'ok' : 'ng'); return; }
    if (pop && e.key === 'Escape') { closePop(); return; }
    if (e.key.toLowerCase() === 'l' && !e.ctrlKey && !e.metaKey && S.curQ != null && actPage()) { // 解いている問題を、このページにつなぐ／外す
      var o = actPage(); linkQ(S.curQ, o, noteOf(o.file).qids.indexOf(S.curQ) < 0); return;
    }
    if (e.key.toLowerCase() === 'k' && !e.ctrlKey && !e.metaKey && $('kwIn')) { e.preventDefault(); $('kwIn').focus(); return; }
    if (e.key.toLowerCase() === 'f' && !e.ctrlKey && !e.metaKey) { e.preventDefault(); if (!view.idx) $('idxBtn').click(); $('idxQ').focus(); $('idxQ').select(); return; }
    if (e.key.toLowerCase() === 'r' && !e.ctrlKey && !e.metaKey) { if (!e.repeat) addRead(); return; }
    if (e.key === 'ArrowRight' || e.key === 'PageDown') { e.preventDefault(); step(1); }
    else if (e.key === 'ArrowLeft' || e.key === 'PageUp') { e.preventDefault(); step(-1); }
  });

  function fail(e) { $('pages').innerHTML = '<div class="msg">読み込めませんでした：' + esc(e.message || e) + '</div>'; }

  /* ---------- はじめ ---------- */
  async function start() {
    paintBar(); paintSave(); applySplit();
    if (!gasUrl()) {
      $('pages').innerHTML = '<div class="msg">接続先がまだありません。<br>先に <a href="./">問題集</a> の［設定］で接続先（GAS の URL）を入れてください。この PC で一度入れれば、テキストの画面も同じものを使います。</div>';
      return;
    }
    loadQuestions().then(function () { if (Q.ready) fillFilters(); renderSide(); });
    var h = new URLSearchParams(location.hash.slice(1));
    var j = await api({ action: 'textBooks' });
    S.books = j.books;
    if (!S.books.length) { $('pages').innerHTML = '<div class="msg">ドライブの「アプリ用」フォルダに本のフォルダがありません。</div>'; return; }
    var bid = h.get('b'), want = null;
    if (!S.books.some(function (b) { return b.id === bid; })) bid = lsGet('sms.text.book', S.books[0].id);
    if (!S.books.some(function (b) { return b.id === bid; })) bid = S.books[0].id;
    $('bookSel').innerHTML = S.books.map(function (b) { return '<option value="' + b.id + '"' + (b.id === bid ? ' selected' : '') + '>' + esc(b.name) + '</option>'; }).join('');
    lsSet('sms.text.book', bid);
    await openBook(bid, null);
    var f = h.get('f');
    if (f && h.get('b') === bid) { var i = S.book.pages.findIndex(function (p) { return p[0] === f; }); if (i >= 0) go(i); }
  }
  $('bookSel').addEventListener('change', function () { lsSet('sms.text.book', this.value); });
  start().catch(fail);
  console.log('テキスト v' + VER);
})();
