import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planColumns, mergeTables, unusedColumns, sumColumn, toNumber } from '../src/merge.js';
const T = (...list) => list.map((rows, i) => ({ name: 'ABC'[i], rows }));
const go = (tables, key = 0) => { const p = planColumns(tables); return { ...p, rows: mergeTables(tables, p.columns, p.maps, key) }; };

test('列の順番が違っても見出しでそろえる', () => {
  const r = go(T([['コード', '数'], ['a', '1']], [['数', 'コード', '備考'], ['2', 'b', 'x']]));
  assert.deepEqual(r.columns, ['コード', '数', '備考']);
  assert.deepEqual(r.rows.map((x) => x.values), [['a', '1', ''], ['b', '2', 'x']]);
});
test('見出しの言い換えはまとめて知らせる。同じ見出しを優先する', () => {
  const p = planColumns(T([['商品コード', '在庫数']], [['品番', '在庫']]));
  assert.deepEqual(p.columns, ['商品コード', '在庫数']);
  assert.equal(p.renamed.length, 2);
  const q = planColumns(T([['商品コード']], [['品番', '商品コード']]));
  assert.deepEqual(q.columns, ['商品コード', '品番']);
  assert.deepEqual(q.maps[1], [1, 0]);
});
test('同じ見出しが2つある表、見出しが空の列も落とさない', () => {
  const t = T([['備考', '備考', '', ''], ['x', 'y', 'z', '']]), p = planColumns(t);
  assert.deepEqual(p.columns, ['備考', '備考 (2)', 'Aの3列目']);
  assert.deepEqual(unusedColumns(t, p.maps), []);
  assert.deepEqual(unusedColumns(t, [[0, -1, 2]]), [{ table: 'A', column: '備考' }]);
});
test('同じ内容の行。1,000 と 1000、全角と半角は同じとみなす', () => {
  const r = go(T([['コード', '数'], ['a1', '1,000']], [['コード', '数'], ['Ａ１', '1000']])).rows;
  assert.deepEqual(r.map((x) => x.status), ['そのまま', '同じ行']);
});
test('同じコードが複数通りあるときは、違う列の名前が必ず入る', () => {
  const r = go(T([['コード', '名前'], ['a1', 'x'], ['A1', 'x'], ['A1', 'X']])).rows;
  assert.deepEqual(r.map((x) => x.status), ['要確認', '同じ行', '要確認']);
  assert.match(r[0].reasons[0], /違う列: 名前/);
});
test('同じコードで値が違えば両方とも要確認', () => {
  const r = go(T([['コード', '数'], ['a', '1'], ['a', '1']], [['コード', '数'], ['a', '2']])).rows;
  assert.deepEqual(r.map((x) => x.status), ['要確認', '同じ行', '要確認']);
  assert.match(r[0].reasons[0], /違う列: 数（Bの1件目）/);
});
test('片方の表にない列は、違う列と分けて出す', () => {
  const r = go(T([['コード', '数'], ['a', '1'], ['b', '1']], [['コード', '数', '棚'], ['a', '2', 'x'], ['b', '1', 'y']])).rows;
  assert.match(r[0].reasons[0], /違う列: 数。片方が空欄の列: 棚/);
  assert.match(r[1].reasons[0], /通りある。片方が空欄の列: 棚/);
});
test('0落ち・桁落ち・空欄は確定しない', () => {
  const r = go(T([['JAN', '数'], ['0123', '1'], ['123', '1'], ['4.90123E+12', '1'], ['4.90123E+12', '1'], ['', '1'], ['', '1']])).rows;
  assert.ok(r.every((x) => x.status === '要確認'));
  assert.match(r[0].reasons[0], /先頭の0/); assert.match(r[3].reasons[0], /桁が失われ/); assert.match(r[5].reasons[0], /空欄/);
});
test('照合の列なしなら、行全体が同じものだけ', () => {
  assert.deepEqual(go(T([['a', 'b'], ['1', '2'], ['1', '3'], ['1', '2']]), -1).rows.map((x) => x.status), ['そのまま', 'そのまま', '同じ行']);
});
test('数の読み取りと合計', () => {
  assert.deepEqual(['1,000', '¥1,200', '300円', '-5', '1.5', '１２', '1,00', 'なし', ''].map(toNumber), [1000, 1200, 300, -5, 1.5, 12, null, null, null]);
  assert.deepEqual(sumColumn([['0.1'], ['0.2'], ['欠品'], ['']].map((values) => ({ values })), 0), { sum: 0.3, bad: 1 });
});
test('でたらめな表でも、行と値が減らない', () => {
  let s = 11; const rnd = (n) => (s = (s * 48271) % 2147483647) % n;
  const heads = ['商品コード', '品番', '在庫数', '在庫', '備考', '', '商品名'], vals = ['', '1', '01', 'a', 'Ａ', '1,000', '1000', '1E+5'];
  for (let n = 0; n < 500; n++) {
    const tables = T(...Array.from({ length: 1 + rnd(3) }, () => { const w = 1 + rnd(5); return [Array.from({ length: w }, () => heads[rnd(7)]), ...Array.from({ length: rnd(15) }, () => Array.from({ length: w }, () => vals[rnd(8)]))]; }));
    const r = go(tables, rnd(2) - 1), src = tables.flatMap((t) => t.rows.slice(1));
    assert.equal(r.rows.length, src.length);
    r.rows.forEach((x, i) => assert.deepEqual(x.values.filter(Boolean).sort(), src[i].filter(Boolean).sort()));
    assert.ok(r.rows.every((x) => (x.status === 'そのまま') === !x.reasons.length));
  }
});
test('3万行が5秒以内', () => {
  const mk = (n) => [['コード', '数'], ...Array.from({ length: 10000 }, (_, i) => [String(i * n), String(i)])];
  const t = Date.now(); go(T(mk(1), mk(2), mk(3))); assert.ok(Date.now() - t < 5000);
});
