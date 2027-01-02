import test from 'node:test';
import assert from 'node:assert/strict';
import { scanFile, scanMacro, findPaths, toPath, linkNumbers, mask } from '../src/paths.js';
import { ZipWriter } from '../../ownd-backup/src/zip.js';

const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const rels = (...list) => `<Relationships>${list.map(([id, type, target, ext]) => `<Relationship Id="${id}" Type="${R}/${type}" Target="${target}"${ext ? ' TargetMode="External"' : ''}/>`).join('')}</Relationships>`;
async function book(parts) {
  const z = new ZipWriter();
  const all = {
    'xl/workbook.xml': '<workbook><sheets><sheet name="売上 &amp; 表" sheetId="1" r:id="rId1"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels': rels(['rId1', 'worksheet', 'worksheets/sheet1.xml'], ['rId9', 'externalLink', 'externalLinks/externalLink1.xml']),
    'xl/worksheets/sheet1.xml': '<worksheet><sheetData/></worksheet>', ...parts };
  for (const [n, t] of Object.entries(all)) z.add(n, t);
  return (await scanFile(await z.finish().arrayBuffer())).hits;
}
const pick = (hits) => hits.map((h) => [h.kind, h.where, h.path]);
const LINK = { 'xl/externalLinks/_rels/externalLink1.xml.rels': rels(['rId1', 'externalLinkPath', '/共有/a%20b.xlsx', 1], ['rId2', 'externalLinkPath', 'file:///\\\\OLDSV\\共有\\a%20b.xlsx', 1]) };
const WB = (names = '') => `<workbook><sheets><sheet name="S" r:id="rId1"/></sheets><externalReferences><externalReference r:id="rId9"/></externalReferences><definedNames>${names}</definedNames></workbook>`;

test('サーバー名とドライブを見つけ、同じサーバーは大文字小文字を区別しない', () => {
  assert.deepEqual(findPaths('copy \\\\OLDSV\\a\\x.xlsx').map((p) => p.root), ['\\\\oldsv']);
  assert.deepEqual(findPaths('"\\\\192.168.1.5\\共有\\" & "z:\\b"').map((p) => [p.root, p.path]), [['\\\\192.168.1.5', '\\\\192.168.1.5\\共有\\'], ['Z:', 'z:\\b']]);
});
test('場所でないものは拾わない', () => {
  for (const s of ['https://example.com/a', 'http:\\\\x', '比率 1:2', 'Error:\\n', 'a\\b', '\\\\', '\\\\.\\pipe\\x', '\\\\?\\C']) assert.deepEqual(findPaths(s), [], s);
});
test('リンク先の書き方をそろえる', () => {
  assert.equal(toPath('file:///\\\\sv\\a%20b.xlsx'), '\\\\sv\\a b.xlsx');
  assert.equal(toPath('file:///Z:/a/b.xlsx'), 'Z:\\a\\b.xlsx');
  assert.equal(toPath('file://sv/share/b.xlsx'), '\\\\sv\\share\\b.xlsx');
  assert.equal(toPath('file:///Z:\\100%.xlsx'), 'Z:\\100%.xlsx');
});
test('別ブックの番号と、表の列名を分ける', () => {
  assert.deepEqual(linkNumbers("SUM([1]S!A1,'[2]A B'!B1,[1]S!A2)"), [1, 2]);
  assert.deepEqual(linkNumbers('売上表[2024]+Table1[1]&TEXT(A1,"[3]")'), []);
});
test('別ブックへの参照に、使っているセル・名前・入力規則を付ける', async () => {
  const hits = await book({ ...LINK, 'xl/workbook.xml': WB('<definedName name="単価">[1]P!$A$1</definedName>'),
    'xl/worksheets/sheet1.xml': '<worksheet><sheetData><row><c r="B2"><f t="shared" ref="B2:B3" si="0">[1]P!A1</f><v>1</v></c><c r="B3"><f t="shared" si="0"/><v>1</v></c></row></sheetData><dataValidations><dataValidation type="list" sqref="D2 D5"><formula1>[1]P!$A$1:$A$3</formula1></dataValidation></dataValidations></worksheet>' });
  assert.deepEqual(pick(hits), [['link', 'シート「S」 B2 ほか1か所、シート「S」の入力規則 D2、名前「単価」', '\\\\OLDSV\\共有\\a b.xlsx']]);
});
test('使っているセルがないリンクは、そう書く', async () => {
  assert.equal((await book({ ...LINK, 'xl/workbook.xml': WB() }))[0].where, '使っているセルは見つからず');
});
test('グラフが使う別ブックは、置いてあるシートの名前を出す', async () => {
  const hits = await book({ ...LINK, 'xl/workbook.xml': WB(), 'xl/worksheets/_rels/sheet1.xml.rels': rels(['rId1', 'drawing', '../drawings/drawing1.xml']), 'xl/drawings/_rels/drawing1.xml.rels': rels(['rId1', 'chart', '../charts/chart1.xml']), 'xl/charts/chart1.xml': '<c:chart><c:f>[1]P!$A$1:$A$9</c:f></c:chart>' });
  assert.equal(hits[0].where, 'シート「S」のグラフ');
});
test('ハイパーリンク・数式・セルの文字・名前を見つける', async () => {
  const hits = await book({
    'xl/workbook.xml': '<workbook><sheets><sheet name="売上 &amp; 表" r:id="rId1"/></sheets><definedNames><definedName name="置き場" hidden="1">"Z:\\data\\"</definedName></definedNames></workbook>',
    'xl/sharedStrings.xml': '<sst><si><t>a</t></si><si/><si><r><t>\\\\old</t></r><r><t>sv\\x</t></r><rPh><t>Y:\\</t></rPh></si></sst>',
    'xl/worksheets/_rels/sheet1.xml.rels': rels(['rId5', 'hyperlink', 'file:///\\\\oldsv\\m.pdf', 1], ['rId6', 'hyperlink', 'https://example.com', 1], ['rId7', 'hyperlink', 'sub/b.xlsx', 1]),
    'xl/worksheets/sheet1.xml': '<worksheet><sheetData><row><c r="A1" t="s"><v>2</v></c><c r="A2" t="s"><v>2</v></c><c r="A3" t="s"><v>0</v></c><c r="A4"/><c r="C1" t="str"><f>HYPERLINK("\\\\oldsv\\l.xlsx","a&amp;b")</f><v>x</v></c></row></sheetData><hyperlinks><hyperlink ref="E2" r:id="rId5"/></hyperlinks></worksheet>' });
  assert.deepEqual(pick(hits), [['name', '名前「置き場」（隠れている名前）', 'Z:\\data\\'], ['cell', '売上 & 表!A1 ほか1か所', '\\\\oldsv\\x'], ['formula', '売上 & 表!C1', '\\\\oldsv\\l.xlsx'], ['hyper', '売上 & 表!E2', '\\\\oldsv\\m.pdf']]);
});
test('接続を見つけ、パスワードは出さない', async () => {
  const hits = await book({ 'xl/connections.xml': '<connections><connection id="1" name="在庫" odcFile="Z:\\a.odc"><dbPr connection="Provider=X;Password=himitsu;Data Source=\\\\oldsv\\db\\z.accdb;Mode=Read"/></connection></connections>' });
  assert.deepEqual(pick(hits), [['conn', '接続「在庫」', 'Z:\\a.odc'], ['conn', '接続「在庫」', '\\\\oldsv\\db\\z.accdb']]);
  assert.equal(mask('"PWD=abc;x=1"'), '"PWD=****;x=1"');
  assert.ok(!JSON.stringify(scanMacro({ refs: [], modules: [{ name: 'M', code: 'c.Open "Password=himitsu;Data Source=Z:\\a.mdb"' }] })).includes('himitsu'));
});
test('Power Query の式を読む', async () => {
  const z = new ZipWriter(); z.add('Formulas/Section1.m', 'section Section1;\r\n\r\nshared #"売 上" = let\r\n  // Z:\\old\r\n  s = File.Contents("\\\\oldsv\\a.csv")\r\nin s;');
  const zip = new Uint8Array(await z.finish().arrayBuffer()), b = new Uint8Array(8 + zip.length + 4);
  new DataView(b.buffer).setUint32(4, zip.length, true); b.set(zip, 8);
  const xml = `\ufeff<?xml version="1.0" encoding="utf-16"?><DataMashup xmlns="http://schemas.microsoft.com/DataMashup">${Buffer.from(b).toString('base64')}</DataMashup>`;
  assert.deepEqual(pick(await book({ 'customXml/item1.xml': new Uint8Array(Buffer.from(xml, 'utf16le')) })), [['query', 'クエリ「売 上」', '\\\\oldsv\\a.csv']]);
});
test('マクロは行番号付きで出し、コメントだけの行と標準の参照設定は出さない', () => {
  const hits = scanMacro({ refs: ['*\\G{00020430-0000-0000-C000-000000000046}#2.0#0#C:\\Windows\\stdole2.tlb#OLE', '*\\C\\\\OLDSV\\tool\\共通.xlam'], modules: [{ name: 'M', code: 'Attribute VB_Name = "M"\r\n\' Z:\\old\r\nx = "Z:\\new" \' memo' }] });
  assert.deepEqual(pick(hits), [['ref', '参照設定', '\\\\OLDSV\\tool\\共通.xlam'], ['macro', 'M 2行目', 'Z:\\new']]);
});
test('セルが20万個あっても、数秒で終わる', async () => {
  const rows = Array.from({ length: 200000 }, (_, i) => `<c r="A${i + 1}"><f>[1]P!A${i + 1}</f><v>1</v></c>`).join('');
  const t = Date.now(), hits = await book({ ...LINK, 'xl/workbook.xml': WB(), 'xl/worksheets/sheet1.xml': `<worksheet><sheetData>${rows}</sheetData></worksheet>` });
  assert.match(hits[0].where, /A1 ほか199999か所/);
  assert.ok(Date.now() - t < 10000);
});
