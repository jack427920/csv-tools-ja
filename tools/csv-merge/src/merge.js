// 列の並びや見出しが違う複数の表を1つにまとめる。行は消さず、判断が要る行に理由を付ける。
export const norm = (v) => String(v ?? '').normalize('NFKC').trim().replace(/\s+/g, ' ');
const headKey = (h) => norm(h).toLowerCase().replace(/[\s_\-・()]/g, '');
// 見出しの言い換え。意味が変わりうるもの（単価と販売価格など）は入れない
const ALIASES = [['商品コード', '品番', '商品番号', '商品id', 'sku'], ['商品名', '品名'], ['在庫数', '在庫', '在庫数量', '現在庫'], ['janコード', 'jan', 'バーコード']];
const aliasOf = (k) => ALIASES.findIndex((g) => g.includes(k));

/** 数として読めれば数、読めなければ null。1,000 や ¥1,000 や 1,000円 も数とみなす */
export function toNumber(v) {
  const s = norm(v).replace(/^([-+]?)[¥\\]/, '$1').replace(/円$/, '');
  return /^[-+]?(\d{1,3}(,\d{3})+|\d+)(\.\d+)?$/.test(s) ? Number(s.replace(/,/g, '')) : null;
}
const sameForm = (v) => norm(v).replace(/^([-+]?\d{1,3}(?:,\d{3})+)(\.\d+)?$/, (t) => t.replace(/,/g, ''));

/**
 * tables: [{ name, rows }]（rows の1行目は見出し）
 * 戻り値 columns は結果の列、maps[表][列] は元の列番号（なければ -1）、renamed は見出しが違うのにまとめた列
 */
export function planColumns(tables) {
  const columns = [], keys = [], maps = tables.map(() => []), renamed = [];
  tables.forEach(({ name, rows }, t) => {
    const used = new Set(), head = rows[0] || [];
    const take = (c, src) => { maps[t][c] = src; used.add(c); };
    const add = (label, key, src) => {
      let n = label;
      for (let i = 2; columns.includes(n); i++) n = `${label} (${i})`;
      columns.push(n); keys.push(key); take(columns.length - 1, src);
    };
    const rest = [];
    // 同じ見出しを先に決め、言い換えはその後に当てる
    head.forEach((h, src) => {
      const k = headKey(h);
      if (!k) { if (rows.slice(1).some((r) => norm(r[src]))) rest.push([src, `${name}の${src + 1}列目`, '']); return; }
      const c = keys.findIndex((x, i) => x === k && !used.has(i));
      if (c >= 0) take(c, src); else rest.push([src, norm(h), k]);
    });
    for (const [src, label, k] of rest) {
      const g = k ? aliasOf(k) : -1;
      const c = g < 0 ? -1 : keys.findIndex((x, i) => !used.has(i) && x !== k && aliasOf(x) === g);
      if (c >= 0) { take(c, src); renamed.push({ table: name, from: label, to: columns[c] }); } else add(label, k, src);
    }
  });
  return { columns, renamed, maps: maps.map((m) => columns.map((_, c) => m[c] ?? -1)) };
}

/** どの列にも入れていない元の列（空の列は除く） */
export function unusedColumns(tables, maps) {
  return tables.flatMap(({ name, rows }, t) => (rows[0] || []).flatMap((h, s) =>
    maps[t].includes(s) || !rows.some((r) => norm(r[s])) ? [] : [{ table: name, column: norm(h) || `${s + 1}列目` }]));
}

const BROKEN = /^\d(\.\d+)?E\+\d+$/i;

/** key は照合に使う列番号。-1 なら行全体が同じかだけを見る */
export function mergeTables(tables, columns, maps, key = -1) {
  const rows = [];
  tables.forEach(({ name, rows: src }, t) => src.slice(1).forEach((r, i) =>
    rows.push({ table: name, t, no: i + 1, values: columns.map((_, c) => (maps[t][c] >= 0 ? String(r[maps[t][c]] ?? '') : '')), status: 'そのまま', reasons: [] })));
  const where = (r) => `${r.table}の${r.no}件目`;
  const check = (r, why) => { r.status = '要確認'; r.reasons.push(why); };
  const group = (list, f) => { const m = new Map(); for (const r of list) { const k = f(r); m.has(k) ? m.get(k).push(r) : m.set(k, [r]); } return m; };
  // 照合の列だけは大文字と小文字も区別しない（code と同じ扱い）
  const sig = (r) => JSON.stringify(r.values.map((v, c) => (c === key ? norm(v).toUpperCase() : sameForm(v))));
  const markSame = (list) => {
    const firsts = [];
    for (const g of group(list, sig).values()) {
      firsts.push(g[0]);
      for (const r of g.slice(1)) { r.status = '同じ行'; r.reasons.push(`${where(g[0])}と同じ内容`); }
    }
    return firsts;
  };
  if (key < 0) { markSame(rows); return rows; }

  const label = columns[key], code = (r) => norm(r.values[key]).toUpperCase(), ok = [];
  for (const r of rows) {
    if (!code(r)) check(r, `${label}が空欄`);
    else if (BROKEN.test(code(r))) check(r, `${label}の桁が失われている（Excelの指数表示）`);
    else ok.push(r);
  }
  const byCode = group(ok, code);
  for (const g of byCode.values()) {
    const firsts = markSame(g);
    if (firsts.length < 2) continue;
    // 値どうしが違う列と、片方に値がないだけの列を分ける
    const diff = [], blank = [];
    columns.forEach((name, c) => {
      const vals = new Set(firsts.map((r) => sameForm(r.values[c])));
      if (c === key || vals.size < 2) return;
      (vals.has('') && vals.size === 2 ? blank : diff).push(name);
    });
    const what = [diff.length && `違う列: ${diff.join('、')}`, blank.length && `片方が空欄の列: ${blank.join('、')}`].filter(Boolean).join('。');
    for (const r of firsts) {
      const other = firsts.find((x) => x !== r);
      check(r, `同じ${label}が${firsts.length}通りある。${what}（${where(other)}${firsts.length > 2 ? 'など' : ''}）`);
    }
  }
  const digits = [...byCode.keys()].filter((k) => /^\d+$/.test(k));
  for (const ks of group(digits, (k) => k.replace(/^0+(?=\d)/, '')).values()) {
    if (ks.length > 1) for (const k of ks) for (const r of byCode.get(k)) if (r.status !== '同じ行') check(r, `先頭の0だけが違う${label}がある（${ks.join(' / ')}）`);
  }
  return rows;
}

/** 列の合計。数として読めない値は足さずに数える */
export function sumColumn(rows, c) {
  let sum = 0, bad = 0;
  for (const r of rows) { const n = toNumber(r.values[c]); if (n !== null) sum += n; else if (norm(r.values[c])) bad++; }
  return { sum: Number(sum.toFixed(6)), bad };
}
