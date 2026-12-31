import test from 'node:test';
import assert from 'node:assert/strict';
import { deflateRawSync } from 'node:zlib';
import { readZip, ZipWriter, crc32 } from '../src/zip.js';
import { parseWxr, plan, imageKey, imagesIn, localBody, linkMap, pageHtml, indexHtml, imagePath, reportCsv, canFetch } from '../src/wxr.js';

const CDN = 'https://cdn.amebaowndme.com/madrid-prd/madrid-web/images/sites/1/';
const item = (o) => `<item><title><![CDATA[${o.title ?? ''}]]></title><link>${o.link ?? ''}</link><wp:post_date><![CDATA[${o.date ?? '2024-01-02 10:00:00'}]]></wp:post_date><wp:post_type><![CDATA[${o.type ?? 'post'}]]></wp:post_type><wp:status><![CDATA[${o.status ?? 'publish'}]]></wp:status>${o.file ? `<wp:attachment_url><![CDATA[${o.file}]]></wp:attachment_url>` : ''}<category domain="category" nicename="a"><![CDATA[お知らせ]]></category><content:encoded><![CDATA[${o.body ?? ''}]]></content:encoded><excerpt:encoded><![CDATA[]]></excerpt:encoded></item>`;
const wxr = (...items) => `<?xml version="1.0"?><rss version="2.0"><channel><title>花と&amp;雑貨</title><link>https://hana.amebaownd.com</link>${items.join('')}</channel></rss>`;

test('記事・ページ・下書きを読み、題名と日付が残る', () => {
  const d = parseWxr(wxr(item({ title: 'A & B', link: 'https://hana.amebaownd.com/posts/1' }), item({ title: '店の紹介', type: 'page', status: 'draft' })));
  assert.equal(d.site.title, '花と&雑貨');
  assert.deepEqual(d.items.map((i) => [i.title, i.type, i.status, i.categories[0]]), [['A & B', 'post', 'publish', 'お知らせ'], ['店の紹介', 'page', 'draft', 'お知らせ']]);
});
test('本文に </item> や <title> の文字があっても、そこで切れない', () => {
  const d = parseWxr(wxr(item({ title: '一', body: '<p></item><title>x</title></p>' }), item({ title: '二' })));
  assert.deepEqual(d.items.map((i) => i.title), ['一', '二']);
  assert.equal(d.items[0].body, '<p></item><title>x</title></p>');
});
test('WordPress用でないファイルは断る', () => { assert.throws(() => parseWxr('TITLE: アメブロ用')); assert.throws(() => parseWxr('<html></html>')); });
test('縮小の指定が違うだけの写真は1枚に数える', () => {
  assert.equal(imageKey(`${CDN}a.jpg?width=800&amp;x=1`), `${CDN}a.jpg`);
  assert.equal(imageKey('//cdn.amebaowndme.com/a.jpg'), 'https://cdn.amebaowndme.com/a.jpg');
  assert.deepEqual(imagesIn(`<img src="${CDN}a.jpg?width=800"><img alt="1 > 0" src='${CDN}a.jpg'><a href="${CDN}b.png">大</a>`), [`${CDN}a.jpg`, `${CDN}b.png`]);
});
test('よその写真は、URLの指定を消さず、取りに行かない', () => {
  assert.equal(imageKey('https://example.com/p?id=3'), 'https://example.com/p?id=3');
  assert.equal(canFetch('https://example.com/p'), false);
  assert.equal(canFetch('https://evilamebaownd.com/p'), false);
  assert.equal(imageKey('javascript:alert(1)'), null);
  assert.equal(imageKey('data:image/png;base64,AA'), null);
});
test('添付だけの写真も集め、同じファイルを2回入れても記事は増えない', () => {
  const d = parseWxr(wxr(item({ title: 'x', body: `<img src="${CDN}a.jpg">` }), item({ type: 'attachment', file: `${CDN}z.jpg` }), item({ type: 'nav_menu_item' })));
  const p = plan([d, d]);
  assert.equal(p.pages.length, 1); assert.deepEqual([...p.images.keys()].sort(), [`${CDN}a.jpg`, `${CDN}z.jpg`]); assert.equal(p.others, 2);
});
test('記事は新しい順、ページは後ろ', () => {
  const p = plan([parseWxr(wxr(item({ title: '旧', date: '2020-01-01 00:00:00' }), item({ title: '頁', type: 'page' }), item({ title: '新', date: '2025-01-01 00:00:00' })))]);
  assert.deepEqual(p.pages.map((x) => x.title), ['新', '旧', '頁']);
});
test('写真と記事どうしのリンクを手元の場所に直す', () => {
  const p = plan([parseWxr(wxr(item({ title: '1', link: 'https://hana.amebaownd.com/posts/1', body: `<a href="https://hana.amebaownd.com/posts/2/">次</a><a href="/posts/2">次</a><img src="${CDN}a.jpg?width=8" onerror="x()"><img src="${CDN}b.jpg">` }), item({ title: '2', link: 'https://hana.amebaownd.com/posts/2' })))]);
  const h = localBody(p.pages.find((x) => x.title === '1').body, new Map([[`${CDN}a.jpg`, 'images/00001.jpg']]), linkMap(p), p.site.link);
  const two = p.pages.find((x) => x.title === '2').path;
  assert.equal(h.split(`href="../${two}"`).length, 3);
  assert.match(h, /<img src="\.\.\/images\/00001\.jpg" alt="">/);
  assert.match(h, /保存できなかった写真/); assert.doesNotMatch(h, /onerror/);
});
test('スクリプトと埋め込みは動かさない', () => {
  const h = localBody('<script>alert(1)</script><style>html{overflow:hidden}</style><p onclick="x()">本文</p><iframe src="https://www.youtube.com/embed/a"></iframe><a href="javascript:x()">z</a>', new Map(), new Map(), '');
  assert.equal(h, '<p>本文</p><p><a href="https://www.youtube.com/embed/a">埋め込み: https://www.youtube.com/embed/a</a></p><a>z</a>');
});
test('題名の記号はページの中で文字として出る', () => {
  const p = plan([parseWxr(wxr(item({ title: '<b>&' })))]);
  assert.match(pageHtml(p.pages[0], p, new Map(), new Map()), /<h1>&lt;b&gt;&amp;<\/h1>/);
  assert.match(indexHtml(p, '2026-12-31'), /&lt;b&gt;&amp;/);
});
test('拡張子は中身の種類で決める', () => {
  assert.equal(imagePath(3, 'image/png', `${CDN}a.jpg`), 'images/00003.png');
  assert.equal(imagePath(3, 'application/octet-stream', `${CDN}a.JPG`), 'images/00003.jpg');
});
test('結果の一覧に、保存できなかった写真と理由が残る', () => {
  const p = plan([parseWxr(wxr(item({ title: '=1+1', body: `<img src="${CDN}a.jpg"><img src="${CDN}b.jpg">` })))]);
  const c = reportCsv(p, new Map([[`${CDN}a.jpg`, { path: 'images/00001.jpg' }], [`${CDN}b.jpg`, { error: '404' }]]));
  assert.equal(c.split('\r\n').length, 4); assert.match(c, /保存できず,.*b\.jpg,,'=1\+1,404/);
});
test('書いた zip を読み戻せる', async () => {
  const z = new ZipWriter(); z.add('ownd/日本語.txt', 'こんにちは'); z.add('b.bin', new Uint8Array([1, 2, 3]));
  const f = await readZip(await z.finish().arrayBuffer());
  assert.deepEqual(f.map((x) => x.name), ['ownd/日本語.txt', 'b.bin']); assert.equal(new TextDecoder().decode(f[0].bytes), 'こんにちは');
});
test('圧縮された zip を読める。壊れていれば知らせる', async () => {
  const z = new ZipWriter(), raw = new TextEncoder().encode('あ'.repeat(500)), c = deflateRawSync(raw); z.add('a.xml', new Uint8Array(c));
  const b = new Uint8Array(await z.finish().arrayBuffer()), v = new DataView(b.buffer), d = 30 + 5 + c.length;
  v.setUint16(d + 10, 8, true); v.setUint32(d + 16, crc32(raw), true);
  assert.equal((await readZip(b.buffer))[0].bytes.length, raw.length);
  v.setUint32(d + 16, 1, true);
  await assert.rejects(readZip(b.buffer), /壊れています/); await assert.rejects(readZip(new ArrayBuffer(30)), /zipとして/);
});
