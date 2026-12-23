/* 司法書士スマホ学習：テキスト（基本書の画像）
 * 画像は Google ドライブの「アプリ用」フォルダ（TEXT_ROOT_ID。Local.js に置き GitHub には出さない）の中、
 * 本ごとのフォルダに 1 ページ 1 枚で入れる。画像そのものは送らず、ファイル ID だけ返す
 * （画面はログインしたブラウザでドライブから直接読む＝本人しか見られない）。
 * 印・メモ・問題とのリンク・既読（読んだ日時を , 区切り）・登録（手で入れた章・キーワード・条文。JSON）は専用シートの「T_テキスト」に 1 ページ 1 行で置く。
 * ページの文字（家の PC の「文字を読み取る」が送る）は「T_テキスト文字」に 1 ページ 1 行。手で入れたものとは別なので、読み直しても登録は消えない。
 */
var TEXT_SHEET = 'T_テキスト';
var TEXT_HEAD = ['本ID', 'ファイルID', '画像名', '印', 'メモ', '問題ID', '更新時刻', 'ページ', '既読', '登録'];
var OCR_SHEET = 'T_テキスト文字', OCR_HEAD = ['本ID', 'ファイルID', '読み取り', '読取日時'];
var IMG_PAT = /\.(png|jpe?g|webp|gif|heic)$/i;

function textRoot_() {
  if (typeof TEXT_ROOT_ID === 'undefined' || !TEXT_ROOT_ID) throw new Error('テキストのフォルダ（Local.js の TEXT_ROOT_ID）がありません');
  return DriveApp.getFolderById(TEXT_ROOT_ID);
}
function textSheet_() {
  var ss = book_(), sh = ss.getSheetByName(TEXT_SHEET);
  if (!sh) {
    sh = ss.insertSheet(TEXT_SHEET);
    sh.getRange(1, 1, 1, TEXT_HEAD.length).setValues([TEXT_HEAD]);
    sh.getRange('A:F').setNumberFormat('@');
    sh.setFrozenRows(1);
  }
  if (sh.getLastColumn() < TEXT_HEAD.length) {
    sh.getRange(1, 1, 1, TEXT_HEAD.length).setValues([TEXT_HEAD]);
    sh.getRange(1, 8, sh.getMaxRows(), 3).setNumberFormat('@');
  }
  return sh;
}
function natCmp_(a, b) { return a.localeCompare(b, 'ja', { numeric: true }); }

/* 本の一覧：アプリ用の下のフォルダ（名前順） */
function textBooks_() {
  var it = textRoot_().getFolders(), out = [];
  while (it.hasNext()) { var f = it.next(); out.push({ id: f.getId(), name: f.getName() }); }
  out.sort(function (a, b) { return natCmp_(a.name, b.name); });
  return { ok: true, books: out };
}

/* 1 冊のページ（画像の名前順）と、その本の印・メモ・リンク */
function textBook_(bookId) {
  if (!bookId) throw new Error('本の指定がありません');
  var rootId = textRoot_().getId(), folder = DriveApp.getFolderById(bookId), parents = folder.getParents(), inRoot = false;
  while (parents.hasNext()) if (parents.next().getId() === rootId) inRoot = true;
  if (!inRoot) throw new Error('アプリ用のフォルダの本ではありません');
  var it = folder.getFiles(), pages = [];
  while (it.hasNext()) {
    var f = it.next(), n = f.getName();
    if (IMG_PAT.test(n)) pages.push([f.getId(), n]);
  }
  pages.sort(function (a, b) { return natCmp_(a[1], b[1]); });
  var notes = {}, sh = textSheet_(), last = sh.getLastRow();
  if (last > 1) {
    sh.getRange(2, 1, last - 1, TEXT_HEAD.length).getValues().forEach(function (r) {
      if (String(r[0]) !== bookId) return;
      notes[String(r[1])] = { marks: String(r[3] || ''), memo: String(r[4] || ''), qids: String(r[5] || ''), ts: Number(r[6]) || 0, reads: String(r[8] || ''), tags: String(r[9] || '') };
    });
  }
  return { ok: true, name: folder.getName(), pages: pages, notes: notes, tagsOk: 1 };
}

/* 保存：1 ページ 1 行を書きかえる。ts が今の行より古いときは書かない（後から来た古い保存で消さない） */
function textSave_(items) {
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var sh = textSheet_(), last = sh.getLastRow(), rowOf = {}, saved = [];
    if (last > 1) sh.getRange(2, 1, last - 1, 2).getValues().forEach(function (r, i) { rowOf[r[0] + '|' + r[1]] = i + 2; });
    var tsCol = sh.getRange(2, 7, Math.max(last - 1, 1), 1).getValues();
    (items || []).forEach(function (it) {
      if (!it || !it.book || !it.file) return;
      var marks = String(it.marks || '');
      if (marks.length > 49000) throw new Error('印が多すぎて 1 ページに入りません（' + it.name + '）');
      var key = it.book + '|' + it.file, row = rowOf[key], ts = Number(it.ts) || Date.now();
      if (row && Number(tsCol[row - 2] && tsCol[row - 2][0]) > ts) { saved.push(it.file); return; }
      // 前の版の画面は「登録」を送ってこない：そのときはシートにあるものを残す
      var tags = it.tags == null ? (row ? String(sh.getRange(row, 10).getValue() || '') : '') : String(it.tags);
      var vals = [[it.book, it.file, String(it.name || ''), marks, String(it.memo || ''), String(it.qids || ''), ts, String(it.label || ''), String(it.reads || ''), tags]];
      if (!row) { row = sh.getLastRow() + 1; rowOf[key] = row; }
      sh.getRange(row, 1, 1, TEXT_HEAD.length).setValues(vals);
      saved.push(it.file);
    });
    return { ok: true, saved: saved };
  } finally { lock.releaseLock(); }
}

/* 問題 → ページ（スマホの問題画面に「📖 p.○」を出すため）。[問題ID, 本ID, ファイルID, ページ] の並びと本の名前 */
function textLinks_() {
  var sh = textSheet_(), last = sh.getLastRow(), out = [], books = {};
  if (last > 1) {
    sh.getRange(2, 1, last - 1, TEXT_HEAD.length).getValues().forEach(function (r) {
      String(r[5] || '').split(',').forEach(function (q) {
        q = Number(q);
        if (q) out.push([q, String(r[0]), String(r[1]), String(r[7] || '')]);
      });
    });
  }
  if (out.length) textBooks_().books.forEach(function (b) { books[b.id] = b.name; });
  return { ok: true, links: out, books: books };
}

/* 画像：ブラウザがドライブから直接読むのは Chrome に止められることがあるので、GAS が中身を渡す。
 * 「アプリ用」の下の本のフォルダにある画像だけ（ほかのファイルは渡さない） */
function textAllowed_() {
  var it = textRoot_().getFolders(), ok = {};
  while (it.hasNext()) ok[it.next().getId()] = 1;
  return ok;
}
function textFile_(id, allowed) {
  var f = DriveApp.getFileById(id), ps = f.getParents(), hit = false;
  while (ps.hasNext()) if (allowed[ps.next().getId()]) hit = true;
  if (!hit || !IMG_PAT.test(f.getName())) throw new Error('アプリ用の本の画像ではありません');
  return f;
}
function textImg_(id) {
  var f = textFile_(id, textAllowed_()), b = f.getBlob();
  if (b.getContentType() === 'image/png') { try { b = b.getAs('image/jpeg'); } catch (e) { /* そのまま */ } } // PNG は重いので JPEG に
  return { ok: true, mime: b.getContentType(), data: Utilities.base64Encode(b.getBytes()) };
}
/* 小さい画像（ページの一覧用）をまとめて */
function textThumbs_(ids) {
  var allowed = textAllowed_(), out = {};
  String(ids || '').split(',').slice(0, 40).forEach(function (id) {
    if (!id) return;
    try {
      var t = textFile_(id, allowed).getThumbnail();
      if (t) out[id] = Utilities.base64Encode(t.getBytes());
    } catch (e) { /* 読めないものは飛ばす */ }
  });
  return { ok: true, th: out };
}

/* ---------- ページの文字（読み取り） ---------- */
function ocrSheet_() {
  var ss = book_(), sh = ss.getSheetByName(OCR_SHEET);
  if (!sh) {
    sh = ss.insertSheet(OCR_SHEET);
    sh.getRange('A:C').setNumberFormat('@');
    sh.getRange(1, 1, 1, OCR_HEAD.length).setValues([OCR_HEAD]);
    sh.setFrozenRows(1);
  }
  return sh;
}
function textOcr_(bookId, onlyIds) {
  var sh = ocrSheet_(), last = sh.getLastRow(), out = {}, files = [];
  if (last > 1) {
    // 全部の本の文字を読むと重いので、先に本 ID だけを見て、その本の行の続きだけを読む
    var ids = sh.getRange(2, 1, last - 1, 1).getValues(), i = 0;
    while (i < ids.length) {
      if (String(ids[i][0]) !== bookId) { i++; continue; }
      var j = i; while (j < ids.length && String(ids[j][0]) === bookId) j++;
      sh.getRange(i + 2, 2, j - i, onlyIds ? 1 : 2).getValues().forEach(function (r) {
        if (onlyIds) files.push(String(r[0])); else out[String(r[0])] = String(r[1]);
      });
      i = j;
    }
  }
  return onlyIds ? { ok: true, files: files } : { ok: true, text: out };
}
function textOcrSave_(items) {
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var sh = ocrSheet_(), last = sh.getLastRow(), rowOf = {}, add = [], now = new Date(), n = 0;
    if (last > 1) sh.getRange(2, 1, last - 1, 2).getValues().forEach(function (r, i) { rowOf[r[0] + '|' + r[1]] = i + 2; });
    (items || []).forEach(function (it) {
      if (!it || !it.book || !it.file || !it.text) return;
      if (String(it.text).length > 49000) throw new Error('1 ページの文字が多すぎます（' + it.file + '）');
      var key = it.book + '|' + it.file, v = [String(it.book), String(it.file), String(it.text), now];
      if (rowOf[key] > 0) sh.getRange(rowOf[key], 1, 1, 4).setValues([v]);
      else if (!rowOf[key]) { rowOf[key] = -1; add.push(v); }
      n++;
    });
    if (add.length) {
      if (last + add.length > sh.getMaxRows()) sh.insertRowsAfter(sh.getMaxRows(), add.length + 100);
      sh.getRange(last + 1, 1, add.length, 4).setValues(add);
    }
    return { ok: true, saved: n };
  } finally { lock.releaseLock(); }
}
