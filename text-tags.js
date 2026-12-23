/* テキスト（基本書）：読み取った文字から、章・節の見出し・キーワード・条文番号を拾う部品（画面は text.js）
 * 入力は「文字を読み取る.ps1」が作る 1 ページ分 { w, h, l: [[左, 上, 字の高さ, 文字, 囲みの題なら1], …] }。赤い字は ⟦ ⟧ で囲んである。
 * 拾い方をここで直せば、読み取り直さなくても全部のページに効く。 */
(function (root) {
  'use strict';
  function norm(s) { return String(s == null ? '' : s).normalize('NFKC').replace(/\s+/g, ''); }
  function bare(s) { return s.replace(/[⟦⟧]/g, ''); }
  // 読み取りでいつも同じように間違う字（見つけたらここに足す）
  var FIX = [[/遅法/g, '違法'], [/貝任/g, '責任'], [/圭法/g, '憲法'], [/正拠/g, '証拠'], [/ウエプ/g, 'ウェブ'], [/しよう(?=[。か])/g, 'しょう'],
    [/([一-龥])カ(?![ァ-ヶー月所国年条])/g, '$1力'], [/の工ッ/g, 'のエッ']];
  function fix(s) { FIX.forEach(function (f) { s = s.replace(f[0], f[1]); }); return s; }

  /* ---------- 条文番号 ---------- */
  var LAWS = ['日本国憲法', '憲法', '民法施行法', '民法', '会社法施行規則', '会社計算規則', '会社法', '商業登記規則', '商業登記法', '商法', '不動産登記規則', '不動産登記令', '不動産登記法', '不登規則', '不登令', '不登法', '不登規', '不登',
    '民事訴訟規則', '民事訴訟法', '民訴規則', '民訴規', '民訴法', '民訴', '民事執行規則', '民事執行法', '民執規', '民執法', '民執', '民事保全規則', '民事保全法', '民保規', '民保法', '民保', '刑事訴訟法', '刑訴法', '刑訴', '刑法',
    '供託規則', '供託法', '供規', '司法書士法施行規則', '司法書士法', '借地借家法', '区分所有法', '仮登記担保法', '仮登記担保契約に関する法律', '工場抵当法', '立木法', '信託法', '農地法', '破産法', '民事再生法', '会社更生法',
    '登録免許税法施行規則', '登録免許税法', '登免税法', '商登規則', '商登規', '商登法', '商登', '後見登記法', '任意後見契約に関する法律', '家事事件手続法', '人事訴訟法', '非訟事件手続法', '戸籍法', '国籍法', '国家賠償法', '国会法', '裁判所法',
    '法の適用に関する通則法', '一般社団法人法', '一般法人法', '利息制限法', '動産債権譲渡特例法', '電子記録債権法', '地方自治法', '公職選挙法', '皇室典範', '内閣法', '労働基準法', '労働組合法', '印紙税法', '公証人法', '規則', '準則'];
  LAWS.sort(function (a, b) { return b.length - a.length; });
  var ART = new RegExp('(' + LAWS.join('|') + ')?(附則)?第?(\\d{1,4})条(?!件|約|例|文|理|項)(?:の(\\d{1,2})(?!分|つ|人|者|個|件|種))?(?:第?(\\d{1,2})項)?(?:第?(\\d{1,2})号)?', 'g');
  // 略した名前は正式な名前にそろえる（「民訴180条」と「民事訴訟法180条」を同じものとして探せるように）
  var FULL = { '日本国憲法': '憲法', '民訴': '民事訴訟法', '民訴法': '民事訴訟法', '民訴規': '民事訴訟規則', '民訴規則': '民事訴訟規則', '民執': '民事執行法', '民執法': '民事執行法', '民執規': '民事執行規則', '民保': '民事保全法', '民保法': '民事保全法', '民保規': '民事保全規則',
    '刑訴': '刑事訴訟法', '刑訴法': '刑事訴訟法', '不登': '不動産登記法', '不登法': '不動産登記法', '不登令': '不動産登記令', '不登規': '不動産登記規則', '不登規則': '不動産登記規則', '商登': '商業登記法', '商登法': '商業登記法', '商登規': '商業登記規則', '商登規則': '商業登記規則',
    '供規': '供託規則', '登免税法': '登録免許税法', '一般法人法': '一般社団法人法', '公選法': '公職選挙法' };
  // 「132条の3 1項」は「132条の31項」とくっついて読まれる：「の」のあとの数字が 項 に続くなら、最後の 1 字を項とみる
  function splitNo(s) { return s.replace(/条の(\d{1,2})(\d)項/g, '条の$1第$2項'); }
  function articles(text) {
    var s = splitNo(norm(text)), out = [], m, last = '', end = -1;
    ART.lastIndex = 0;
    while ((m = ART.exec(s))) {
      var law = (FULL[m[1]] || m[1] || '') + (m[2] || '');
      // 「憲法12条、13条」の 13 条は、前と同じ法律
      if (!law && last && /^(?:\([^()]{0,20}\))?(?:、|,|・|と|や|及び|および|又は|または|若しくは|~|から)$/.test(s.slice(end, m.index))) law = last;
      last = law; end = ART.lastIndex;
      var a = law + m[3] + '条' + (m[4] ? 'の' + m[4] : '') + (m[5] ? (m[4] ? '第' : '') + m[5] + '項' : '') + (m[6] ? m[6] + '号' : '');
      if (out.indexOf(a) < 0) out.push(a);
    }
    return out;
  }
  // 手で入れた条文の書き方をそろえる（「民177」「民法第177条」→「民法177条」）。条文に見えなければそのまま
  function cleanArticle(s) {
    s = norm(s); if (!s) return '';
    var SHORT = { '民': '民法', '憲': '憲法', '刑': '刑法', '会': '会社法', '規': '不動産登記規則', '令': '不動産登記令' };
    var a = articles(s), pre = /^([^\d]*?)第?\d/.exec(s); pre = pre ? pre[1] : '';
    if (a.length === 1) return /^\d/.test(a[0]) && pre.length < 12 ? (SHORT[pre] || FULL[pre] || pre) + a[0] : a[0];
    var m = /^([^\d]*?)第?(\d{1,4})(?:の(\d{1,2}))?$/.exec(s);
    if (!m) return s;
    var law = SHORT[m[1]] || FULL[m[1]] || m[1];
    return law + m[2] + '条' + (m[3] ? 'の' + m[3] : '');
  }
  // 並べ替え：法律の名前 → 条 → 項
  function articleKey(a) {
    var m = /^(.*?)(\d+)条(?:の(\d+))?第?(?:(\d+)項)?第?(?:(\d+)号)?/.exec(a);
    return m ? [m[1], +m[2], +(m[3] || 0), +(m[4] || 0), +(m[5] || 0)] : [a, 0, 0, 0, 0];
  }
  function cmpArticle(a, b) {
    var x = articleKey(a), y = articleKey(b);
    if (x[0] !== y[0]) return !x[0] ? 1 : !y[0] ? -1 : x[0].localeCompare(y[0], 'ja');
    for (var i = 1; i < 5; i++) if (x[i] !== y[i]) return x[i] - y[i];
    return 0;
  }

  /* ---------- 1 ページを読む ---------- */
  // 上から順の「段」にまとめる（同じ高さの行は左から）
  function rowsOf(lines) {
    var a = lines.slice().sort(function (p, q) { return p[1] - q[1]; }), rows = [];
    a.forEach(function (l) {
      var r = rows[rows.length - 1];
      if (r && l[1] - r.y < Math.min(r.h, l[2]) * 0.5) r.l.push(l); else rows.push({ y: l[1], h: l[2], l: [l] });
    });
    rows.forEach(function (r) { r.l.sort(function (p, q) { return p[0] - q[0]; }); });
    return rows;
  }
  var JUNK = /^(判旨|注|ポイント|コラム|参考問題|参考判例|参考|答え|用語解説|原典鑑賞|事例\d*|学習の急所|当たり前|注意点?|本書のルール|コピー|すぐにでも合格|法改正情報|正|不正|あり|なし|要|不要|程度|[ぁ-ん]+)$/;
  function cleanWord(s) {
    s = norm(s).replace(/^(?:発展課題|参考判例|重要)/, '');
    var s0 = s; s = s.replace(/^[\s\/\d①-⑳●○〇◯・.,、。:;「」『』()〔〕【】《》→←ー\-!丿\]\[|■]+/, '').replace(/[\s・.,、。:;「」『』()〔〕【】《》→←\-!丿\]\[|■]+$/, '');
    // 「公共の福祉」考察の前提 のように、外したかぎかっこの相手が残っているときは戻す
    if (s.indexOf('」') >= 0 && s.indexOf('「') < 0) s = '「' + s;
    if (s.indexOf('「') >= 0 && s.indexOf('」') < 0) s = s0.indexOf('」') >= 0 ? s + '」' : s.replace('「', '');
    // 途中で開いたままのかっこは、そこで切る
    var o = s.indexOf('('); if (o > 0 && s.indexOf(')', o) < 0) s = s.slice(0, o);
    var c = s.indexOf(')'); if (c >= 0 && s.lastIndexOf('(', c) < 0) s = s.slice(c + 1);
    return s.replace(/([一-龥ァ-ヶー」])(?:とは|[とにをはがでの])$/, '$1');
  }
  function okWord(s) {
    if (s.length < 2 || s.length > 18 || JUNK.test(s)) return false;
    if (!/[一-龥ァ-ヶ]/.test(s) || /[、。?？]/.test(s)) return false;
    if (s.length < 4 && /[ぁ-ん]$/.test(s)) return false;       // 「高い」「低い」など
    if (/^(金?\d|住所|(代表)?取締役[A-Z]|年月日|分の|日?登記$|地積|平成\d|令和\d|昭和\d)/.test(s) || /(です|ます)$/.test(s)) return false; // 申請書の例の中の字
    if (/\d+条/.test(s) && !articlesRest(s)) return false;      // 条文だけのもの
    return true;
  }
  function articlesRest(s) { ART.lastIndex = 0; return s.replace(ART, '').replace(/[・、のと及び]/g, '').length > 2; }

  function bodyOf(p) { // 本文の字の高さ
    var hs = (p && p.l || []).filter(function (l) { return bare(l[3]).length > 8; }).map(function (l) { return l[2]; }).sort(function (a, b) { return a - b; });
    return hs.length ? hs[hs.length >> 1] : 0;
  }
  function readPage(p, book) {
    var out = { head: null, hen: null, title: null, secs: [], kw: [], ar: [], text: '' };
    if (!p || !p.l || !p.l.length) return out;
    p = { w: p.w, h: p.h, l: p.l.map(function (l) { return [l[0], l[1], l[2], fix(l[3]), l[4]]; }) };
    // 登記簿の見本など字の小さいページでは、本ぜんぶのふつうの高さを使う（小さい字と比べて何でも見出しにしない）
    var W = p.w, body = bodyOf(p) || book || 24; if (book && body < book * 0.85) body = book;
    var main = [], headL = [];
    p.l.forEach(function (l) {
      var t = norm(bare(l[3]));
      if (l[1] < body * 1.3 && l[0] > W * 0.55 && l[2] < body * 0.95 && t.length < 24) { headL.push(l); return; }     // 上の柱「第3章 ▪ …」
      var v = l[0] > W * 0.88 && /^第?(\d{1,2})(編|部)(.*)$/.exec(t); if (v) { out.hen = { no: +v[1], u: v[2], title: v[3] }; return; } // 右の端の「第1編 人権」「第1部 基本編」
      if (/^\d{1,4}$/.test(t)) return;                                                                              // ページ番号・見出しの番号
      main.push(l);
    });
    if (headL.length) {
      headL.sort(function (a, b) { return a[0] - b[0]; });
      var h = /^第?(\d{1,2})(?:章|(?=$))[ー\-■▪・.、]*(.*)$/.exec(norm(headL.map(function (l) { return bare(l[3]); }).join('')));
      if (h) out.head = { no: +h[1], title: h[2].replace(/^[1lI|!](?=[^\d])/, '') };
    }
    var rows = rowsOf(main), big = [], red = [], tail = null, flat = []; // red＝{ s, y, x, right }：最後の行の場所も持つ
    rows.forEach(function (r) {
      var carry = tail; tail = null;
      // 「参考 閉鎖登記簿」の題
      var ref = /^参考(?!問題|判例)(.{2,16})$/.exec(norm(r.l.map(function (l) { return bare(l[3]); }).join(''))); if (ref && r.l[0][0] < W * 0.05) red.push({ s: ref[1], y: -999 });
      r.l.forEach(function (l, li) {
        var t = norm(bare(l[3])), k = l[2] / body;
        flat.push(t);
        if (k >= 1.75) { if (l[1] < p.h * 0.2 && (t.length > 1 || !(l[4] || l[3].charAt(0) === '⟦'))) big.push(t); return; } // 章の扉はページの上だけ（図の中の大きな字は使わない）。赤い四角の番号（1 字）は章の題に入れない
        if (k >= 1.32 && t.length >= 2 && l[0] < W * 0.2) { var s = cleanWord(t); if (s.length >= 2 && !/[=→]/.test(s) && /[一-龥ァ-ヶ]/.test(s)) out.secs.push(s); return; }
        if (l[4] && l[2] >= body * 1.1) red.push({ s: t, y: -999 });
        var parts = l[3].split(/(⟦[^⟧]*⟧)/).filter(Boolean);
        parts.forEach(function (q, i) {
          if (q.charAt(0) !== '⟦') return;
          var w = q.slice(1, -1), end = i === parts.length - 1, from = null;
          if (i === 0) {
            // 行の右端まで赤くて次の行の頭も赤い → 1 つの言葉。図の中は、同じ左端で上の行が長いときだけつなぐ
            if (li === 0 && carry && r.y - carry.y < l[2] * 2) from = carry;
            else from = red.filter(function (o) { return o.whole && r.y > o.y && r.y - o.y < l[2] * 1.7 && Math.abs(o.x - l[0]) < body * 0.5 && o.n >= 7 && o.n >= norm(w).length - 1; })[0] || null;
          }
          if (from) { from.s += w; from.y = r.y; from.n = norm(w).length; from.whole = end && from.whole; }
          else { from = { s: w, y: r.y, x: l[0], n: norm(w).length, whole: end && i === 0 }; red.push(from); }
          if (end && li === r.l.length - 1 && l[0] + t.length * l[2] > W * 0.84) tail = from;
        });
      });
    });
    red = red.map(function (o) { return o.s; });
    out.text = flat.join('\n');
    // 章の扉（大きな字）
    if (big.length) {
      var b = /^第?(\d{1,2})(章|編|部)(.*)$/.exec(big.join(''));
      if (b && b[2] === '章') out.title = { no: +b[1], title: b[3] };
      else if (b && b[3].length < 20) out.hen = { no: +b[1], u: b[2], title: b[3], door: 1 };
      else if (big.join('').length >= 3) out.title = { no: 0, title: big.join('') };
    }
    // キーワード：赤い字・囲みの題・事件名
    var add = function (s) { s = cleanWord(s); if (okWord(s) && out.kw.indexOf(s) < 0) out.kw.push(s); };
    red.forEach(function (s) {
      s = norm(s);
      var q = /【([^】]*)】?/.exec(s);
      if (q && /原典鑑賞/.test(s)) { add(q[1].replace(/最(大)?[判決].*$/, '')); return; }
      if (/原典鑑賞/.test(s)) return;
      add(s);
    });
    var joined = flat.join(''), re = /([一-龥ァ-ヶー]{2,14}(?:事件|訴訟))(?=\((?:最|大|東|札|名|広|福|仙|高))/g, m;
    while ((m = re.exec(joined))) add(m[1]);
    out.ar = articles(joined);
    return out;
  }

  /* ---------- 本ぜんぶ：章の続きぐあいを決める ---------- */
  function readBook(list) {
    var bs = list.map(bodyOf).filter(Boolean).sort(function (a, b) { return a - b; }), book = bs[bs.length >> 1] || 0, unit = '編';
    var pg = list.map(function (p) { return readPage(p, book); }), runs = [], cur = null, hen = null, henT = {}, i;
    // 編：同じ番号のいちばん多い題を使う
    pg.forEach(function (p) { if (p.hen) unit = p.hen.u; if (p.hen && p.hen.title) { var t = henT[p.hen.no] = henT[p.hen.no] || {}; t[p.hen.title] = (t[p.hen.title] || 0) + (p.hen.door ? 100 : 1); } });
    function best(t) { return Object.keys(t || {}).sort(function (a, b) { return t[b] - t[a] || b.length - a.length; })[0] || ''; }
    // 柱は端が切れて「人権の享有主」になることがある：短いものの票は、それで始まる長いものにも入れる
    function bestHead(t) {
      var u = {}; Object.keys(t).forEach(function (a) { u[a] = 0; Object.keys(t).forEach(function (b) { if (a === b || (t[a] > 1 && a.indexOf(b) === 0)) u[a] += t[b]; }); });
      return best(u);
    }
    function nextHead(i) { for (var k = i + 1; k < pg.length && k < i + 6; k++) if (pg[k].head) return pg[k].head.no; return null; }
    function open(no, i) { cur = { no: no, hen: hen, from: i, t: {} }; runs.push(cur); }
    var henAt = [], runAt = [];
    for (i = 0; i < pg.length; i++) {
      var p = pg[i];
      if (p.hen && (hen == null || p.hen.no >= hen)) hen = p.hen.no;
      // 番号の読めない大きな字は、次の柱が新しい章のときだけ扉とみる
      if (p.title && (p.title.no || (nextHead(i) && (!cur || nextHead(i) !== cur.no)))) {
        var no = nextHead(i) || p.title.no || 0;       // 扉の番号は読み違えやすいので、次のページの柱を先に信じる
        if (no && (!cur || cur.no !== no || cur.from < i - 5)) open(no, i);
        if (cur && no === cur.no && p.title.title) cur.t[p.title.title] = (cur.t[p.title.title] || 0) + (/[一-龥].*[一-龥]/.test(p.title.title) ? 60 : 3); // 扉の大きな字は柱より確か
      } else if (p.head) {
        var n = p.head.no;
        // 読み違いで章が飛ばないように：次の章・第 1 章に戻る・次の柱も同じ番号、のどれかのときだけ変える
        if (!cur || (n !== cur.no && (n === cur.no + 1 || n === 1 || nextHead(i) === n))) open(n, i);
        if (cur.no === n && p.head.title) cur.t[p.head.title] = (cur.t[p.head.title] || 0) + 1;
      }
      henAt[i] = hen; runAt[i] = cur;
    }
    // 編は右の端の見出し（奇数ページ）で気づくので 1 ページ遅れる：同じ章の中は、いちばん多い編にそろえる
    runs.forEach(function (r) { r.hc = {}; });
    runAt.forEach(function (r, i) { if (r && henAt[i]) r.hc[henAt[i]] = (r.hc[henAt[i]] || 0) + 1; });
    runAt.forEach(function (r, i) { if (r) henAt[i] = Number(best(r.hc)) || null; });
    runs.forEach(function (r) { r.name = '第' + r.no + '章' + (bestHead(r.t) ? ' ' + bestHead(r.t) : ''); });
    return pg.map(function (p, i) {
      return { hen: henAt[i] ? '第' + henAt[i] + unit + (best(henT[henAt[i]]) ? ' ' + best(henT[henAt[i]]) : '') : '', sho: runAt[i] ? runAt[i].name : '', secs: p.secs, kw: p.kw, ar: p.ar, text: p.text };
    });
  }

  /* ---------- 自動と手入力を合わせる ----------
   * tags（手入力。ページごと）：{ h:編, c:章, s:見出し（／区切り）, k:[足した言葉], a:[足した条文], x:[自動から外したもの] }
   * 手で入れた編・章は、自動の編・章が次のものに変わるページの手前まで続く */
  function merge(auto, tags) {
    var M = { hen: null, sho: null }, sec = '', shoPrev = null, out = [];
    auto.forEach(function (a, i) {
      var t = tags[i] || {}, r = {};
      [['hen', 'h'], ['sho', 'c']].forEach(function (L) {
        var v = a[L[0]] || '';
        if (t[L[1]]) M[L[0]] = { v: t[L[1]], auto: v };
        else if (M[L[0]] && M[L[0]].auto !== v) M[L[0]] = null;
        r[L[0]] = M[L[0]] ? M[L[0]].v : v;
      });
      var place = r.hen + '|' + r.sho; if (place !== shoPrev) { sec = ''; shoPrev = place; }
      r.secs = t.s ? t.s.split(/[／\/]/).map(function (s) { return s.trim(); }).filter(Boolean) : (a.secs || []);
      r.cont = r.secs.length ? '' : sec;            // 見出しのないページは、前のページの見出しの続き
      r.before = sec;
      if (!t.s && i && r.secs.length === 1 && r.secs[0] === sec) { r.secs = []; r.cont = sec; } // 同じ見出しをもう一度拾ったもの
      if (r.secs.length) sec = r.secs[r.secs.length - 1];
      var x = t.x || [];
      r.kw = (t.k || []).map(function (s) { return { s: s, m: 1 }; }).concat((a.kw || []).filter(function (s) { return x.indexOf(s) < 0 && (t.k || []).indexOf(s) < 0; }).map(function (s) { return { s: s }; }));
      r.ar = (t.a || []).map(function (s) { return { s: s, m: 1 }; }).concat((a.ar || []).filter(function (s) { return x.indexOf(s) < 0 && (t.a || []).indexOf(s) < 0; }).map(function (s) { return { s: s }; }));
      r.text = a.text || '';
      out.push(r);
    });
    // 章の中の何ページ目か
    for (var i = 0; i < out.length;) {
      var j = i; while (j < out.length && out[j].hen === out[i].hen && out[j].sho === out[i].sho) j++;
      for (var k = i; k < j; k++) { out[k].at = k - i + 1; out[k].of = j - i; }
      i = j;
    }
    return out;
  }

  var api = { norm: norm, articles: articles, cleanArticle: cleanArticle, cmpArticle: cmpArticle, readPage: readPage, readBook: readBook, merge: merge };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.TextTags = api;
})(this);
