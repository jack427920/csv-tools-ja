// 2つの一覧の突き合わせ。名前の正規化と類似度は nayose.js を使う。
import { nameKey, normalizeDisplay, similarity } from '../../../nayose-mcp/src/nayose.js';

// 異体字は「同じ」と決めつけず、要確認に回すためだけに使う
const VARIANTS = { '髙': '高', '﨑': '崎', '嵜': '崎', '濵': '浜', '濱': '浜', '邊': '辺', '邉': '辺', '齋': '斎', '齊': '斉', '澤': '沢', '廣': '広', '櫻': '桜', '國': '国', '嶋': '島', '嶌': '島', '𠮷': '吉', '眞': '真', '惠': '恵', '榮': '栄' };
const foldVariants = (s) => [...s].map((c) => VARIANTS[c] || c).join('').replace(/斉/g, '斎');

/** 法人格を種類にそろえる。種類が分からないものは null */
function entityKind(entity) {
  if (!entity) return null;
  if (/株|カブシキ|^カ$/.test(entity)) return '株式会社';
  if (/有限|\(有\)|ユウゲン|^ユ$/.test(entity)) return '有限会社';
  if (/合同|\(同\)|ゴウドウ|^ド$/.test(entity)) return '合同会社';
  return /^[A-Z.,]+$/.test(entity) ? null : entity;
}

/** 電話番号・会員番号などの照合用。先頭の0落ちと +81 をそろえる */
export function subKey(v) {
  let s = normalizeDisplay(v);
  if (!s) return '';
  if (s.includes('@')) return s.replace(/\s/g, '');
  s = s.replace(/^\+81/, '').replace(/[\s\-‐−–—ー()・.]/g, '');
  return /^\d+$/.test(s) ? s.replace(/^0+(?=\d)/, '') : s;
}

function prepare(rows, nameCol, subCol) {
  return rows.map((row, i) => {
    const raw = String(row[nameCol] ?? '').trim();
    const { key, entity } = nameKey(raw);
    return { i, raw, key, vkey: foldVariants(key), kind: entityKind(entity), hasEntity: !!entity, sub: subCol >= 0 ? subKey(row[subCol]) : '' };
  });
}

/** 名前のキーが同じ1組について、確定できない理由を返す。なければ空 */
function doubts(a, b, useSub) {
  const out = [];
  if (a.kind && b.kind && a.kind !== b.kind) out.push(`法人格が違う（${a.kind} / ${b.kind}）`);
  const subSame = useSub && a.sub && a.sub === b.sub;
  if (a.hasEntity !== b.hasEntity && !subSame) out.push('片方だけ法人格がある');
  if (useSub && !subSame) out.push(!a.sub || !b.sub ? '確認用の列が空欄' : '確認用の列が違う');
  return out;
}

const groupBy = (list, f) => {
  const m = new Map();
  for (const x of list) { const k = f(x); if (k) (m.get(k) || m.set(k, []).get(k)).push(x); }
  return m;
};
const grams = (s) => { const c = [...s]; return c.length < 2 ? c : c.slice(1).map((x, i) => c[i] + x); };

/**
 * aRows / bRows は見出しを除いた2次元配列。
 * 戻り値の results には、A と B のどの行も必ず1回だけ現れる。
 */
export function matchLists(aRows, bRows, { aName = 0, bName = 0, aSub = -1, bSub = -1, threshold = 0.75 } = {}) {
  const useSub = aSub >= 0 && bSub >= 0;
  const A = prepare(aRows, aName, useSub ? aSub : -1), B = prepare(bRows, bName, useSub ? bSub : -1);
  const results = [], doneA = new Set(), doneB = new Set();
  const put = (status, a, b, reason = '') => {
    results.push({ status, reason, a: a ? a.i : null, b: b ? b.i : null });
    if (a) doneA.add(a.i);
    if (b) doneB.add(b.i);
  };
  const restA = () => A.filter((x) => !doneA.has(x.i));
  const restB = () => B.filter((x) => !doneB.has(x.i));

  for (const a of A) if (!a.key) put('要確認', a, null, '名前が空欄');
  for (const b of B) if (!b.key) put('要確認', null, b, '名前が空欄');

  // 1. 名前のキーが同じもの
  const byB = groupBy(restB(), (x) => x.key);
  for (const [key, as] of groupBy(restA(), (x) => x.key)) {
    const bs = byB.get(key);
    if (!bs) continue;
    if (as.length === 1 && bs.length === 1) {
      const d = doubts(as[0], bs[0], useSub);
      put(d.length ? '要確認' : '一致', as[0], bs[0], d.join('、'));
      continue;
    }
    // 同じ名前が複数。確認用の列で1対1に決まるものだけ確定する
    if (useSub) for (const a of as) {
      const hit = bs.filter((b) => a.sub && b.sub === a.sub);
      if (hit.length === 1 && as.filter((x) => x.sub === a.sub).length === 1 && !doubts(a, hit[0], true).length) put('一致', a, hit[0]);
    }
    const ra = as.filter((x) => !doneA.has(x.i)), rb = bs.filter((x) => !doneB.has(x.i));
    const why = `同じ名前が複数ある（A ${as.length}行 / B ${bs.length}行）`;
    for (let n = 0; n < Math.max(ra.length, rb.length); n++) put('要確認', ra[n], rb[n], why);
  }

  // 2. 確認用の列は同じだが、名前が違うもの（改姓・社名変更・入力ミス）
  if (useSub) {
    const bySub = groupBy(restB(), (x) => x.sub);
    for (const [k, as] of groupBy(restA(), (x) => x.sub)) {
      const bs = bySub.get(k);
      if (bs && as.length === 1 && bs.length === 1) put('要確認', as[0], bs[0], as[0].vkey === bs[0].vkey ? '異体字の違い（髙と高など）' : '確認用の列は同じだが、名前が違う');
    }
  }

  // 3. 異体字だけが違うもの、名前が似ているもの。近い組から順に1対1で並べる
  const lb = restB(), index = new Map();
  lb.forEach((b, n) => new Set(grams(b.vkey)).forEach((g) => (index.get(g) || index.set(g, []).get(g)).push(n)));
  const pairs = [];
  for (const a of restA()) {
    const near = new Set();
    for (const g of new Set(grams(a.vkey))) for (const n of index.get(g) || []) near.add(n);
    for (const n of near) {
      const score = similarity(a.vkey, lb[n].vkey);
      if (score >= threshold) pairs.push({ a, b: lb[n], score });
    }
  }
  pairs.sort((x, y) => y.score - x.score || x.a.i - y.a.i || x.b.i - y.b.i);
  for (const { a, b, score } of pairs) {
    if (doneA.has(a.i) || doneB.has(b.i)) continue;
    put('要確認', a, b, score === 1 ? '異体字の違い（髙と高など）' : `名前が似ている（${Math.round(score * 100)}%）`);
  }

  for (const a of restA()) put('Aだけ', a, null);
  for (const b of restB()) put('Bだけ', null, b);

  results.sort((x, y) => (x.a ?? Infinity) - (y.a ?? Infinity) || (x.b ?? 0) - (y.b ?? 0));
  const count = { 一致: 0, 要確認: 0, Aだけ: 0, Bだけ: 0 };
  for (const r of results) count[r.status]++;
  return { results, count, rowsA: results.filter((r) => r.a !== null).length, rowsB: results.filter((r) => r.b !== null).length };
}

/** CSV とタブ区切り（Excel からの貼り付け）を読む。1行目にタブがあればタブ区切りとみなす */
export function parseTable(text) {
  const s = String(text).replace(/^\uFEFF/, '');
  const sep = s.split(/\r?\n/, 1)[0].includes('\t') ? '\t' : ',';
  const rows = [];
  let row = [], cell = '', q = false;
  const endRow = () => { row.push(cell); cell = ''; if (row.some((x) => x.trim())) rows.push(row); row = []; };
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) { if (c !== '"') cell += c; else if (s[i + 1] === '"') { cell += '"'; i++; } else q = false; }
    else if (c === '"' && cell === '') q = true;
    else if (c === sep) { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && s[i + 1] === '\n') i++; endRow(); }
    else cell += c;
  }
  endRow();
  const width = rows.reduce((w, r) => Math.max(w, r.length), 0);
  return rows.map((r) => [...r, ...Array(width - r.length).fill('')]);
}

/** UTF-8 として読めなければ Shift_JIS（Excel の CSV）として読む */
export function decodeBytes(buf) {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch { return new TextDecoder('shift_jis').decode(buf); }
}

/** Excel で開くための CSV。数式として動く文字で始まる値は、先頭に ' を付けて止める */
export function toCsv(rows) {
  const cell = (v) => {
    let t = String(v ?? '');
    if (/^[=@\t\r]/.test(t) || (/^[+-]/.test(t) && !/^[+-][\d\s().-]*$/.test(t))) t = "'" + t;
    return /[",\r\n]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t;
  };
  return '\uFEFF' + rows.map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';
}
