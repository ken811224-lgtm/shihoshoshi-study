/* 司法書士スマホ学習：画面と出題・同期 */
(function () {
  'use strict';
  var APP_VERSION = '1.12.0';
  var GAS_PAT = /^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/;
  var URL_KEY = 'sms.url', FS_KEY = 'sms.fs', RESUME_KEY = 'sms.resume';
  var PAGE = 500, LIST_STEP = 50;

  var db, metas = [], byId = new Map();
  var settings = { subject: '', large: '', startId: 0, walk: 0, fix: 0 }; // 絞り込みは端末ごと
  var study = { own: 0, rest: 0 }, conflicts = [], deviceId = ''; // 学習回数 ＝ この端末 ＋ ほかの合計
  var daily = {}, needDaily = true; // 日ごとの回答数（鍵は 20261121 の形）
  var goalDaily = {}; // 日ごとの 10問達成の回数（10・20・30 問目でそれぞれ 1 回）
  var DASH_KEY = 'sms.dash';
  var textLinks = { at: 0, links: [], books: {} }, textById = new Map(); // テキスト（基本書）のページとのリンク
  var EMBED = window.parent !== window; // PC のテキスト画面の左に入っているとき
  if (EMBED) document.getElementById('textBtn').hidden = true; // もう右にテキストが出ている
  function tellParent(msg) { if (EMBED) try { msg.sms = 1; window.parent.postMessage(msg, location.origin); } catch (e) {} }
  var grading = false, gradeSeq = 0; // ○×の処理中（二度押しを止める）
  var LAUNCH_KEY = 'sms.launch', LAUNCH_GOAL = 10, LAUNCH_AWAY = 5 * 60000; // 5 分以上離れたら、次は 0 から
  var launch = { n: 0, away: 0 }; // 立ち上げてから解いた数
  var S = { tab: 'home', view: 'home', mode: null, curId: null, revealed: false, trail: [], editId: null, editFrom: null,
    syncing: false, pending: 0, wantReload: false, list: { q: '', s: '', l: '', flag: '', shown: LIST_STEP, ids: [] } };

  var $ = function (id) { return document.getElementById(id); };
  var main = $('main');
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function toast(msg, ms) { var t = $('toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toast.t); toast.t = setTimeout(function () { t.classList.remove('show'); }, ms || 2200); }
  function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 10); }
  function gasUrl() { try { return localStorage.getItem(URL_KEY) || ''; } catch (e) { return ''; } }

  /* ---------- 端末の保存場所 ---------- */
  function openDb() {
    return new Promise(function (ok, ng) {
      var r = indexedDB.open('shihoshoshi-study', 1);
      r.onupgradeneeded = function () {
        var d = r.result;
        d.createObjectStore('meta', { keyPath: 'id' });
        d.createObjectStore('text', { keyPath: 'id' });
        d.createObjectStore('ops', { keyPath: 'seq', autoIncrement: true });
        d.createObjectStore('kv');
      };
      r.onsuccess = function () { ok(r.result); };
      r.onerror = function () { ng(r.error); };
    });
  }
  function req(store, mode, fn) {
    return new Promise(function (ok, ng) {
      var tx = db.transaction(store, mode), out;
      var r = fn(tx.objectStore(store));
      if (r) r.onsuccess = function () { out = r.result; };
      tx.oncomplete = function () { ok(out); };
      tx.onerror = function () { ng(tx.error); };
      tx.onabort = function () { ng(tx.error); };
    });
  }
  var kvGet = function (k) { return req('kv', 'readonly', function (s) { return s.get(k); }); };
  var kvSet = function (k, v) { return req('kv', 'readwrite', function (s) { return s.put(v, k); }); };
  var getText = function (id) { return req('text', 'readonly', function (s) { return s.get(id); }); };

  function putRows(rows) {
    return new Promise(function (ok, ng) {
      var tx = db.transaction(['meta', 'text'], 'readwrite'), m = tx.objectStore('meta'), t = tx.objectStore('text');
      rows.forEach(function (r) {
        if (r[15]) { m.delete(r[0]); t.delete(r[0]); return; }
        m.put(toMeta(r)); t.put({ id: r[0], q: r[1], a: r[2] });
      });
      tx.oncomplete = ok;
      tx.onerror = function () { ng(tx.error); };
      tx.onabort = function () { ng(tx.error); };
    });
  }
  function toMeta(r) {
    return { id: r[0], s: r[3], l: r[4], m: r[5], n: r[6], c: r[7], w: r[8], lv: r[9], next: r[10], last: r[11], walk: r[12], fix: r[13], debt: r[14], tt: r[17] || 0 };
  }
  function applyRowsToMemory(rows) {
    rows.forEach(function (r) {
      var old = byId.get(r[0]);
      if (r[15]) {
        if (old) { metas.splice(metas.indexOf(old), 1); byId.delete(r[0]); }
        return;
      }
      var nm = toMeta(r);
      if (old) Object.assign(old, nm); else { metas.push(nm); byId.set(nm.id, nm); }
    });
    metas.sort(function (a, b) { return a.id - b.id; });
  }
  async function saveMeta(m) { await req('meta', 'readwrite', function (s) { return s.put(m); }); }
  async function addOp(type, id, data) {
    await req('ops', 'readwrite', function (s) { return s.add({ opId: uid(), type: type, id: id, data: data }); });
    S.pending++; paintSync(); scheduleSync();
  }

  /* ---------- 出題（5 問で 1 回り：未学習 3・前に×だった問題 1・復習の時期 1） ---------- */
  function answered(m) { return (m.c || 0) + (m.w || 0); }
  function rate(m) { var n = answered(m); return n ? m.c / n : 0; }
  function nullLast(v) { return v == null ? Infinity : v; }
  function cmpDue(a, b) { return nullLast(a.next) - nullLast(b.next) || b.w - a.w || rate(a) - rate(b) || a.id - b.id; }
  var DAY = 86400000;
  function isMiss(m) { return m.last != null && m.next != null && m.next >= m.last && m.next - m.last <= 31 * 60000; } // 最後が×（次回が 30 分後）
  function missWaiting(m, now) { return isMiss(m) && now - m.last < DAY; } // ×から 1 日たつまでは出さない
  var REAL_FROM = new Date(2010, 0, 1).getTime();
  function poolFor(mode) {
    var st = settings;
    return metas.filter(function (m) {
      if (st.walk && !m.walk) return false;
      if (mode === 'id') return m.id >= (st.startId || 0);
      if (mode === 'subject') {
        if (st.subject && m.s !== st.subject) return false;
        if (st.large && m.l !== st.large) return false;
        if (st.fix && !m.fix) return false;
      }
      return true;
    });
  }
  function best(list, cmp) { var b = null; for (var i = 0; i < list.length; i++) if (!b || cmp(list[i], b) < 0) b = list[i]; return b; }
  function pickNext(mode, curId) {
    var pool = poolFor(mode);
    if (mode === 'id') {
      var after = pool.filter(function (m) { return curId == null || m.id > curId; });
      return after.length ? after[0].id : null;
    }
    var now = Date.now(), others = pool.filter(function (m) { return m.id !== curId; });
    var k = (study.own + study.rest) % 5, hit;
    if (k <= 2) {
      hit = best(others.filter(function (m) { return answered(m) === 0; }), function (a, b) { return a.id - b.id; });
      if (hit) return hit.id;
    } else if (k === 4) { // 最後に×だった問題（1 日おいて・古い×から）。○を取れば外れる
      hit = best(others.filter(function (m) { return isMiss(m) && !missWaiting(m, now); }), function (a, b) { return a.last - b.last || a.id - b.id; });
      if (hit) return hit.id;
    }
    hit = best(others.filter(function (m) { return m.next != null && answered(m) > 0 && !missWaiting(m, now); }), cmpDue);
    if (!hit) hit = best(others.filter(function (m) { return answered(m) > 0; }), cmpDue); // ほかに出せる問題がないときだけ、×から 1 日たたない問題も
    return hit ? hit.id : null;
  }
  function startOfToday() { var d = new Date(); d.setHours(0, 0, 0, 0); return d.getTime(); }
  function addDays(ms, n) { var d = new Date(ms); d.setDate(d.getDate() + n); return d.getTime(); }

  async function grade(ok) {
    if (grading) return; // 次の問題が出るまでの二度押しは数えない
    grading = true; gradeSeq++;
    try {
      var m = byId.get(S.curId);
      if (!m) { toast('この問題は別の端末で消されました'); await nextQuestion(); return; }
      var now = Date.now();
      if (ok) {
        m.lv = Math.min(m.lv || 0, m.c || 0); // レベルは正解数を超えない（元データの異常値よけ）
        m.next = addDays(startOfToday(), Math.pow(2, Math.min(m.lv + 2, 16))); // 4・8・16・32 日…
        m.lv = m.lv + 1; m.c = (m.c || 0) + 1; m.debt = Math.max(0, (m.debt || 0) - 1);
      } else {
        m.next = now + 30 * 60000;
        m.lv = Math.max(0, Math.min(m.lv || 0, m.c || 0) - 1); m.w = (m.w || 0) + 1; m.debt = (m.debt || 0) + 1;
      }
      m.last = now;
      study.own++;
      launch.n++; saveLaunch();
      var dk = dayKey(now); daily[dk] = (daily[dk] || 0) + 1;
      await kvSet('daily', daily);
      var hitGoal = launch.n % LAUNCH_GOAL === 0 ? launch.n : 0;
      if (hitGoal) {
        goalDaily[dk] = (goalDaily[dk] || 0) + 1;
        await kvSet('goalDaily', goalDaily);
        await addOp('goal', 0, { at: now, n: hitGoal });
      }
      await saveMeta(m);
      await kvSet('study', study);
      await kvSet('countDirty', true);
      await addOp('grade', m.id, { ok: ok, at: now, iv: 2 }); // 送るのは結果と時刻だけ。数値はサーバーが時刻順に計算する
      await nextQuestion();
      if (hitGoal) toast('🎯 ' + hitGoal + '問 達成！（今日 ' + (goalDaily[dk] || 0) + ' 回目）', 3000);
    } finally {
      grading = false;
    }
  }
  function nextQuestion() {
    var id = pickNext(S.mode, S.curId);
    if (id == null) { toast('出せる問題がありません'); go('home'); return; }
    if (S.curId != null) S.trail.push(S.curId);
    if (S.trail.length > 50) S.trail.shift();
    return showQuestion(id);
  }

  /* ---------- 画面 ---------- */
  var TITLES = { home: 'ホーム', list: '問題', add: '問題を追加', settings: '設定', study: '学習', edit: '問題を修正', conflict: '修正がぶつかった問題' };
  function go(view) {
    var sub = view === 'study' || view === 'edit' || view === 'conflict';
    S.view = view;
    if (!sub) S.tab = view;
    if (view !== 'study') tellParent({ type: 'q', id: null });
    $('title').textContent = TITLES[view] || '';
    $('backBtn').hidden = !sub;
    $('tabs').hidden = sub;
    document.querySelectorAll('#tabs button').forEach(function (b) { b.classList.toggle('on', b.dataset.tab === S.tab); });
    main.scrollTop = 0;
    if (view === 'home') renderHome();
    else if (view === 'list') renderList();
    else if (view === 'add') renderEdit(null);
    else if (view === 'settings') renderSettings();
    else if (view === 'conflict') renderConflict();
    if (S.wantReload && view !== 'edit' && view !== 'add') doReload();
  }
  function uniq(key, filter) {
    var set = new Set();
    metas.forEach(function (m) { if (m[key] && (!filter || filter(m))) set.add(m[key]); });
    return Array.from(set).sort(function (a, b) { return a.localeCompare(b, 'ja'); });
  }
  function options(list, cur, blank) {
    return '<option value="">' + esc(blank) + '</option>' + list.map(function (v) {
      return '<option value="' + esc(v) + '"' + (v === cur ? ' selected' : '') + '>' + esc(v) + '</option>';
    }).join('');
  }

  function renderHome() {
    if (!gasUrl() && !metas.length) {
      main.innerHTML = '<div class="card"><h2>はじめに</h2><p class="muted">設定でデータの接続先を入れると、問題を読み込みます。</p><button class="btn primary" data-act="goSettings">設定を開く</button></div>';
      return;
    }
    var today = startOfToday(), todayN = 0, total = 0, due = 0, fresh = 0, now = Date.now();
    metas.forEach(function (m) {
      var a = answered(m); total += a;
      if (m.last != null && m.last >= today && a) todayN++;
      if (!a) fresh++; else if (m.next != null && m.next <= now) due++;
    });
    var st = settings;
    main.innerHTML = launchHtml() +
      (conflicts.length ? '<div class="card"><h2>修正がぶつかった問題 ' + conflicts.length + ' 件</h2><p class="muted">別の端末でも同じ問題が直されています。どちらを残すか選んでください。</p><button class="btn primary" data-act="openConflict">確認する</button></div>' : '') +
      '<div class="card"><div class="stats">' +
      '<div class="stat"><b>' + todayN.toLocaleString() + '</b><span>今日の回答</span></div>' +
      '<div class="stat"><b>' + due.toLocaleString() + '</b><span>復習の時期</span></div>' +
      '<div class="stat"><b>' + fresh.toLocaleString() + '</b><span>未学習</span></div>' +
      '</div><p class="muted" style="margin:10px 0 0">総回答 ' + total.toLocaleString() + ' ／ 問題 ' + metas.length.toLocaleString() + ' 件</p></div>' +
      '<div class="card stack"><button class="btn primary" data-act="start" data-mode="anki">全体で学習</button>' +
      '<label class="check"><input type="checkbox" id="walkOnly"' + (st.walk ? ' checked' : '') + '>ウォーク問だけ</label></div>' +
      '<div class="card"><h2>科目別</h2>' +
      '<label class="f">科目<select id="fSubject">' + options(uniq('s'), st.subject, 'すべて') + '</select></label>' +
      '<label class="f">大分類<select id="fLarge">' + options(uniq('l', function (m) { return !st.subject || m.s === st.subject; }), st.large, 'すべて') + '</select></label>' +
      '<label class="check"><input type="checkbox" id="fixOnly"' + (st.fix ? ' checked' : '') + '>要修正だけ</label>' +
      '<button class="btn primary" data-act="start" data-mode="subject">科目別で学習</button></div>' +
      '<div class="card"><h2>ID順</h2><label class="f">開始ID<input id="startId" type="number" inputmode="numeric" value="' + (st.startId || '') + '"></label>' +
      '<button class="btn" data-act="start" data-mode="id">この ID から学習</button></div>' +
      dashHtml();
  }

  /* ---------- 立ち上げてから解いた数（開くと 0、1 問ごとに +1、目標 10 問） ---------- */
  function saveLaunch() { try { sessionStorage.setItem(LAUNCH_KEY, JSON.stringify(launch)); } catch (e) {} }
  function launchHtml() {
    var n = launch.n, sets = Math.floor(n / LAUNCH_GOAL), done = sets > 0;
    var just = done && n % LAUNCH_GOAL === 0; // ちょうど 10・20…問のときは満タンで見せる
    var goalNow = just ? n : (sets + 1) * LAUNCH_GOAL, rest = goalNow - n; // 10 問を超えたら次は 20・30…
    var msg = done ? '🎯 目標達成' + (sets > 1 ? ' ×' + sets : '') + (just ? '' : '・次まで ' + rest + ' 問') : 'あと ' + rest + ' 問';
    return '<div class="launch' + (done ? ' done' : '') + '" id="launch"><div class="launchTop"><span>今回</span><b>' + n.toLocaleString() + '</b><span>/ ' + goalNow + ' 問</span>' +
      '<em>' + msg + '</em></div>' +
      '<div class="bar"><i style="width:' + (just ? 100 : (n - sets * LAUNCH_GOAL) / LAUNCH_GOAL * 100) + '%"></i></div></div>';
  }
  function paintLaunch() { var b = $('launch'); if (b) b.outerHTML = launchHtml(); }
  function leftApp() { if (!launch.away) { launch.away = Date.now(); saveLaunch(); } }
  function backToApp() {
    if (launch.away && Date.now() - launch.away >= LAUNCH_AWAY) launch.n = 0;
    launch.away = 0; saveLaunch(); paintLaunch();
  }
  function setupLaunch() {
    var x = null;
    try { x = JSON.parse(sessionStorage.getItem(LAUNCH_KEY) || 'null'); } catch (e) {}
    launch = { n: (x && x.n) || 0, away: (x && x.away) || 0 }; // 自動更新の読み直しでは数を消さない
    backToApp();
    document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'hidden') leftApp(); else backToApp(); });
    window.addEventListener('pagehide', leftApp);
    window.addEventListener('pageshow', function () { if (document.visibilityState === 'visible') backToApp(); });
  }

  /* ---------- 解いた数の記録（週は月曜はじまり） ---------- */
  function dayKey(ms) { var d = new Date(ms); return d.getFullYear() * 10000 + (d.getMonth() + 1) * 100 + d.getDate(); }
  function weekKeyOf(y, m, d) {
    var x = new Date(y, m - 1, d);
    x.setDate(x.getDate() - (x.getDay() + 6) % 7);
    return dayKey(x.getTime());
  }
  function statsOf(map) {
    var now = new Date(), today = dayKey(now.getTime());
    var thisWeek = weekKeyOf(now.getFullYear(), now.getMonth() + 1, now.getDate());
    var thisMonth = Math.floor(today / 100), weeks = {}, months = {}, bestDay = 0, total = 0;
    Object.keys(map).forEach(function (k) {
      var key = Number(k), n = map[k], y = Math.floor(key / 10000), m = Math.floor(key / 100) % 100, d = key % 100;
      if (n > bestDay) bestDay = n;
      total += n;
      var w = weekKeyOf(y, m, d), mo = Math.floor(key / 100);
      weeks[w] = (weeks[w] || 0) + n;
      months[mo] = (months[mo] || 0) + n;
    });
    var max = function (o) { return Object.keys(o).reduce(function (a, k) { return Math.max(a, o[k]); }, 0); };
    return { today: map[today] || 0, week: weeks[thisWeek] || 0, month: months[thisMonth] || 0, total: total,
      bestDay: bestDay, bestWeek: max(weeks), bestMonth: max(months) };
  }
  function scoreStats() {
    var s = statsOf(daily), total = 0;
    for (var i = 0; i < metas.length; i++) total += answered(metas[i]);
    s.total = total;
    return s;
  }
  function scoreHtml() {
    var s = scoreStats(), g = statsOf(goalDaily), cell = function (label, v, sub, gv) {
      return '<div><span>' + label + '</span><b>' + v.toLocaleString() + '</b><small>' + sub + '</small>' +
        '<small class="goal">🎯 ' + gv.toLocaleString() + '回</small></div>';
    };
    return cell('今日', s.today, '最高 ' + s.bestDay.toLocaleString(), g.today) + cell('今週', s.week, '最高 ' + s.bestWeek.toLocaleString(), g.week) +
      cell('今月', s.month, '最高 ' + s.bestMonth.toLocaleString(), g.month) + cell('累計', s.total, '全期間', g.total);
  }

  /* ---------- ホームのグラフ（解いた数・10問達成） ---------- */
  function dashRange() { try { return localStorage.getItem(DASH_KEY) || 'week'; } catch (e) { return 'week'; } }
  function keyDate(k) { return new Date(Math.floor(k / 10000), Math.floor(k / 100) % 100 - 1, k % 100); }
  function dashSeries(range, map) {
    var now = new Date(), WD = ['日', '月', '火', '水', '木', '金', '土'], out = [], i, x, k;
    var sumBy = function (f) { var o = {}; Object.keys(map).forEach(function (key) { var g = f(Number(key)); o[g] = (o[g] || 0) + map[key]; }); return o; };
    if (range === 'weeks') {
      var byW = sumBy(function (key) { return weekKeyOf(Math.floor(key / 10000), Math.floor(key / 100) % 100, key % 100); });
      var w0 = keyDate(weekKeyOf(now.getFullYear(), now.getMonth() + 1, now.getDate()));
      for (i = 11; i >= 0; i--) {
        x = new Date(w0); x.setDate(x.getDate() - i * 7); k = dayKey(x.getTime());
        out.push({ count: byW[k] || 0, cur: i === 0, lbl: (x.getMonth() + 1) + '/' + x.getDate(), sub: i === 0 ? '今週' : '', tip: (x.getMonth() + 1) + '/' + x.getDate() + ' からの週' });
      }
    } else if (range === 'months') {
      var byM = sumBy(function (key) { return Math.floor(key / 100); });
      for (i = 11; i >= 0; i--) {
        x = new Date(now.getFullYear(), now.getMonth() - i, 1); k = x.getFullYear() * 100 + x.getMonth() + 1;
        out.push({ count: byM[k] || 0, cur: i === 0, lbl: (x.getMonth() + 1) + '月', sub: (i === 11 || x.getMonth() === 0) ? String(x.getFullYear()) : '', tip: x.getFullYear() + '年' + (x.getMonth() + 1) + '月' });
      }
    } else {
      var days = range === 'month' ? 30 : 7, t = new Date(now.getFullYear(), now.getMonth(), now.getDate());
      for (i = days - 1; i >= 0; i--) {
        x = new Date(t); x.setDate(x.getDate() - i); k = dayKey(x.getTime());
        var show = days === 7 || i % 5 === 0;
        out.push({ count: map[k] || 0, cur: i === 0, lbl: show ? (days === 7 ? (x.getMonth() + 1) + '/' + x.getDate() : String(x.getDate())) : '',
          sub: days === 7 ? '(' + WD[x.getDay()] + ')' : '', tip: (x.getMonth() + 1) + '/' + x.getDate() + '(' + WD[x.getDay()] + ')' });
      }
    }
    return out;
  }
  function barsSvg(data, color, unit, H, W) {
    var n = data.length, max = Math.max.apply(null, [1].concat(data.map(function (d) { return d.count; })));
    var padL = 4, padR = 4, padTop = 18, padBottom = 26, plotW = W - padL - padR, plotH = H - padTop - padBottom;
    var gap = n <= 12 ? 8 : 3, barW = Math.max(2, (plotW - gap * (n - 1)) / n), maxShown = false;
    var s = '<line x1="' + padL + '" x2="' + (W - padR) + '" y1="' + (padTop + plotH + 0.5) + '" y2="' + (padTop + plotH + 0.5) + '" stroke="var(--line)"></line>';
    data.forEach(function (d, i) {
      var x = padL + i * (barW + gap), cx = (x + barW / 2).toFixed(1);
      var h = d.count ? Math.max(3, d.count / max * plotH) : 0, y = padTop + plotH - h;
      s += '<g><title>' + d.tip + '：' + d.count.toLocaleString() + unit + '</title>' +
        '<rect x="' + x.toFixed(1) + '" y="' + padTop + '" width="' + barW.toFixed(1) + '" height="' + plotH + '" fill="transparent"></rect>';
      if (h) s += '<rect x="' + x.toFixed(1) + '" y="' + y.toFixed(1) + '" width="' + barW.toFixed(1) + '" height="' + h.toFixed(1) + '" rx="3" fill="' + color + '" opacity="' + (d.cur ? 1 : 0.6) + '"></rect>';
      var top = d.count === max && !maxShown; // 一番高い棒は 1 本だけ数字を出す
      if (top) maxShown = true;
      if (d.count && (n <= 12 || top || d.cur)) s += '<text x="' + cx + '" y="' + (y - 4).toFixed(1) + '" text-anchor="middle" font-size="11" fill="var(--muted)">' + d.count + '</text>';
      s += '</g>';
      if (d.lbl) s += '<text x="' + cx + '" y="' + (H - 13) + '" text-anchor="middle" font-size="11" fill="' + (d.cur ? 'var(--text)' : 'var(--muted)') + '">' + d.lbl + '</text>';
      if (d.sub) s += '<text x="' + cx + '" y="' + (H - 1) + '" text-anchor="middle" font-size="10" fill="var(--muted)">' + d.sub + '</text>';
    });
    return '<svg viewBox="0 0 ' + W + ' ' + H + '" style="width:100%;height:' + H + 'px;display:block">' + s + '</svg>';
  }
  function dashHtml() {
    var range = dashRange();
    if (['week', 'month', 'weeks', 'months'].indexOf(range) < 0) range = 'week';
    var W = Math.max(280, Math.round((main.clientWidth || 360) - 24 - 30)); // 画面の幅で描く（文字が小さくならない）
    var unitName = { week: '日', month: '日', weeks: '週', months: '月' }[range];
    var label = { week: '直近7日間', month: '直近30日間', weeks: '直近12週', months: '直近12か月' }[range];
    var data = dashSeries(range, daily), gdata = dashSeries(range, goalDaily);
    var total = data.reduce(function (a, d) { return a + d.count; }, 0), gtotal = gdata.reduce(function (a, d) { return a + d.count; }, 0);
    var btn = function (r, t) { return '<button data-act="dash" data-r="' + r + '" class="' + (r === range ? 'on' : '') + '">' + t + '</button>'; };
    return '<div class="card" id="dash"><h2>学習の記録</h2>' +
      '<div class="score dashTiles">' + scoreHtml() + '</div>' +
      '<div class="seg">' + btn('week', '7日') + btn('month', '30日') + btn('weeks', '週ごと') + btn('months', '月ごと') + '</div>' +
      '<div class="dashH">解いた問題数（' + unitName + 'ごと）</div>' + barsSvg(data, 'var(--accent)', '問', 170, W) +
      '<div class="dashH">🎯 10問達成の回数（' + unitName + 'ごと）</div>' + barsSvg(gdata, 'var(--warn)', '回', 120, W) +
      '<p class="muted" style="margin:6px 0 0">' + label + '：解いた ' + total.toLocaleString() + '問（平均 ' + (total / data.length).toFixed(1) + '問/' + unitName + '）・10問達成 ' + gtotal + '回</p></div>';
  }
  function paintDash() { var b = $('dash'); if (b) b.outerHTML = dashHtml(); }
  async function refreshDaily() {
    var j = await api({ action: 'daily' }), merged = j.daily || {};
    var ops, seq;
    do { // ○×の処理と重なると 1 問分ずれるので、終わるのを待って読む
      while (grading) await new Promise(function (r) { setTimeout(r, 20); });
      seq = gradeSeq;
      ops = await req('ops', 'readonly', function (s) { return s.getAll(); });
    } while (grading || seq !== gradeSeq);
    var goals = j.goals ? Object.assign({}, j.goals) : null; // 古いサーバーは返さないので、そのときは手元の数のまま
    ops.forEach(function (o) { // まだ送っていない回答も足す
      if (o.type === 'goal' && goals) { var g = dayKey(o.data.at); goals[g] = (goals[g] || 0) + 1; return; }
      if (o.type !== 'grade') return;
      var k = dayKey(o.data.at || o.data.last);
      merged[k] = (merged[k] || 0) + 1;
    });
    daily = merged; needDaily = false;
    await kvSet('daily', daily);
    if (goals) { goalDaily = goals; await kvSet('goalDaily', goalDaily); }
    var box = $('score'); if (box) box.innerHTML = scoreHtml();
    paintDash();
  }

  /* ---------- いま出ている問題の記録（正答率・最終回答日・次回実施日） ---------- */
  function ymd(ms) { var d = new Date(ms); return d.getFullYear() + '/' + (d.getMonth() + 1) + '/' + d.getDate(); }
  function hm(ms) { var d = new Date(ms); return d.getHours() + ':' + ('0' + d.getMinutes()).slice(-2); }
  function dayDiff(ms) { var d = new Date(ms); d.setHours(0, 0, 0, 0); return Math.round((d.getTime() - startOfToday()) / 86400000); }
  function qInfoHtml(m) {
    var n = answered(m), cell = function (label, v, sub) { return '<div><span>' + label + '</span><b>' + v + '</b><small>' + sub + '</small></div>'; };
    var last = ['―', 'まだ'], next = ['―', '未定'], d;
    if (n && m.last != null && m.last >= REAL_FROM) { // 未学習の問題に入っている仮の日付は出さない
      d = dayDiff(m.last);
      last = [ymd(m.last), d >= 0 ? '今日 ' + hm(m.last) : d === -1 ? '昨日' : -d + '日前'];
    }
    if (n && m.next != null) {
      d = dayDiff(m.next); // × のあとは 30 分後なので、今日のうちなら時刻も出す
      next = [ymd(m.next), d === 0 ? '今日' + (hm(m.next) === '0:00' ? '' : ' ' + hm(m.next)) : d > 0 ? (d === 1 ? '明日' : 'あと' + d + '日') : -d + '日すぎ'];
    }
    var cat = [m.s, m.l, m.m, m.n].filter(Boolean).map(esc).join(' › ');
    return '<div class="score qStat">' +
      cell('正答率', n ? Math.round(rate(m) * 100) + '%' : '―', n ? '○' + (m.c || 0) + ' ×' + (m.w || 0) : '未学習') +
      cell('最終回答日', last[0], last[1]) + cell('次回実施日', next[0], next[1]) + '</div>' +
      '<div class="qMeta">ID ' + m.id + ' ・ レベル ' + (m.lv || 0) + '<br>' + cat + '</div>';
  }

  async function showQuestion(id) {
    var m = byId.get(id); if (!m) return;
    var t = await getText(id) || { q: '', a: '' };
    S.curId = id; S.revealed = false;
    if (S.view !== 'study') { S.view = 'study'; $('title').textContent = TITLES.study; $('backBtn').hidden = false; $('tabs').hidden = true; }
    main.innerHTML = '<div class="study">' + launchHtml() + '<div class="score" id="score">' + scoreHtml() + '</div>' +
      '<div id="qInfo">' + qInfoHtml(m) + '</div>' + '<div id="tLinks">' + textLinksHtml(id) + '</div>' +
      '<div class="tools"><button data-act="prev"' + (S.trail.length ? '' : ' disabled') + '>前へ</button><button data-act="skip">スキップ</button>' +
      '<button data-act="flag" data-f="walk" class="' + (m.walk ? 'on' : '') + '">ウォーク</button><button data-act="flag" data-f="fix" class="' + (m.fix ? 'on' : '') + '">要修正</button><button data-act="edit">修正</button></div>' +
      '<div class="card"><div class="qText">' + esc(t.q) + '</div>' +
      '<div class="aBox" id="aBox" hidden><h3>答え</h3><div class="aText">' + esc(t.a) + '</div></div></div>' +
      '<div class="actions" id="actions"><button class="btn primary" data-act="reveal">答えを見る</button></div></div>';
    main.scrollTop = 0;
    saveResume();
    tellParent({ type: 'q', id: id });
  }
  /* テキストのページ（PC のテキスト画面でつないだもの） */
  function indexTextLinks() {
    textById = new Map();
    (textLinks.links || []).forEach(function (l) {
      var a = textById.get(l[0]); if (!a) textById.set(l[0], a = []);
      a.push(l);
    });
  }
  function textLinksHtml(id) {
    var a = textById.get(id); if (!a || !a.length) return '';
    return '<div class="tLinks">' + a.map(function (l) {
      var name = (textLinks.books[l[1]] || '').replace(/^\d+_/, '');
      return '<a href="text.html#b=' + encodeURIComponent(l[1]) + '&f=' + encodeURIComponent(l[2]) + '" target="_blank" rel="noopener">📖 ' + esc(name) + ' ' + esc(l[3] || '') + '</a>';
    }).join('') + '</div>';
  }
  // PC のテキスト画面から：つないだ・外した（同期を待たずに 📖 を出し直す）
  window.addEventListener('message', function (e) {
    var d = e.data;
    if (e.origin !== location.origin || !d || !d.sms) return;
    if (d.type === 'link' && d.l) {
      var key = d.l.slice(0, 3).join('|');
      textLinks.links = (textLinks.links || []).filter(function (l) { return l.slice(0, 3).join('|') !== key; });
      if (d.op === 'add') textLinks.links.push(d.l);
      if (d.name) textLinks.books[d.l[1]] = d.name;
      kvSet('textLinks', textLinks); indexTextLinks();
      var box = $('tLinks'); if (box && S.view === 'study' && S.curId != null) box.innerHTML = textLinksHtml(S.curId);
    } else if (d.type === 'hello' && S.view === 'study') tellParent({ type: 'q', id: S.curId });
  });
  async function refreshTextLinks() {
    var j = await api({ action: 'textLinks' });
    textLinks = { at: Date.now(), links: j.links || [], books: j.books || {} };
    await kvSet('textLinks', textLinks); indexTextLinks();
    var box = $('tLinks'); if (box && S.view === 'study' && S.curId != null) box.innerHTML = textLinksHtml(S.curId);
  }
  function reveal() {
    S.revealed = true; $('aBox').hidden = false;
    $('actions').innerHTML = '<div class="grade"><button class="ng" data-act="grade" data-ok="0">× 即復習</button><button class="ok" data-act="grade" data-ok="1">○ 覚えた</button></div>';
  }
  function saveResume() { try { sessionStorage.setItem(RESUME_KEY, JSON.stringify({ mode: S.mode, id: S.curId })); } catch (e) {} }

  function filteredList() {
    var f = S.list, n = /^\d+$/.test(f.q.trim()) ? Number(f.q.trim()) : null;
    return metas.filter(function (m) {
      if (f.s && m.s !== f.s) return false;
      if (f.l && m.l !== f.l) return false;
      if (f.flag === 'walk' && !m.walk) return false;
      if (f.flag === 'fix' && !m.fix) return false;
      if (n != null && m.id !== n) return false;
      return true;
    }).map(function (m) { return m.id; });
  }
  async function searchText(ids, word) {
    var want = new Set(ids), out = [], w = word.toLowerCase();
    await new Promise(function (ok, ng) {
      var r = db.transaction('text').objectStore('text').openCursor();
      r.onsuccess = function () {
        var c = r.result; if (!c) return ok();
        var v = c.value;
        if (want.has(v.id) && ((v.q || '').toLowerCase().indexOf(w) >= 0 || (v.a || '').toLowerCase().indexOf(w) >= 0)) out.push(v.id);
        c.continue();
      };
      r.onerror = function () { ng(r.error); };
    });
    return out;
  }
  function renderList() {
    var f = S.list;
    main.innerHTML = '<div class="card">' +
      '<label class="f">言葉または ID で探す<input id="lq" type="search" enterkeyhint="search" value="' + esc(f.q) + '"></label>' +
      '<div class="row"><label class="f">科目<select id="ls">' + options(uniq('s'), f.s, 'すべて') + '</select></label>' +
      '<label class="f">大分類<select id="ll">' + options(uniq('l', function (m) { return !f.s || m.s === f.s; }), f.l, 'すべて') + '</select></label></div>' +
      '<label class="f">印<select id="lflag"><option value="">すべて</option><option value="walk"' + (f.flag === 'walk' ? ' selected' : '') + '>ウォーク問</option><option value="fix"' + (f.flag === 'fix' ? ' selected' : '') + '>要修正</option></select></label>' +
      '<button class="btn primary" data-act="search">探す</button></div><div id="listOut"></div>';
    runList();
  }
  async function runList() {
    var f = S.list, out = $('listOut'); if (!out) return;
    var ids = filteredList(), word = f.q.trim();
    if (word && !/^\d+$/.test(word)) { out.innerHTML = '<p class="muted">探しています…</p>'; ids = await searchText(ids, word); }
    f.ids = ids; f.shown = LIST_STEP;
    await paintList();
  }
  async function paintList() {
    var f = S.list, out = $('listOut'); if (!out) return;
    var part = f.ids.slice(0, f.shown);
    var texts = await Promise.all(part.map(getText));
    out.innerHTML = '<p class="muted">' + f.ids.length.toLocaleString() + ' 件</p>' + (part.length ? '<div class="card listBox">' + part.map(function (id, i) {
      var m = byId.get(id), t = texts[i] || {};
      return '<button class="item" data-act="openItem" data-id="' + id + '"><div class="meta">ID ' + id + ' ・ ' + esc(m.s) + ' ・ Lv' + (m.lv || 0) + (m.walk ? ' ・ ウォーク' : '') + (m.fix ? ' ・ 要修正' : '') + '</div><div class="txt">' + esc(t.q) + '</div></button>';
    }).join('') + '</div>' : '') + (f.ids.length > f.shown ? '<button class="btn" data-act="more">続きを表示</button>' : '');
  }

  async function renderEdit(id) {
    S.editId = id;
    var m = id != null ? byId.get(id) : null, t = id != null ? await getText(id) : null;
    var base = m || metas[metas.length - 1] || {};
    main.innerHTML = '<div class="card">' +
      '<label class="f">問題<textarea id="eq">' + esc(t ? t.q : '') + '</textarea></label>' +
      '<label class="f">答え<textarea id="ea">' + esc(t ? t.a : '') + '</textarea></label>' +
      field('es', '科目', base.s, uniq('s')) + field('el', '大分類', base.l, uniq('l')) +
      field('em', '中分類', base.m, uniq('m')) + field('en', '小分類', m ? m.n : '', uniq('n')) +
      '<label class="check"><input type="checkbox" id="ewalk"' + (m && m.walk ? ' checked' : '') + '>ウォーク問</label>' +
      '<label class="check"><input type="checkbox" id="efix"' + (m && m.fix ? ' checked' : '') + '>要修正</label>' +
      '<div class="stack"><button class="btn primary" data-act="saveEdit">保存</button>' +
      (m ? '<button class="btn danger" data-act="delete">この問題を消す</button>' : '') + '</div></div>';
  }
  function field(id, label, val, list) {
    return '<label class="f">' + label + '<input id="' + id + '" list="' + id + 'L" value="' + esc(val || '') + '"><datalist id="' + id + 'L">' +
      list.slice(0, 200).map(function (v) { return '<option value="' + esc(v) + '">'; }).join('') + '</datalist></label>';
  }
  async function saveEdit() {
    var d = { q: $('eq').value, a: $('ea').value, s: $('es').value.trim(), l: $('el').value.trim(), m: $('em').value.trim(), n: $('en').value.trim(), walk: $('ewalk').checked ? 1 : 0, fix: $('efix').checked ? 1 : 0 };
    if (!d.q.trim()) { toast('問題を入れてください'); return; }
    var id = S.editId, m;
    if (id == null) {
      var low = await kvGet('tempId') || 0; id = low - 1; await kvSet('tempId', id);
      m = { id: id, c: 0, w: 0, lv: 0, next: Date.now(), last: null, debt: 0 };
      metas.push(m); byId.set(id, m);
    } else {
      m = byId.get(id);
      if (!m) { // 直している間に別の端末で消された。入力は捨てず、サーバーの確認に回す
        m = { id: id, c: 0, w: 0, lv: 0, next: Date.now(), last: null, debt: 0, tt: 0 };
        metas.push(m); byId.set(id, m); metas.sort(function (a, b) { return a.id - b.id; });
      }
    }
    Object.assign(m, { s: d.s, l: d.l, m: d.m, n: d.n, walk: d.walk, fix: d.fix });
    await saveMeta(m);
    await req('text', 'readwrite', function (s) { return s.put({ id: id, q: d.q, a: d.a }); });
    d.baseTs = m.tt || 0; // どの版をもとに直したか
    await addOp('save', id, d);
    toast('保存しました');
    if (S.editFrom === 'study') { S.view = 'study'; $('title').textContent = TITLES.study; showQuestion(id); }
    else if (S.editFrom === 'list') go('list');
    else renderEdit(null);
    S.editFrom = S.editFrom === 'study' || S.editFrom === 'list' ? null : S.editFrom;
  }
  async function deleteCurrent() {
    var id = S.editId; if (id == null || !confirm('ID ' + id + ' を消しますか？')) return;
    var m = byId.get(id);
    if (m) { metas.splice(metas.indexOf(m), 1); byId.delete(id); }
    await req('meta', 'readwrite', function (s) { return s.delete(id); });
    await req('text', 'readwrite', function (s) { return s.delete(id); });
    await addOp('delete', id, {});
    toast('消しました');
    if (S.editFrom === 'study') { S.view = 'study'; S.curId = id; nextQuestion(); } else go('list');
  }

  /* ---------- 修正がぶつかったとき ---------- */
  function diffBlock(title, d) {
    var cat = [d.s, d.l, d.m, d.n].filter(Boolean).map(esc).join(' › ');
    return '<div class="card"><h2>' + title + '</h2><div class="qMeta">' + cat + '</div><div class="qText">' + esc(d.q) + '</div>' +
      '<div class="aBox"><h3>答え</h3><div class="aText">' + esc(d.a) + '</div></div></div>';
  }
  function renderConflict() {
    var c = conflicts[0];
    if (!c) { go('home'); return; }
    main.innerHTML = '<p class="muted">ID ' + c.id + ' ・ 残り ' + conflicts.length + ' 件</p>' +
      diffBlock('この端末の修正', c.mine) +
      (c.theirs ? diffBlock('別の端末の内容（今のデータ）', c.theirs) : '<div class="card"><h2>別の端末で消されています</h2></div>') +
      '<div class="card stack"><button class="btn primary" data-act="keepMine">' + (c.theirs ? 'この端末の修正を残す' : 'この修正で問題を戻す') + '</button>' +
      '<button class="btn" data-act="keepTheirs">' + (c.theirs ? '別の端末の内容を残す' : '消したままにする') + '</button></div>';
    main.scrollTop = 0;
  }
  async function handleConflict(op, res) {
    conflicts = conflicts.filter(function (x) { return x.id !== res.id; });
    conflicts.push({ id: res.id, mine: op.data, theirs: res.theirs, ts: res.ts });
    await kvSet('conflicts', conflicts);
    if (res.row) { await putRows([res.row]); applyRowsToMemory([res.row]); }
    toast('修正がぶつかった問題があります。ホームで選べます', 3500);
  }
  async function resolveConflict(keepMine) {
    var c = conflicts.shift(); if (!c) return;
    await kvSet('conflicts', conflicts);
    if (keepMine) await addOp('save', c.id, Object.assign({}, c.mine, { baseTs: c.ts, restore: c.theirs ? 0 : 1 }));
    if (conflicts.length) renderConflict(); else go('home');
  }

  function renderSettings() {
    var fs = 17; try { fs = Number(localStorage.getItem(FS_KEY)) || 17; } catch (e) {}
    main.innerHTML = '<div class="card"><h2>データの接続先</h2><label class="f">ウェブアプリの URL<input id="url" type="url" autocomplete="off" value="' + esc(gasUrl()) + '"></label>' +
      '<div class="stack"><button class="btn primary" data-act="saveUrl">保存して読み込む</button><button class="btn" data-act="copyUrl">URL をコピー</button></div>' +
      '<p class="muted">ホーム画面に追加したあとは、ここへ貼り付けてください。</p><div id="dlBox"></div></div>' +
      '<div class="card"><h2>文字の大きさ</h2><label class="f">問題と答え（' + fs + 'px）<input id="fs" type="range" min="14" max="26" value="' + fs + '"></label></div>' +
      '<div class="card"><h2>データ</h2><p class="muted">端末の問題 ' + metas.length.toLocaleString() + ' 件 ／ 未送信 ' + S.pending + ' 件</p>' +
      '<button class="btn" data-act="redownload">全部読み直す</button></div>' +
      '<p class="muted">版 ' + APP_VERSION + '</p>';
  }

  /* ---------- 同期 ---------- */
  function paintSync() { var b = $('syncBtn'); b.textContent = S.syncing ? '同期中' : S.pending ? '未送信 ' + S.pending : '同期'; }
  function scheduleSync() { clearTimeout(scheduleSync.t); scheduleSync.t = setTimeout(function () { sync(false); }, 2500); }
  async function api(params) {
    var r = await fetch(gasUrl() + '?' + new URLSearchParams(params).toString(), { redirect: 'follow' });
    var j = await r.json(); if (!j.ok) throw new Error(j.error || '読み込めません'); return j;
  }
  async function apiPost(body) {
    body.device = deviceId;
    var r = await fetch(gasUrl(), { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(body), redirect: 'follow' });
    var j = await r.json();
    if (!j.ok) { var err = new Error(j.error || '送れません'); err.busy = !!j.busy; throw err; }
    return j;
  }
  async function download(force) {
    var st = (!force && await kvGet('dl')) || { next: 0, rev: null }, dv = null;
    if (force) {
      await req('meta', 'readwrite', function (s) { return s.clear(); });
      await req('text', 'readwrite', function (s) { return s.clear(); });
      metas = []; byId = new Map();
    }
    for (;;) {
      var j = await api({ action: 'rows', offset: st.next, limit: PAGE });
      if (st.rev == null) st.rev = j.rev;
      dv = j.dv || dv;
      if (j.next == null) break;
      await putRows(j.rows); applyRowsToMemory(j.rows);
      st.next = j.next; await kvSet('dl', st);
      var pct = Math.min(100, Math.round(st.next / j.total * 100));
      var box = $('dlBox'); if (box) box.innerHTML = '<div class="bar"><i style="width:' + pct + '%"></i></div><p class="muted">' + st.next.toLocaleString() + ' / ' + j.total.toLocaleString() + ' 件</p>';
      else $('syncBtn').textContent = pct + '%';
      if (st.next >= j.total) break;
    }
    await kvSet('rev', st.rev); await kvSet('loaded', true);
    if (dv) await kvSet('dv', dv);
    await req('kv', 'readwrite', function (s) { return s.delete('dl'); });
    var server = await api({ action: 'settings', device: deviceId });
    study.rest = server.settings.rest || 0; await kvSet('study', study);
    if (!(await kvGet('settings'))) { // 絞り込みは、この端末で初めてのときだけ元の設定を使う
      var ss = server.settings;
      settings = { subject: ss.subject, large: ss.large, startId: ss.startId, walk: ss.walk, fix: ss.fix };
      await kvSet('settings', settings);
    }
  }
  async function pushOps() {
    if (await kvGet('countDirty')) {
      await req('ops', 'readwrite', function (s) { return s.add({ opId: uid(), type: 'count', id: 0, data: { own: study.own } }); });
      await kvSet('countDirty', false);
    }
    for (;;) {
      var ops = await req('ops', 'readonly', function (s) { return s.getAll(null, 20); });
      S.pending = await req('ops', 'readonly', function (s) { return s.count(); }); paintSync();
      if (!ops.length) return;
      var j = await apiPost({ action: 'push', ops: ops.map(function (o) { return { opId: o.opId, type: o.type, id: o.id, data: o.data }; }) });
      var failed = null, advanced = 0;
      for (var i = 0; i < j.results.length; i++) {
        var res = j.results[i], op = ops[i];
        if (!res.ok) { failed = res.error; break; }
        if (op.id < 0 && res.id > 0) await remap(op.id, res.id);
        if (res.conflict) await handleConflict(op, res);
        else if (op.type === 'save') {
          var sm = byId.get(res.id);
          if (sm) { sm.tt = res.ts; await saveMeta(sm); }
        }
        await req('ops', 'readwrite', function (s) { return s.delete(op.seq); });
        advanced++;
      }
      if (failed) throw new Error(failed);
      if (!advanced) throw new Error('送信が進みません');
    }
  }
  async function remap(oldId, newId) {
    var m = byId.get(oldId);
    if (m) {
      var t = await getText(oldId);
      byId.delete(oldId); m.id = newId; byId.set(newId, m);
      await req('meta', 'readwrite', function (s) { s.delete(oldId); return s.put(m); });
      await req('text', 'readwrite', function (s) { s.delete(oldId); return s.put({ id: newId, q: t ? t.q : '', a: t ? t.a : '' }); });
      metas.sort(function (a, b) { return a.id - b.id; });
    }
    if (S.curId === oldId) S.curId = newId;
    if (S.editId === oldId) S.editId = newId;
    S.trail = S.trail.map(function (x) { return x === oldId ? newId : x; });
    var all = await req('ops', 'readonly', function (s) { return s.getAll(); });
    var hit = all.filter(function (o) { return o.id === oldId; });
    if (hit.length) await req('ops', 'readwrite', function (s) { hit.forEach(function (o) { o.id = newId; s.put(o); }); });
  }
  async function pullChanges() {
    var rev = await kvGet('rev') || 0;
    for (;;) {
      var j = await api({ action: 'changes', since: rev, device: deviceId });
      if (j.rest != null && j.rest !== study.rest) { study.rest = j.rest; await kvSet('study', study); }
      if (j.dv && j.dv !== await kvGet('dv')) return true; // データの読み方が変わったので全件を読み直す
      var waiting = new Set((await req('ops', 'readonly', function (s) { return s.getAll(); })).map(function (o) { return o.id; }));
      var rows = j.rows.filter(function (r) { return !waiting.has(r[0]); });
      if (rows.length) { await putRows(rows); applyRowsToMemory(rows); }
      rev = j.rev; await kvSet('rev', rev);
      if (!j.more) break;
    }
  }
  async function sync(manual, force) {
    if (S.syncing) return;
    if (!gasUrl()) { if (manual) toast('設定で接続先を入れてください'); return; }
    if (!navigator.onLine) { if (manual) toast('オフラインです。あとで送ります'); return; }
    S.syncing = true; paintSync();
    try {
      await pushOps();
      if (force || !(await kvGet('loaded'))) await download(force);
      else if (await pullChanges()) await download(false); // 学習を止めないよう、消さずに上から読み直す
      if (manual) needDaily = true;
      if (needDaily) { try { await refreshDaily(); } catch (e) { /* 記録の表示だけなので同期は止めない */ } }
      if (manual || Date.now() - (textLinks.at || 0) > 10 * 60000) { try { await refreshTextLinks(); } catch (e) { /* リンクの表示だけ */ } }
      S.pending = await req('ops', 'readonly', function (s) { return s.count(); });
      if (manual) toast('同期しました');
      if (S.view === 'study' && S.curId != null && !byId.has(S.curId)) {
        toast('この問題は別の端末で消されました'); nextQuestion();
      }
      var qi = $('qInfo'), qm = byId.get(S.curId); // 別の端末の○×が届いたら、出ている問題の記録も直す
      if (S.view === 'study' && qi && qm) qi.innerHTML = qInfoHtml(qm);
      if (S.view === 'home') renderHome();
      if (S.view === 'settings' && force) renderSettings();
    } catch (e) {
      if (e.busy) { // 別の端末が送信中。少し待って自動で送り直す
        if (manual) toast('混み合っています。少しあとで送ります');
        setTimeout(function () { sync(false); }, 4000 + Math.random() * 6000);
      } else toast('同期できません：' + (e.message || e), 4000);
    } finally {
      S.syncing = false; paintSync();
    }
  }

  /* ---------- 操作 ---------- */
  function readHomeFilters() {
    var g = function (id) { return $(id); };
    if (g('walkOnly')) settings.walk = g('walkOnly').checked ? 1 : 0;
    if (g('fSubject')) settings.subject = g('fSubject').value;
    if (g('fLarge')) settings.large = g('fLarge').value;
    if (g('fixOnly')) settings.fix = g('fixOnly').checked ? 1 : 0;
    if (g('startId')) settings.startId = Number(g('startId').value) || 0;
    kvSet('settings', settings);
  }
  /* 古い iPhone でも動くコピー（押した瞬間に同期で行う） */
  function copyText(text) {
    var t = document.createElement('textarea'), ok = false, sel = window.getSelection();
    t.value = text;
    t.style.cssText = 'position:fixed;top:0;left:0;width:1px;height:1px;opacity:0;font-size:16px;';
    t.contentEditable = 'true';
    document.body.appendChild(t);
    try {
      var r = document.createRange();
      r.selectNodeContents(t);
      sel.removeAllRanges(); sel.addRange(r);
      t.focus();
      t.setSelectionRange(0, text.length);
      ok = document.execCommand('copy');
    } catch (e) { ok = false; }
    sel.removeAllRanges();
    t.blur();
    document.body.removeChild(t);
    return ok;
  }
  var actions = {
    goSettings: function () { go('settings'); },
    dash: function (el) { try { localStorage.setItem(DASH_KEY, el.dataset.r); } catch (e) {} paintDash(); },
    start: function (el) {
      readHomeFilters(); S.mode = el.dataset.mode; S.curId = null; S.trail = [];
      var id = S.mode === 'id' ? (poolFor('id')[0] || {}).id : pickNext(S.mode, null);
      if (id == null) { toast('条件に合う問題がありません'); return; }
      showQuestion(id);
    },
    reveal: reveal,
    grade: function (el) { grade(el.dataset.ok === '1'); },
    skip: nextQuestion,
    prev: function () {
      var id;
      while ((id = S.trail.pop()) != null) if (byId.has(id)) { showQuestion(id); return; }
      toast('前の問題はありません');
    },
    flag: async function (el) {
      var m = byId.get(S.curId), f = el.dataset.f;
      if (!m) { toast('この問題は別の端末で消されました'); nextQuestion(); return; }
      m[f] = m[f] ? 0 : 1; el.classList.toggle('on', !!m[f]);
      var one = {}; one[f] = m[f]; // 押した印だけ送る
      await saveMeta(m); await addOp('flag', m.id, one);
    },
    openConflict: function () { go('conflict'); },
    keepMine: function () { resolveConflict(true); },
    keepTheirs: function () { resolveConflict(false); },
    edit: function () { S.editFrom = 'study'; S.view = 'edit'; $('title').textContent = TITLES.edit; renderEdit(S.curId); main.scrollTop = 0; },
    search: function () { var f = S.list; f.q = $('lq').value; f.s = $('ls').value; f.l = $('ll').value; f.flag = $('lflag').value; runList(); },
    more: function () { S.list.shown += LIST_STEP; paintList(); },
    openItem: function (el) { S.editFrom = 'list'; go('edit'); renderEdit(Number(el.dataset.id)); },
    saveEdit: saveEdit,
    delete: deleteCurrent,
    saveUrl: function () {
      var u = $('url').value.trim();
      if (!GAS_PAT.test(u)) { toast('URL の形が違います'); return; }
      try { localStorage.setItem(URL_KEY, u); } catch (e) {}
      sync(true);
    },
    copyUrl: function () {
      var box = $('url'), u = ((box && box.value) || gasUrl()).trim();
      if (!GAS_PAT.test(u)) { toast('接続先が入っていません。最初の設定用 QR から開いてください', 4500); return; }
      if (copyText(u)) { toast('コピーしました'); return; }
      var manual = function () {
        if (box) { box.value = u; box.focus(); box.setSelectionRange(0, u.length); }
        toast('自動でコピーできません。選ばれた文字を［コピー］してください', 5000);
      };
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(u).then(function () { toast('コピーしました'); }, manual);
      } else manual();
    },
    redownload: function () {
      if (S.pending) { toast('未送信を送ってからにしてください'); return; }
      if (confirm('端末の問題を入れ直しますか？')) sync(true, true);
    }
  };
  document.addEventListener('click', function (e) { // テキスト画面の中では 📖 を右のテキストで開く
    var a = EMBED && e.target.closest('.tLinks a'); if (!a) return;
    e.preventDefault();
    var h = new URLSearchParams(a.getAttribute('href').split('#')[1] || '');
    tellParent({ type: 'open', b: h.get('b'), f: h.get('f') });
  }, true);
  document.addEventListener('click', function (e) {
    var el = e.target.closest('[data-act]');
    if (el && !el.disabled && actions[el.dataset.act]) actions[el.dataset.act](el);
  });
  document.addEventListener('change', function (e) {
    if (e.target.id === 'fSubject') { settings.subject = e.target.value; settings.large = ''; readHomeLarge(); }
    if (e.target.id === 'ls') { S.list.s = e.target.value; S.list.l = ''; $('ll').innerHTML = options(uniq('l', function (m) { return !S.list.s || m.s === S.list.s; }), '', 'すべて'); }
    if (e.target.id === 'fs') { try { localStorage.setItem(FS_KEY, e.target.value); } catch (x) {} applyFs(); renderSettings(); }
  });
  document.addEventListener('keydown', function (e) { if (e.key === 'Enter' && e.target.id === 'lq') { e.preventDefault(); actions.search(); e.target.blur(); } });
  function readHomeLarge() { $('fLarge').innerHTML = options(uniq('l', function (m) { return !settings.subject || m.s === settings.subject; }), '', 'すべて'); }
  function applyFs() { try { var v = localStorage.getItem(FS_KEY); if (v) document.documentElement.style.setProperty('--fs', v + 'px'); } catch (e) {} }

  $('tabs').addEventListener('click', function (e) {
    var b = e.target.closest('button'); if (!b) return;
    S.editFrom = null; go(b.dataset.tab);
  });
  $('backBtn').addEventListener('click', function () {
    if (S.view === 'edit' && S.editFrom === 'study') { S.editFrom = null; S.view = 'study'; showQuestion(S.curId); return; }
    if (S.view === 'edit' && S.editFrom === 'list') { S.editFrom = null; go('list'); return; }
    S.mode = null; S.curId = null; try { sessionStorage.removeItem(RESUME_KEY); } catch (e) {} go('home');
  });
  $('syncBtn').addEventListener('click', function () { sync(true); });
  window.addEventListener('online', function () { sync(false); });

  /* ---------- 自動更新 ---------- */
  var swReg = null, lastCheck = 0;
  function checkUpdate() {
    var now = Date.now();
    if (swReg && now - lastCheck > 30000) { lastCheck = now; swReg.update().catch(function () {}); }
  }
  function doReload() { saveResume(); location.reload(); }
  function setupUpdate() {
    if (!('serviceWorker' in navigator)) return;
    var had = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.addEventListener('controllerchange', function () {
      if (!had) { had = true; return; }
      if (S.view === 'edit' || S.view === 'add') S.wantReload = true; else doReload();
    });
    navigator.serviceWorker.register('sw.js').then(function (r) { swReg = r; checkUpdate(); }).catch(function () {});
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'visible') { needDaily = true; checkUpdate(); sync(false); }
    });
  }

  /* 設定用 QR の接続先を受け取り、アドレス欄からはすぐ消す */
  function importFromQr() {
    var m = /^#gas=(.+)$/.exec(location.hash);
    if (!m) return false;
    history.replaceState(null, '', location.pathname);
    var u = '';
    try { u = decodeURIComponent(m[1]); } catch (e) { return false; }
    if (!GAS_PAT.test(u)) return false;
    try { localStorage.setItem(URL_KEY, u); } catch (e) { return false; }
    return true;
  }

  /* ---------- 起動 ---------- */
  async function boot() {
    applyFs();
    setupLaunch();
    db = await openDb();
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist();
    metas = await req('meta', 'readonly', function (s) { return s.getAll(); }) || [];
    metas.sort(function (a, b) { return a.id - b.id; });
    metas.forEach(function (m) { if ((m.lv || 0) > (m.c || 0)) m.lv = m.c || 0; });
    byId = new Map(metas.map(function (m) { return [m.id, m]; }));
    var savedSettings = await kvGet('settings') || {};
    settings = Object.assign(settings, savedSettings);
    study = await kvGet('study') || { own: 0, rest: Number(savedSettings.study) || 0 }; // 1.0 の回数はほかの合計へ
    conflicts = await kvGet('conflicts') || [];
    daily = await kvGet('daily') || {};
    goalDaily = await kvGet('goalDaily') || {};
    textLinks = await kvGet('textLinks') || textLinks; indexTextLinks();
    deviceId = await kvGet('device');
    if (!deviceId) { deviceId = 'd' + uid(); await kvSet('device', deviceId); }
    S.pending = await req('ops', 'readonly', function (s) { return s.count(); });
    paintSync();
    if (importFromQr()) {
      go('settings'); setupUpdate();
      toast('接続先を受け取りました', 3500);
      return;
    }
    var resume = null; try { resume = JSON.parse(sessionStorage.getItem(RESUME_KEY) || 'null'); } catch (e) {}
    if (resume && resume.id != null && byId.has(resume.id)) { S.mode = resume.mode; showQuestion(resume.id); }
    else go('home');
    setupUpdate();
    sync(false);
  }
  boot().catch(function (e) { main.innerHTML = '<div class="card">起動できません：' + esc(e.message || e) + '</div>'; });
})();
