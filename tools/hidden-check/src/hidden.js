// Excel のファイルに、画面には出ないまま残っているデータを探す。書き換えはしない。
import { readZip } from '../../ownd-backup/src/zip.js';

export const KINDS = {
  sheet: { label: '非表示のシート', fix: 'シート名を右クリックして「再表示」で中を見る。渡さないなら削除する' },
  deep: { label: '「再表示」に出ないシート', fix: 'VBAの編集画面（Alt+F11）で、Visible を xlSheetVisible に変えると見える。渡さないなら削除する' },
  row: { label: '非表示の行', fix: 'シート全体を選び、行番号を右クリックして「再表示」。絞り込みなら、解除して中を見る' },
  col: { label: '非表示の列', fix: 'シート全体を選び、列番号を右クリックして「再表示」で中を見る' },
  pivot: { label: 'ピボットの元データの控え', fix: '集計だけを渡すなら、値として貼り付けた新しいブックにする。シートを消しても、控えは残ることがある' },
  link: { label: '別のブックから取り込んだ値の控え', fix: '「データ」タブの「ブックのリンク」（版により「リンクの編集」）で、リンクを解除する' },
  model: { label: 'データモデル', fix: '取り込んだ表が丸ごと入っていることがある。値として貼り付けた新しいブックを渡す' },
  note: { label: 'コメント・メモ', fix: '「校閲」タブで中を見て、渡さないものは削除する' },
  prop: { label: 'ファイルに残る名前', fix: '「ファイル」の「情報」の「ドキュメント検査」で消せる' },
};
const ENTITY = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const unescape = (s) => s.replace(/&(?:#x([0-9a-f]+)|#(\d+)|(\w+));/gi, (m, h, d, n) => (h ? String.fromCodePoint(parseInt(h, 16)) : d ? String.fromCodePoint(+d) : ENTITY[n] ?? m));
const attrs = (s) => Object.fromEntries([...s.matchAll(/([\w:]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)].map((m) => [m[1], unescape(m[2] ?? m[3])]));
const on = (v) => v === '1' || v === 'true';
/** 名前空間の付き方によらず、要素を1つずつ返す。[属性, 中身] */
const each = (xml, tag) => [...xml.matchAll(new RegExp(`<(?:\\w+:)?${tag}(?:\\s((?:[^>"']|"[^"]*"|'[^']*')*?))?(?:/>|>([\\s\\S]*?)</(?:\\w+:)?${tag}>)`, 'g'))].map((m) => [attrs(m[1] || ''), m[2] || '']);
const plain = (xml) => each(xml.replace(/<(?:\w+:)?rPh\b[\s\S]*?<\/(?:\w+:)?rPh>/g, ''), 't').map((t) => unescape(t[1])).join('');
const resolve = (base, target) => {
  if (target.startsWith('/')) return target.slice(1);
  const at = base.split('/').slice(0, -1);
  for (const x of target.split('/')) if (x === '..') at.pop(); else if (x !== '.') at.push(x);
  return at.join('/');
};
export const colNo = (ref) => [.../^[A-Z]+/.exec(ref)[0]].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0);
export const colName = (n) => { let s = ''; for (; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + (n - 1) % 26) + s; return s; };
/** 番号の並びを「2〜5、8」の形にする。長いときは途中まで */
export function ranges(list, name = String) {
  const out = [];
  for (const n of [...new Set(list)].sort((a, b) => a - b)) { const last = out.at(-1); if (last && last[1] === n - 1) last[1] = n; else out.push([n, n]); }
  return out.slice(0, 8).map(([a, b]) => (a === b ? name(a) : `${name(a)}〜${name(b)}`)).join('、') + (out.length > 8 ? ` ほか${out.length - 8}か所` : '');
}
/** 中身の例。文字を先に、重なりを除いて4つまで */
const sample = (values) => {
  const list = [...new Set(values.map((v) => v.text.replace(/\s+/g, ' ').trim()).filter(Boolean))];
  const words = list.filter((v) => !/^[-\d.,E+]+$/.test(v));
  return (words.length ? words : list).slice(0, 4).map((v) => (v.length > 24 ? v.slice(0, 24) + '…' : v)).join(' / ');
};

/** ファイル1つ。hits の text は中身の例で、画面だけに出す */
export async function scanHidden(buffer) {
  const head = new Uint8Array(buffer, 0, Math.min(2, buffer.byteLength));
  if (head[0] === 0xd0 && head[1] === 0xcf) throw new Error('古い形式（.xls など）か、開くときのパスワードが付いたファイルです。パスワードのない .xlsx で保存し直したコピーなら調べられます');
  const names = [];
  const list = await readZip(buffer, (n) => { names.push(n.replace(/^\//, '')); return /\.(xml|rels)$/i.test(n) && !/^\/?xl\/(theme|styles|calcChain|media|drawings|charts)/i.test(n); });
  const files = new Map(list.map((f) => [f.name.replace(/^\//, ''), f.bytes]));
  if (names.some((n) => /^xl\/workbook\.bin$/i.test(n))) throw new Error('.xlsb は読めません。.xlsx か .xlsm で保存し直したコピーなら調べられます');
  if (!files.has('xl/workbook.xml')) throw new Error('Excelのファイルとして読めませんでした');
  const text = (n) => (files.has(n) ? new TextDecoder().decode(files.get(n)) : '');
  const relsOf = (n) => each(text(n.replace(/([^/]+)$/, '_rels/$1.rels')), 'Relationship').map(([a]) => ({ ...a, part: a.TargetMode === 'External' ? '' : resolve(n, a.Target || '') }));
  const hits = [], add = (kind, where, count, values = []) => hits.push({ kind, where, count, text: sample(values) });

  const shared = each(text('xl/sharedStrings.xml'), 'si').map((s) => plain(s[1]));
  const bookRels = new Map(relsOf('xl/workbook.xml').map((r) => [r.Id, r]));
  const noted = new Map();
  for (const [a] of each(text('xl/workbook.xml'), 'sheet')) {
    const part = bookRels.get(a['r:id'] ?? Object.entries(a).find(([k]) => /:id$/.test(k))?.[1])?.part ?? '', xml = text(part), where = `シート「${a.name}」`;
    const hiddenCols = each(xml, 'col').map((c) => c[0]).filter((c) => on(c.hidden)).map((c) => [+c.min, +c.max]);
    const cells = [], rows = [], cols = [];
    let at = 0;
    for (const [r, inner] of each(xml, 'row')) {
      at = +r.r || at + 1;
      let col = 0;
      for (const [c, body] of each(inner, 'c')) {
        col = c.r ? colNo(c.r) : col + 1;
        const v = each(body, 'v')[0]?.[1];
        const value = c.t === 's' ? shared[+v] ?? '' : c.t === 'inlineStr' ? plain(body) : unescape(v ?? '');
        if (!value.trim()) continue;
        const cell = { row: at, col, text: value };
        cells.push(cell);
        if (on(r.hidden)) rows.push(cell);
        else if (hiddenCols.some(([min, max]) => col >= min && col <= max)) cols.push(cell);
      }
    }
    if (a.state === 'hidden' || a.state === 'veryHidden') add(a.state === 'hidden' ? 'sheet' : 'deep', where, cells.length ? `${cells.length}セル` : 'セルの中身なし', cells);
    else {
      if (rows.length) add('row', `${where} ${ranges(rows.map((c) => c.row))}行目`, `${rows.length}セル`, rows);
      if (cols.length) add('col', `${where} ${ranges(cols.map((c) => c.col), colName)}列`, `${cols.length}セル`, cols);
    }
    for (const r of relsOf(part)) if (/\/(comments|threadedComment)$/.test(r.Type || '')) noted.set(r.part, where);
  }

  for (const r of bookRels.values()) {
    if (!/\/pivotCacheDefinition$/.test(r.Type || '')) continue;
    const xml = text(r.part), [def] = each(xml, 'pivotCacheDefinition')[0] || [{}], src = each(xml, 'worksheetSource')[0]?.[0] || {};
    const fields = each(xml, 'cacheField'), record = relsOf(r.part).find((x) => /\/pivotCacheRecords$/.test(x.Type || ''));
    const rows = record ? text(record.part) : '', count = each(rows, 'r').length;
    // 集計に使っていない項目の文字は、行の控えの側に直接入っている
    const direct = [...rows.matchAll(/<(?:\w+:)?s\s[^>]*?\bv="([^"]*)"/g)].slice(0, 1).map((m) => ({ text: unescape(m[1]) }));
    const items = fields.flatMap(([, body]) => each(body, 's').map(([x]) => ({ text: x.v || '' })));
    if (!count && !items.length) continue;
    const from = src.sheet || src.name || '';
    add('pivot', from ? `元は「${from}」${src.ref ? ` ${src.ref}` : ''}` : '元の場所は不明', `${count || +def.recordCount || 0}行・${fields.length}項目${count ? '' : '（行の控えはなく、項目の値だけ）'}`, [...fields.map(([f]) => ({ text: f.name || '' })).slice(0, 2), ...direct, ...items]);
  }
  for (const r of bookRels.values()) {
    if (!/\/externalLink$/.test(r.Type || '')) continue;
    const xml = text(r.part), values = each(xml, 'cell').map(([, body]) => ({ text: unescape(each(body, 'v')[0]?.[1] || '') })).filter((v) => v.text);
    if (!values.length) continue;
    const file = relsOf(r.part).find((x) => x.TargetMode === 'External')?.Target || '';
    let name = file.split(/[\\/]/).pop();
    try { name = decodeURIComponent(name); } catch { /* % を含むただの文字 */ }
    add('link', `元は「${name}」`, `${values.length}セル`, values);
  }
  if (names.some((n) => /^xl\/model\//i.test(n))) add('model', 'ブック全体', '中身は読めません');
  for (const [part, where] of noted) {
    const threaded = /threaded/i.test(part), xml = text(part);
    const notes = each(xml, threaded ? 'threadedComment' : 'comment').map(([, body]) => ({ text: threaded ? unescape(each(body, 'text')[0]?.[1] || '') : plain(body) }));
    // 会話形式のコメントは、古い版のための写しがメモの側にも入る
    const real = threaded ? notes : notes.filter((n) => !/^\[(Threaded comment|スレッド化されたコメント)\]/.test(n.text));
    if (real.length) add('note', where, `${real.length}件`, real);
  }
  const core = text('docProps/core.xml'), app = text('docProps/app.xml');
  const props = [['作成者', core, 'creator'], ['最後に保存した人', core, 'lastModifiedBy'], ['会社', app, 'Company'], ['管理者', app, 'Manager']]
    .map(([label, xml, tag]) => [label, unescape(each(xml, tag)[0]?.[1] || '').trim()]).filter((p) => p[1]);
  if (props.length) add('prop', props.map((p) => p[0]).join('、'), `${props.length}か所`, props.map((p) => ({ text: p[1] })));
  return hits;
}
