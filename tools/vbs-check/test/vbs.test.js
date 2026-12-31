import test from 'node:test';
import assert from 'node:assert/strict';
import { readCfb, decompress, readProject, readOffice } from '../src/vba.js';
import { scanCode, scanScript, scanRefs, scanProject, stripComment } from '../src/scan.js';
import { ZipWriter } from '../../ownd-backup/src/zip.js';

const u16 = (n) => [n & 255, n >> 8 & 255], u32 = (n) => [...u16(n & 0xffff), ...u16(n >>> 16)];
const bytes = (s) => [...new TextEncoder().encode(s)], utf16 = (s) => [...s].flatMap((c) => u16(c.charCodeAt(0)));
// 圧縮なしの印だけを並べた MS-OVBA（4096バイトごとの区切りつき）
const pack = (b) => { const out = [1]; for (let i = 0; i < b.length; i += 3000) { const c = b.slice(i, i + 3000), t = []; for (let k = 0; k < c.length; k += 8) t.push(0, ...c.slice(k, k + 8)); out.push(...u16(0xb000 | (t.length - 1)), ...t); } return out; };
const rec = (id, data) => [...u16(id), ...u32(data.length), ...data];
const SJIS = { module: [0x93, 0xfc, 0x97, 0xcd], text: [0x81, 0x67] };

/** 小さい CFB を作る。短い中身は、本物と同じくミニ領域に置く */
function cfb(tree) {
  const entries = [], minis = [], miniFat = [], big = [];
  const add = (name, node) => {
    const e = { name, left: 0xffffffff, right: 0xffffffff, child: 0xffffffff, start: 0, size: 0 }; const i = entries.push(e) - 1;
    if (Array.isArray(node)) {
      e.type = 2; e.size = node.length;
      if (node.length < 4096) { e.start = miniFat.length; const n = Math.max(1, Math.ceil(node.length / 64)); for (let k = 0; k < n; k++) miniFat.push(k === n - 1 ? 0xfffffffe : miniFat.length + 1); minis.push(...node, ...Array(n * 64 - node.length).fill(0)); }
      else big.push([e, node]);
    } else { e.type = i ? 1 : 5; let prev = null; for (const [n, c] of Object.entries(node)) { const k = add(n, c); if (prev === null) e.child = k; else entries[prev].right = k; prev = k; } }
    return i;
  };
  add('Root Entry', tree);
  const sectors = [], fat = [];
  const put = (b) => { const s = sectors.length, n = Math.max(1, Math.ceil(b.length / 512)); for (let k = 0; k < n; k++) { const x = b.slice(k * 512, k * 512 + 512); sectors.push([...x, ...Array(512 - x.length).fill(0)]); fat.push(k === n - 1 ? 0xfffffffe : s + k + 1); } return s; };
  sectors.push([]); fat.push(0xfffffffd);
  entries[0].start = put(minis); entries[0].size = minis.length;
  for (const [e, b] of big) e.start = put(b);
  const mf = put([...miniFat, ...Array(-miniFat.length & 127).fill(0xffffffff)].flatMap(u32));
  const dir = put(entries.flatMap((e) => [...utf16(e.name), ...Array(64 - e.name.length * 2).fill(0), ...u16(e.name.length * 2 + 2), e.type, 1, ...u32(e.left), ...u32(e.right), ...u32(e.child), ...Array(36).fill(0), ...u32(e.start), ...u32(e.size), 0, 0, 0, 0]));
  assert.ok(fat.length <= 128);
  sectors[0] = [...fat, ...Array(128 - fat.length).fill(0xffffffff)].flatMap(u32);
  const head = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, ...Array(16).fill(0), ...u16(0x3e), ...u16(3), ...u16(0xfffe), ...u16(9), ...u16(6), ...Array(6).fill(0), ...u32(0), ...u32(1), ...u32(dir), ...u32(0), ...u32(4096), ...u32(mf), ...u32(1), ...u32(0xfffffffe), ...u32(0), ...u32(0), ...Array(108).fill(u32(0xffffffff)).flat()];
  return Uint8Array.from([...head, ...sectors.flat()]);
}
const CODE = 'Attribute VB_Name = "x"\r\nSub a()\r\n  Set r = CreateObject("VBScript.RegExp") \'';
const project = (code = [...bytes(CODE), ...SJIS.text]) => ({ VBA: {
  dir: pack([...rec(1, u32(1)), ...rec(3, u16(932)), ...u16(9), ...u32(4), ...Array(6).fill(1), ...rec(0x0d, bytes('*\\G{3F4DACA7-160D-11D2-A8E9-00104B365C9F}#5.5#0#C:\\x.dll\\3#Microsoft VBScript Regular Expressions 5.5')), ...rec(0x0f, u16(1)), ...rec(0x19, SJIS.module), ...rec(0x1a, SJIS.module), ...rec(0x32, utf16('入力')), ...rec(0x31, u32(5)), ...rec(0x2b, []), ...rec(0x10, [])]),
  入力: [9, 9, 9, 9, 9, ...pack(code)],
} });

test('仕様書の例のとおりに圧縮を戻す', () => {
  const h = '012FB00023616161626364658266007061676869 6A013808616B6C00306D6E6F700671027004107273747576107778797A003C'.replace(/ /g, '');
  assert.equal(new TextDecoder().decode(decompress(Uint8Array.from(h.match(/../g), (x) => parseInt(x, 16)))), '#aaabcdefaaaaghijaaaaaklaaamnopqaaaaaaaaaaaarstuvwxyzaaa');
});
test('壊れた圧縮は理由を付けて止める', () => {
  assert.throws(() => decompress(Uint8Array.from([5, 1])), /圧縮形式/);
  assert.throws(() => decompress(Uint8Array.from([1, 3, 0xb0, 1, 0xff, 0xff])), /壊れ/);
});
test('日本語の名前とコードを読み、参照設定も見つける', () => {
  const p = readProject(readCfb(cfb(project())));
  assert.equal(p.modules[0].name, '入力');
  assert.match(p.modules[0].code, /RegExp"\) '“$/);
  assert.deepEqual(scanProject(p).map((h) => [h.kind, h.where, h.line]), [['regexp', '参照設定', null], ['regexp', '入力', 2]]);
});
test('4096バイトを超えるモジュールも読む', () => {
  const p = readProject(readCfb(cfb(project([...bytes('x = 1\r\n'.repeat(1500)), ...bytes('Shell "cscript a.vbs"')]))));
  assert.deepEqual(scanCode(p.modules[0].code).map((h) => h.line), [1501]);
});
test('xlsm（zip）と xls（CFB）の両方を読む', async () => {
  const z = new ZipWriter(); z.add('xl/vbaProject.bin', cfb(project()));
  assert.equal((await readOffice(await z.finish().arrayBuffer())).modules.length, 1);
  assert.equal((await readOffice(cfb({ Workbook: [1], _VBA_PROJECT_CUR: project() }).buffer)).modules.length, 1);
});
test('マクロなしは null、読めないものは理由を返す', async () => {
  assert.equal(await readOffice(cfb({ Workbook: [1] }).buffer), null);
  await assert.rejects(readOffice(cfb({ EncryptedPackage: [1] }).buffer), /パスワード/);
  await assert.rejects(readOffice(cfb({ 'PowerPoint Document': [1] }).buffer), /pptm/);
  await assert.rejects(readOffice(new Uint8Array(600).buffer), /読めません/);
});
test('コメントは数えず、文字列の中の引用符は残す', () => {
  assert.equal(stripComment(`x = "it's" ' y`), `x = "it's" `);
  assert.deepEqual(scanCode(`' CreateObject("VBScript.RegExp")\nRem run a.vbs\nx = 1: Rem b.vbs`), []);
});
test('行の継続をつなぎ、最初の行番号を出す', () => {
  assert.deepEqual(scanCode('Attribute VB_Name = "a"\nx = 1\nSet r = CreateObject( _\n  "VBScript.RegExp")\nShell "b.vbs"').map((h) => [h.kind, h.line]), [['regexp', 2], ['vbs', 4]]);
});
test('種類を分ける', () => {
  const kind = (s) => scanCode(s).map((h) => h.kind).join();
  assert.equal(kind('Dim r As VBScript_RegExp_55.RegExp'), 'regexp');
  assert.equal(kind('Shell "wscript.exe " & p'), 'vbs');
  assert.equal(kind('Set s = CreateObject("ScriptControl"): s.Language = "VBScript"'), 'engine');
});
test('廃止と関係のない部品は出さない', () => {
  assert.deepEqual(scanCode('Set d = CreateObject("Scripting.Dictionary")\nSet f = CreateObject("Scripting.FileSystemObject")\nCreateObject("WScript.Shell").Run "notepad"'), []);
  assert.deepEqual(scanRefs(['*\\G{00020430-0000-0000-C000-000000000046}#2.0#0#C:\\stdole2.tlb#OLE Automation']), []);
});
test('バッチの呼び出しを見つけ、コメントは飛ばす', () => {
  assert.deepEqual(scanScript('rem a.vbs\r\ncscript //nologo b.vbs\r\necho 1').map((h) => h.line), [2]);
});
