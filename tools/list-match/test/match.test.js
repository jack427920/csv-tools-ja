import { test } from 'node:test';
import assert from 'node:assert/strict';
import { matchLists, parseTable, subKey, toCsv, decodeBytes } from '../src/match.js';
const one = (a, b, o) => { const r = matchLists([a], [b], o).results; return r.length === 1 ? r[0] : r; };
const S = { aSub: 1, bSub: 1 };

test('表記ゆれは一致', () => {
  for (const [a, b] of [['山田 太郎', '山田太郎'], ['㈱ミナト商店', '株式会社ミナト商店'], ['ﾔﾏﾀﾞ', 'ヤマダ'], ['ＡＢＣ株式会社', 'ABC（株）']]) assert.equal(one([a], [b]).status, '一致', a);
});
test('法人格が違う・片方だけは要確認', () => {
  assert.match(one(['株式会社サトウ'], ['有限会社サトウ']).reason, /法人格が違う/);
  assert.match(one(['株式会社サトウ'], ['サトウ']).reason, /片方だけ/);
  assert.equal(one(['株式会社サトウ', '03-1'], ['サトウ', '03-1'], S).status, '一致');
});
test('同姓同名で電話が違えば要確認、空欄でも確定しない', () => {
  assert.equal(one(['佐藤 花子', '090-1111-1111'], ['佐藤花子', '090-2222-2222'], S).status, '要確認');
  assert.equal(one(['佐藤 花子', '090-1111-1111'], ['佐藤花子', ''], S).status, '要確認');
});
test('電話の0落ちと +81 はそろえる', () => {
  assert.equal(subKey('090-1234-5678'), subKey('9012345678'));
  assert.equal(subKey('+81 90-1234-5678'), subKey('０９０１２３４５６７８'));
  assert.notEqual(subKey('A-01'), subKey('A-10'));
});
test('同じ名前が複数あるときは、確認用の列で決まるものだけ確定', () => {
  const r = matchLists([['鈴木一郎', '1'], ['鈴木一郎', '2']], [['鈴木一郎', '2'], ['鈴木一郎', '9']], S);
  assert.deepEqual(r.count, { 一致: 1, 要確認: 1, Aだけ: 0, Bだけ: 0 });
  assert.equal(matchLists([['鈴木一郎']], [['鈴木一郎'], ['鈴木 一郎']]).count.一致, 0);
});
test('異体字・似た名前・名前違いは要確認', () => {
  assert.match(one(['髙橋一郎'], ['高橋一郎']).reason, /異体字/);
  assert.match(one(['髙橋一郎', '5'], ['高橋一郎', '5'], S).reason, /異体字/);
  assert.match(one(['ミナト商事東京'], ['ミナト商事東京店']).reason, /似ている/);
  assert.match(one(['田中花子', '55'], ['山本花子', '55'], S).reason, /名前が違う/);
});
test('PRINCE と PRE は別', () => assert.equal(one(['PRINCE'], ['PRE']).length, 2));
test('でたらめなデータでも、どの行も1回だけ出る', () => {
  let s = 7; const rnd = (n) => (s = (s * 48271) % 2147483647) % n;
  const names = ['山田太郎', '山田 太郎', '髙橋', '高橋', '㈱サトウ', '(有)サトウ', 'サトウ', '', 'ＡＢＣ', 'abc', '山田太朗'];
  const mk = () => Array.from({ length: rnd(40) }, () => [names[rnd(names.length)], ['', '1', '02', '2'][rnd(4)]]);
  for (let t = 0; t < 500; t++) {
    const a = mk(), b = mk(), { results } = matchLists(a, b, t % 2 ? S : {});
    assert.deepEqual(results.filter((r) => r.a !== null).map((r) => r.a).sort((x, y) => x - y), a.map((_, i) => i));
    assert.deepEqual(results.filter((r) => r.b !== null).map((r) => r.b).sort((x, y) => x - y), b.map((_, i) => i));
  }
});
test('CSV とタブ区切り、引用符、改行入りのセル', () => {
  assert.deepEqual(parseTable('a,b\r\n"x,""y""","1\n2"\r\n\r\nz'), [['a', 'b'], ['x,"y"', '1\n2'], ['z', '']]);
  assert.deepEqual(parseTable('a\tb\n1,000\t2'), [['a', 'b'], ['1,000', '2']]);
});
test('Shift_JIS を読む', () => assert.equal(decodeBytes(new Uint8Array([0x8e, 0x52, 0x93, 0x63])), '山田'));
test('書き出しで数式を止める。電話番号とマイナスはそのまま', () => {
  assert.equal(toCsv([['=1+1', '+81 90-1', '-5', '-A1', 'a"b']]), "\uFEFF'=1+1,+81 90-1,-5,'-A1,\"a\"\"b\"\r\n");
});
test('5,000行どうしが10秒以内', () => {
  const k = '山田佐藤鈴木高橋伊藤渡辺中村小林加藤吉田太郎花子一二三美咲健翔陽葵'; let s = 3; const c = () => k[(s = (s * 48271) % 2147483647) % k.length];
  const mk = () => Array.from({ length: 5000 }, () => [c() + c() + c() + c()]);
  const t = Date.now(); matchLists(mk(), mk()); const ms = Date.now() - t;
  console.log(ms + 'ms'); assert.ok(ms < 10000);
});
