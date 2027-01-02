// Excel のファイルの中から、サーバー名やドライブ文字で書かれた場所を探す。書き換えはしない。
import { readZip } from '../../ownd-backup/src/zip.js';
import { readOffice } from '../../vbs-check/src/vba.js';

export const KINDS = {
  link: { label: '別のブックへの参照', fix: '「データ」タブの「ブックのリンク」（版により「リンクの編集」）で、リンク元を変える' },
  hyper: { label: 'ハイパーリンク', fix: 'セルや図形を右クリックし、「ハイパーリンクの編集」で直す' },
  query: { label: 'Power Query', fix: '「データの取得」の「データ ソースの設定」で、ソースを変える' },
  conn: { label: 'データの接続', fix: '「データ」タブの「クエリと接続」で、接続のプロパティを直す' },
  name: { label: '名前の定義', fix: '「数式」タブの「名前の管理」で直す' },
  formula: { label: '数式の中の文字', fix: 'セルの数式を直す。置換（Ctrl+H）も使える' },
  cell: { label: 'セルの文字', fix: 'マクロや数式が読んでいないかを見てから直す' },
  macro: { label: 'マクロ', fix: 'VBAの編集画面（Alt+F11）で、その行を直す' },
  ref: { label: 'マクロの参照設定', fix: 'VBAの編集画面の「ツール」の「参照設定」で、選び直す' },
  other: { label: '図・ピボットなど', fix: '元になっているファイルを選び直す' },
};
const ENTITY = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const unescape = (s) => s.replace(/&(?:#x([0-9a-f]+)|#(\d+)|(\w+));/gi, (m, h, d, n) => (h ? String.fromCodePoint(parseInt(h, 16)) : d ? String.fromCodePoint(+d) : ENTITY[n] ?? m));
const attrs = (s) => Object.fromEntries([...s.matchAll(/([\w:]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)].map((m) => [m[1], unescape(m[2] ?? m[3])]));
/** 接続文字列のパスワードは、画面にもCSVにも出さない */
export const mask = (s) => s.replace(/\b(password|pwd)(\s*=\s*)[^;"]*/gi, '$1$2****');

/** リンク先の書き方をそろえる。file:///Z:\a や file://server/a も、ふつうのパスにする */
export function toPath(target) {
  const m = /^file:(\/*)(.*)$/i.exec(target);
  if (!m) return target;
  let s = m[2];
  try { s = decodeURIComponent(s); } catch { /* % を含むただの文字 */ }
  s = s.replace(/\//g, '\\');
  return /^([a-z]:|\\\\)/i.test(s) ? s : '\\\\' + s.replace(/^\\+/, '');
}
/** 文字の中の場所を返す。[{ root, path }]。同じサーバー・ドライブは最初の1つだけ */
export function findPaths(text) {
  const out = [];
  for (const m of text.matchAll(/(?<!\\|https?:)\\\\([^\\/:*?"<>|\s[\]'.;,&][^\\/:*?"<>|\s[\]';,&]*)(?=\\|["']|$)[^"<>|*?;\r\n]*|(?<![A-Za-z0-9])([A-Za-z]):\\[^"<>|*?;\r\n]*/g)) {
    const root = m[1] ? '\\\\' + m[1].toLowerCase() : m[2].toUpperCase() + ':';
    if (!out.some((x) => x.root === root)) out.push({ root, path: m[0].trim() });
  }
  return out;
}

const noStrings = (f) => f.replace(/"(?:[^"]|"")*"/g, '""');
/** 数式が使っている別ブックの番号。表の列名 表1[2024] は数えない */
export const linkNumbers = (f) => [...new Set([...noStrings(f).matchAll(/(?<![\w\]\u3040-\uffff])\[(\d+)\]/g)].map((m) => +m[1]))];

const resolve = (base, target) => {
  if (target.startsWith('/')) return target.slice(1);
  const at = base.split('/').slice(0, -1);
  for (const x of target.split('/')) if (x === '..') at.pop(); else if (x !== '.') at.push(x);
  return at.join('/');
};

/** DataMashup の中の zip から、Power Query の式を取り出す */
async function readQueries(bytes) {
  const head = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le' : bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be' : 'utf-8';
  const m = /<(?:\w+:)?DataMashup\b[^>]*>([^<]+)</.exec(new TextDecoder(head).decode(bytes));
  if (!m) return [];
  const b = Uint8Array.from(atob(m[1].replace(/\s/g, '')), (c) => c.charCodeAt(0));
  const size = new DataView(b.buffer).getUint32(4, true);
  const files = await readZip(b.slice(8, 8 + size).buffer, (n) => /\.m$/i.test(n));
  return files.map((f) => new TextDecoder().decode(f.bytes));
}

/** zip 形式のブック（xlsx・xlsm・xlsb など） */
async function scanBook(buffer) {
  const files = new Map((await readZip(buffer, (n) => /\.(xml|rels)$/i.test(n) && !/^(docProps|xl\/(theme|styles|calcChain))/i.test(n))).map((f) => [f.name.replace(/^\//, ''), f.bytes]));
  const text = (n) => (files.has(n) ? new TextDecoder().decode(files.get(n)) : '');
  const rels = new Map(), parents = new Map();
  for (const n of files.keys()) {
    const m = /^(.*?)_rels\/([^/]+)\.rels$/.exec(n);
    if (!m) continue;
    const owner = m[1] + m[2], list = [...text(n).matchAll(/<(?:\w+:)?Relationship\s([^>]*)>/g)].map((x) => attrs(x[1]));
    rels.set(owner, list);
    for (const r of list) if (r.TargetMode !== 'External' && r.Target) { const t = resolve(owner, r.Target); parents.set(t, [...(parents.get(t) || []), owner]); }
  }
  const book = text('xl/workbook.xml'), sheetNames = new Map();
  const bookRels = new Map((rels.get('xl/workbook.xml') || []).map((r) => [r.Id, resolve('xl/workbook.xml', r.Target || '')]));
  for (const m of book.matchAll(/<(?:\w+:)?sheet\s([^>]*)>/g)) { const a = attrs(m[1]); sheetNames.set(bookRels.get(a['r:id']) ?? '', a.name); }
  /** 図やグラフから、置いてあるシートまでさかのぼる */
  const sheetOf = (part) => {
    const seen = new Set(), todo = [part];
    while (todo.length) { const p = todo.shift(); if (seen.has(p)) continue; seen.add(p); if (sheetNames.has(p)) return sheetNames.get(p); todo.push(...(parents.get(p) || [])); }
    return '';
  };

  const hits = [], groups = new Map();
  const add = (kind, where, text, paths = findPaths(text)) => { for (const p of paths) hits.push({ kind, where, text: mask(text), path: mask(p.path), root: p.root }); };
  // 同じシートの同じ中身は、最初のセルと数にまとめる
  const group = (kind, sheet, ref, text) => { const k = JSON.stringify([kind, sheet, text]), g = groups.get(k); if (g) g.n++; else groups.set(k, { kind, sheet, ref, text, n: 1 }); };
  const uses = new Map();
  const use = (formula, place, n = 1) => { for (const i of linkNumbers(formula)) { const u = uses.get(i) || { places: new Map() }; u.places.set(place.area, { first: u.places.get(place.area)?.first ?? place.first, n: (u.places.get(place.area)?.n || 0) + n }); uses.set(i, u); } };

  const shared = [...text('xl/sharedStrings.xml').matchAll(/<(?:\w+:)?si\b[^>]*?(?:\/>|>([\s\S]*?)<\/(?:\w+:)?si>)/g)].map((m) => {
    if (!m[1] || !/[:\\]/.test(m[1])) return '';
    const s = [...m[1].replace(/<(?:\w+:)?rPh\b[\s\S]*?<\/(?:\w+:)?rPh>/g, '').matchAll(/<(?:\w+:)?t\b[^>]*>([^<]*)</g)].map((t) => unescape(t[1])).join('');
    return findPaths(s).length ? s : '';
  });
  for (const [part, sheet] of sheetNames) {
    const xml = text(part), sharedFormula = new Map();
    if (!xml) continue;
    for (const c of xml.matchAll(/<(?:\w+:)?c\s([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?c>)/g)) {
      if (!c[2]) continue;
      const a = attrs(c[1]), f = /<(?:\w+:)?f\b([^>]*?)(?:\/>|>([^<]*)<)/.exec(c[2]);
      if (f) {
        const fa = attrs(f[1]), own = f[2] ? unescape(f[2]) : '';
        if (fa.t === 'shared' && own) sharedFormula.set(fa.si, own);
        const formula = own || sharedFormula.get(fa.si) || '';
        if (formula.includes('[')) use(formula, { area: `シート「${sheet}」`, first: a.r });
        if (own && /[:\\]/.test(own) && findPaths(own).length) group('formula', sheet, a.r, '=' + own);
      } else if (a.t === 's') { const s = shared[+(/<(?:\w+:)?v>(\d+)</.exec(c[2])?.[1] ?? -1)]; if (s) group('cell', sheet, a.r, s); }
      else if (a.t === 'inlineStr') { const s = [...c[2].matchAll(/<(?:\w+:)?t\b[^>]*>([^<]*)</g)].map((t) => unescape(t[1])).join(''); if (findPaths(s).length) group('cell', sheet, a.r, s); }
    }
    for (const [tag, label] of [['dataValidation', '入力規則'], ['conditionalFormatting', '条件付き書式']]) {
      for (const m of xml.matchAll(new RegExp(`<(?:\\w+:)?${tag}\\b([^>]*[^/])>([\\s\\S]*?)</(?:\\w+:)?${tag}>`, 'g'))) {
        const ref = attrs(m[1]).sqref || /<(?:\w+:)?sqref>([^<]*)</.exec(m[2])?.[1] || '';
        for (const f of m[2].matchAll(/<(?:\w+:)?(?:formula[12]?|f)>([^<]+)</g)) { const s = unescape(f[1]); use(s, { area: `シート「${sheet}」の${label}`, first: ref.split(' ')[0] }); if (findPaths(s).length) group('formula', sheet, `${ref.split(' ')[0]}（${label}）`, s); }
      }
    }
  }
  for (const m of book.matchAll(/<(?:\w+:)?definedName\s([^>]*)>([^<]*)</g)) {
    const a = attrs(m[1]), s = unescape(m[2]), where = `名前「${a.name}」${a.hidden === '1' ? '（隠れている名前）' : ''}`;
    use(s, { area: where, first: '' });
    add('name', where, '=' + s);
  }
  for (const n of files.keys()) if (/^xl\/charts\/[^/]+\.xml$/.test(n)) for (const m of text(n).matchAll(/<(?:\w+:)?f>([^<]*)</g)) use(unescape(m[1]), { area: `シート「${sheetOf(n)}」のグラフ`, first: '' });
  for (const g of groups.values()) add(g.kind, `${g.sheet}!${g.ref}${g.n > 1 ? ` ほか${g.n - 1}か所` : ''}`, g.text);

  // 別ブックの番号は、ブックに書かれた順
  const linkParts = [...book.matchAll(/<(?:\w+:)?externalReference\s([^>]*)>/g)].map((m) => bookRels.get(attrs(m[1])['r:id']));
  for (const [owner, list] of rels) {
    const isLink = /^xl\/externalLinks\//.test(owner), no = linkParts.indexOf(owner) + 1, done = new Set();
    for (const r of list) {
      if (r.TargetMode !== 'External' || !r.Target) continue;
      const path = toPath(r.Target), paths = findPaths(path);
      if (!paths.length || (isLink && done.has(path.toLowerCase()))) continue;
      done.add(path.toLowerCase());
      if (isLink) {
        const places = [...(uses.get(no)?.places || [])].map(([area, p]) => `${area}${p.first ? ` ${p.first}` : ''}${p.n > 1 ? ` ほか${p.n - 1}か所` : ''}`);
        add('link', places.length ? places.join('、') : no && !/\.bin$/.test(owner) ? '使っているセルは見つからず' : '', path, paths);
      } else if (/\/hyperlink$/.test(r.Type || '')) {
        const cells = [...text(owner).matchAll(/<(?:\w+:)?hyperlink\s([^>]*)>/g)].map((m) => attrs(m[1])).filter((a) => a['r:id'] === r.Id).map((a) => a.ref);
        add('hyper', [sheetOf(owner), cells.join('、') || (/drawing/.test(owner) ? '図形' : '')].filter(Boolean).join('!'), path, paths);
      } else add('other', sheetOf(owner) && `シート「${sheetOf(owner)}」`, path, paths);
    }
  }
  for (const m of text('xl/connections.xml').matchAll(/<(?:\w+:)?connection\s([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?connection>)/g)) {
    const roots = new Map(), a = attrs(m[1]);
    for (const v of [...Object.values(a), ...[...(m[2] || '').matchAll(/<[^>]+>/g)].flatMap((t) => Object.values(attrs(t[0])))]) for (const p of findPaths(toPath(v))) if (!roots.has(p.root)) roots.set(p.root, p);
    for (const p of roots.values()) add('conn', `接続「${a.name || ''}」`, p.path, [p]);
  }
  for (const [n, b] of files) if (/^customXml\/item\d+\.xml$/i.test(n)) for (const code of await readQueries(b)) {
    let name = '';
    for (const line of code.split(/\r\n|\r|\n/)) {
      name = /^\s*shared\s+(?:#"((?:[^"]|"")*)"|([^\s=]+))\s*=/.exec(line)?.slice(1).find(Boolean) ?? name;
      if (!/^\s*\/\//.test(line)) add('query', `クエリ「${name}」`, line.trim());
    }
  }
  return hits;
}

/** VBA の1行ずつ。行番号は編集画面と同じ。コメントだけの行は出さない */
export function scanMacro({ modules, refs }) {
  const hits = [];
  for (const r of refs) for (const p of findPaths(r.replace(/^\*\\[A-Z]/, '').split('#').find((x) => /^([a-z]:|\\)\\/i.test(x)) || '')) if (p.root !== 'C:') hits.push({ kind: 'ref', where: '参照設定', text: p.path, ...p });
  for (const m of modules) m.code.split(/\r\n|\r|\n/).filter((l) => !/^Attribute\s+[\w.]+\s*=/i.test(l)).forEach((line, i) => {
    if (/^\s*('|rem\s)/i.test(line)) return;
    for (const p of findPaths(line)) hits.push({ kind: 'macro', where: `${m.name} ${i + 1}行目`, text: mask(line.trim()), path: mask(p.path), root: p.root });
  });
  return hits;
}

/** ファイル1つ。partial は、読めなかった範囲の説明 */
export async function scanFile(buffer) {
  const u = new Uint8Array(buffer, 0, Math.min(2, buffer.byteLength)), zip = u[0] === 0x50 && u[1] === 0x4b;
  const project = await readOffice(buffer);
  const hits = zip ? await scanBook(buffer) : [];
  if (project) hits.push(...scanMacro(project));
  let partial = zip ? '' : '古い形式（.xls など）のため、マクロだけを調べました';
  if (zip && (await readZip(buffer, (n) => /^xl\/workbook\.bin$/i.test(n))).length) partial = '.xlsb のため、セル・数式・名前・接続は調べていません';
  return { hits, partial };
}
