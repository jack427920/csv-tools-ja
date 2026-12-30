import test from 'node:test';
import assert from 'node:assert/strict';
import { toText, findMarks, scanTable } from '../src/scan.js';
import { parseTable } from '../../list-match/src/match.js';
const kinds = (s) => findMarks(toText(s).text).map((m) => m.kind);

test('税込の金額を、書き方が違っても見つける', () => {
  for (const s of ['税込1,080円', '税込価格：１，０８０円', '1,080円（税込）', '¥1,080 税込', '1080円(消費税込み)', '税込みで1080円', '<b>1,080</b>円<span>（税込）</span>', '￥1,080（税込）'])
    assert.deepEqual(kinds(s), ['税込の金額'], s);
});
test('税率の8%を見つけ、1回だけ数える', () => {
  assert.deepEqual(kinds('消費税8%を含みます'), ['税率8%']);
  assert.deepEqual(kinds('軽減税率（８％）対象商品'), ['税率8%']);
  assert.deepEqual(kinds('軽減税率の対象です'), ['軽減税率の説明']);
  assert.deepEqual(kinds('本体価格×1.08で計算'), ['1.08での計算']);
});
test('税と関係のない8%は分け、別の数は拾わない', () => {
  assert.deepEqual(kinds('今だけ8%OFF'), ['税以外かもしれない8%']);
  assert.deepEqual(kinds('税込価格から8%引き'), ['税以外かもしれない8%']);
  assert.deepEqual(kinds('塩分8%の梅干し'), ['税以外かもしれない8%']);
  for (const s of ['果汁18%', '0.8%', '98%', '長さ1.08m', '税抜1,000円', '1,000円+税', '消費税10%', 'https://example.com/%E3%81%A8%E3%81%8D']) assert.deepEqual(kinds(s), [], s);
});
test('金額が並ぶとき、どの金額が税込かを取り違えない', () => {
  const hit = (s) => findMarks(toText(s).text).map((m) => m.hit);
  assert.deepEqual(hit('1,000円（税込1,080円）'), ['税込1,080円']);
  assert.deepEqual(hit('1,000円 税込1,080円'), ['税込1,080円']);
  assert.deepEqual(hit('540円（税込）・送料880円'), ['540円(税込']);
  assert.deepEqual(hit('540円（税込）、1,080円（税込）'), ['540円(税込', '1,080円(税込']);
  assert.deepEqual(hit('税込3,000円以上で送料無料'), ['税込3,000円']);
  assert.deepEqual(hit('税込み表示です。3個入り'), []);
});
test('送料の税込には注意を付ける', () => {
  assert.match(findMarks('送料は税込880円です')[0].memo, /送料/);
  assert.equal(findMarks('税込880円です')[0].memo, '');
});
test('タグ・画像・文字参照', () => {
  assert.deepEqual(toText('<p>A&nbsp;B</p><img src="a.jpg" alt="税込540円"><style>.a{width:8%}</style>'), { text: 'A B\n税込540円', images: 1 });
  assert.deepEqual(kinds('<p>1,000円</p><p>税込</p>'), []);
  assert.deepEqual(kinds('&yen;1,080&#65288;税込&#65289;'), ['税込の金額']);
});
test('Shopify の形: 種類の行に商品名がなくても、商品は1つと数える', () => {
  const r = scanTable(parseTable('URL handle,Title,Description,Price\nume,梅干し,"<p>税込1,080円</p>\n<p>税込1,080円</p>",1080\nume,,,2160\nmiso,味噌,国産大豆,900'));
  assert.equal(r.products, 2); assert.equal(r.hitProducts, 1); assert.equal(r.marks.length, 2);
  assert.equal(r.marks[0].name, '梅干し'); assert.equal(r.marks[0].column, 'Description'); assert.equal(r.hasDescription, true);
});
test('BASE の形: 種類ごとに同じ説明が入っていても、1回だけ数える', () => {
  const r = scanTable(parseTable('商品ID,商品名,種類ID,種類名,説明,価格\n1,梅干し,11,小,税込540円,540\n1,梅干し,12,大,税込540円,1080'));
  assert.equal(r.marks.length, 1); assert.equal(r.products, 1);
});
test('説明の列がない表が分かる。商品名の中の表記も見つける', () => {
  const r = scanTable(parseTable('商品コード,商品名,価格\n01,お試しセット 税込1000円,1000'));
  assert.equal(r.hasDescription, false); assert.equal(r.marks[0].column, '商品名');
});
