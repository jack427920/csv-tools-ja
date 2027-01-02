import test from 'node:test';
import assert from 'node:assert/strict';
import { scanHidden, ranges, colNo, colName } from '../src/hidden.js';
import { ZipWriter } from '../../ownd-backup/src/zip.js';

const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const rels = (...list) => `<Relationships>${list.map(([id, type, target, ext]) => `<Relationship Id="${id}" Type="${R}/${type}" Target="${target}"${ext ? ' TargetMode="External"' : ''}/>`).join('')}</Relationships>`;
const sheet = (rows, before = '') => `<worksheet>${before}<sheetData>${rows}</sheetData></worksheet>`;
const str = (r, s) => `<c r="${r}" t="inlineStr"><is><t>${s}</t></is></c>`;
async function book(parts = {}, state = '', more = []) {
  const z = new ZipWriter();
  const all = {
    'xl/workbook.xml': `<workbook><sheets><sheet name="一覧" sheetId="1" r:id="rId1"/><sheet name="旧 &amp; 名簿" sheetId="2"${state && ` state="${state}"`} r:id="rId2"/></sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': rels(['rId1', 'worksheet', 'worksheets/sheet1.xml'], ['rId2', 'worksheet', '/xl/worksheets/sheet2.xml'], ...more),
    'xl/worksheets/sheet1.xml': sheet(''), 'xl/worksheets/sheet2.xml': sheet(''), ...parts };
  for (const [n, t] of Object.entries(all)) z.add(n, t);
  return scanHidden(await z.finish().arrayBuffer());
}
const pick = (hits) => hits.map((h) => [h.kind, h.where, h.count, h.text]);

test('何も隠れていなければ0件', async () => {
  assert.deepEqual(await book({ 'xl/worksheets/sheet1.xml': sheet(`<row r="1">${str('A1', '見出し')}</row>`) }), []);
});
test('非表示のシートと、「再表示」に出ないシートを分ける', async () => {
  const parts = { 'xl/sharedStrings.xml': '<sst><si/><si><r><t>見本</t></r><r><t xml:space="preserve"> 太郎</t></r><rPh sb="0" eb="1"><t>ミホン</t></rPh></si></sst>',
    'xl/worksheets/sheet2.xml': sheet('<row r="1"><c r="A1" t="s"><v>1</v></c><c r="B1"><v>12</v></c><c r="C1" s="3"/></row>') };
  assert.deepEqual(pick(await book(parts, 'hidden')), [['sheet', 'シート「旧 & 名簿」', '2セル', '見本 太郎']]);
  assert.equal((await book(parts, 'veryHidden'))[0].kind, 'deep');
  assert.equal((await book({}, 'hidden'))[0].count, 'セルの中身なし');
});
test('非表示の行と列は、中身があるときだけ出す', async () => {
  const cols = '<cols><col min="3" max="4" width="0" hidden="1" customWidth="1"/><col min="10" max="16384" hidden="1"/></cols>';
  const rows = `<row r="1">${str('A1', '氏名')}${str('C1', '電話')}</row><row r="2" hidden="1">${str('A2', '架空 花子')}${str('C2', '000')}</row><row r="5" hidden="true"/><row r="6">${str('D6', 'x')}</row>`;
  assert.deepEqual(pick(await book({ 'xl/worksheets/sheet1.xml': sheet(rows, cols) })), [['row', 'シート「一覧」 2行目', '2セル', '架空 花子'], ['col', 'シート「一覧」 C〜D列', '2セル', '電話 / x']]);
});
test('ピボットの控えは、元のシートがなくても見つける', async () => {
  const more = [['rId5', 'pivotCacheDefinition', 'pivotCache/pivotCacheDefinition1.xml']];
  const parts = { 'xl/pivotCache/pivotCacheDefinition1.xml': '<pivotCacheDefinition r:id="rId1" recordCount="2"><cacheSource type="worksheet"><worksheetSource ref="A1:B3" sheet="顧客"/></cacheSource><cacheFields><cacheField name="氏名"><sharedItems><s v="架空 一郎"/><s v="架空 二郎"/></sharedItems></cacheField><cacheField name="金額"><sharedItems/></cacheField></cacheFields></pivotCacheDefinition>',
    'xl/pivotCache/_rels/pivotCacheDefinition1.xml.rels': rels(['rId1', 'pivotCacheRecords', 'pivotCacheRecords1.xml']),
    'xl/pivotCache/pivotCacheRecords1.xml': '<pivotCacheRecords><r><x v="0"/><n v="1"/></r><r><x v="1"/><n v="2"/></r></pivotCacheRecords>' };
  assert.deepEqual(pick(await book(parts, '', more)), [['pivot', '元は「顧客」 A1:B3', '2行・2項目', '氏名 / 金額 / 架空 一郎 / 架空 二郎']]);
  const direct = { ...parts, 'xl/pivotCache/pivotCacheRecords1.xml': '<pivotCacheRecords><r><s v="架空 三郎"/><n v="1"/></r></pivotCacheRecords>' };
  assert.match((await book(direct, '', more))[0].text, /架空 三郎/);
  delete parts['xl/pivotCache/pivotCacheRecords1.xml'];
  assert.match((await book(parts, '', more))[0].count, /項目の値だけ/);
});
test('別のブックの値の控えとデータモデル', async () => {
  const hits = await book({ 'xl/externalLinks/externalLink1.xml': '<externalLink><externalBook><sheetDataSet><sheetData sheetId="0"><row r="1"><cell r="A1" t="str"><v>架空商店</v></cell><cell r="B1"/></row></sheetData></sheetDataSet></externalBook></externalLink>',
    'xl/externalLinks/_rels/externalLink1.xml.rels': rels(['rId1', 'externalLinkPath', 'file:///C:\\a\\%E5%8D%98%E4%BE%A1.xlsx', 1]), 'xl/model/item.data': 'x' }, '', [['rId6', 'externalLink', 'externalLinks/externalLink1.xml']]);
  assert.deepEqual(pick(hits), [['link', '元は「単価.xlsx」', '1セル', '架空商店'], ['model', 'ブック全体', '中身は読めません', '']]);
});
test('コメントは、会話形式の写しを二重に数えない', async () => {
  const hits = await book({ 'xl/worksheets/_rels/sheet1.xml.rels': rels(['rId1', 'comments', '../comments1.xml'], ['rId2', 'threadedComment', '../threadedComments/threadedComment1.xml']),
    'xl/comments1.xml': '<comments><commentList><comment ref="A1"><text><t>[Threaded comment] x</t></text></comment><comment ref="A2"><text><r><t>要確認</t></r></text></comment></commentList></comments>',
    'xl/threadedComments/threadedComment1.xml': '<ThreadedComments><threadedComment ref="A1"><text>値引き不可</text></threadedComment></ThreadedComments>' });
  assert.deepEqual(pick(hits), [['note', 'シート「一覧」', '1件', '要確認'], ['note', 'シート「一覧」', '1件', '値引き不可']]);
});
test('ファイルに残る名前', async () => {
  const hits = await book({ 'docProps/core.xml': '<cp:coreProperties><dc:creator>架空 太郎</dc:creator><cp:lastModifiedBy></cp:lastModifiedBy></cp:coreProperties>', 'docProps/app.xml': '<Properties><Company>架空商事</Company></Properties>' });
  assert.deepEqual(pick(hits), [['prop', '作成者、会社', '2か所', '架空 太郎 / 架空商事']]);
});
test('読めない形式は、0件にせずエラーにする', async () => {
  await assert.rejects(scanHidden(Uint8Array.from([0xd0, 0xcf, 0x11, 0xe0]).buffer), /古い形式/);
  const z = new ZipWriter(); z.add('xl/workbook.bin', 'x');
  await assert.rejects(scanHidden(await z.finish().arrayBuffer()), /xlsb/);
  const w = new ZipWriter(); w.add('word/document.xml', '<x/>');
  await assert.rejects(scanHidden(await w.finish().arrayBuffer()), /Excelのファイル/);
});
test('番号と列名', () => {
  assert.equal(ranges([5, 2, 3, 3, 9]), '2〜3、5、9');
  assert.equal(ranges([1, 3, 5, 7, 9, 11, 13, 15, 17]), '1、3、5、7、9、11、13、15 ほか1か所');
  for (const [n, s] of [[1, 'A'], [26, 'Z'], [27, 'AA'], [702, 'ZZ'], [16384, 'XFD']]) { assert.equal(colName(n), s); assert.equal(colNo(s + '1'), n); }
});
