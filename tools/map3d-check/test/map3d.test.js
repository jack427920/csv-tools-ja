import test from 'node:test';
import assert from 'node:assert/strict';
import { readTours, readBook, picture } from '../src/map3d.js';
import { ZipWriter } from '../../ownd-backup/src/zip.js';

const PNG = 'iVBORw0KGgoAAAANSUhEUg==';
// Excel 付属の3Dマップの部品が書き出す形（名前と中身は架空）
const state = (tours) => `<?xml version="1.0" encoding="utf-16"?>\r\n<Visualization xmlns:xsd="http://www.w3.org/2001/XMLSchema" xmlns="http://microsoft.data.visualization.Client.Excel/1.0">\r\n  <Tours>${tours}</Tours>\r\n</Visualization>`;
const TOUR = `<Tour Name="店舗別 &amp; &quot;冬&quot;" Id="{1}" TourId="2" XmlVer="6" MinXmlVer="3"><Description>地図で見る&lt;売上&gt;</Description><Image>${PNG}</Image></Tour>`;
const utf16 = (s) => { const b = new Uint8Array(s.length * 2 + 2); b.set([0xff, 0xfe]); for (let i = 0; i < s.length; i++) { b[i * 2 + 2] = s.charCodeAt(i) & 255; b[i * 2 + 3] = s.charCodeAt(i) >> 8; } return b; };
const book = (files) => { const z = new ZipWriter(); z.add('[Content_Types].xml', '<Types/>'); for (const [n, d] of Object.entries(files)) z.add(n, d); return z.finish().arrayBuffer(); };

test('名前・説明・縮小画像を読む', () => {
  assert.deepEqual(readTours(state(TOUR)), [{ name: '店舗別 & "冬"', description: '地図で見る<売上>', image: `data:image/png;base64,${PNG}` }]);
});
test('複数のツアー、空のツアー、説明なし', () => {
  const t = readTours(state(TOUR + '<Tour Name="a>b" Id="3" /><Tour Name="c"><Description /></Tour>'));
  assert.deepEqual(t.map((x) => [x.name, x.description, x.image !== '']), [['店舗別 & "冬"', '地図で見る<売上>', true], ['a>b', '', false], ['c', '', false]]);
});
test('ツアーを消したブックと、別の customXml は出さない', () => {
  assert.deepEqual(readTours(state('')), []);
  assert.deepEqual(readTours('<x xmlns="http://example.com/"><Tours><Tour Name="旅行"/></Tours></x>'), []);
  assert.deepEqual(readTours('<VisualizationPState xmlns="http://microsoft.data.visualization.Client.Excel.PState/1.0"><rp>a</rp></VisualizationPState>'), []);
});
test('画像でないものは画像として出さない', () => {
  assert.equal(picture('PHN2Zz4='), '');
  assert.equal(picture('iVBORw0KGgo" onerror="x'), '');
});
test('Excel と同じ UTF-16 の customXml と、保存した人・日', async () => {
  const b = await readBook(await book({ 'customXml/item1.xml': '<a/>', 'customXml/item2.xml': utf16(state(TOUR)), 'docProps/core.xml': '<cp:coreProperties xmlns:cp="x" xmlns:dcterms="y"><cp:lastModifiedBy>見本 花子</cp:lastModifiedBy><dcterms:modified xsi:type="dcterms:W3CDTF">2025-04-18T01:02:03Z</dcterms:modified></cp:coreProperties>' }));
  assert.equal(b.tours.length, 1);
  assert.deepEqual([b.tours[0].name, b.by, b.at], ['店舗別 & "冬"', '見本 花子', '2025-04-18T01:02:03Z']);
});
test('3Dマップのないブックは0件', async () => {
  assert.deepEqual(await readBook(await book({ 'xl/workbook.xml': '<workbook/>' })), { tours: [], by: '', at: '' });
});
test('読めないファイルは理由を出す', async () => {
  await assert.rejects(readBook(Uint8Array.from([0xd0, 0xcf, 0x11, 0xe0]).buffer), /暗号化/);
  await assert.rejects(readBook(new TextEncoder().encode('a,b').buffer), /読めません/);
  const z = new ZipWriter(); z.add('写真.txt', 'x');
  await assert.rejects(readBook(await z.finish().arrayBuffer()), /読めません/);
});
