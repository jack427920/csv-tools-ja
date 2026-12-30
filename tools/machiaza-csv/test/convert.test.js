import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { OLD_COLUMNS, POS_COLUMNS, createConverter, parseLine, toLine } from '../convert.js';

const NEW = 'pref_code,lg_code,machiaza_id,machiaza_type_code,pref,pref_kana,pref_roma,county,county_kana,county_roma,city,city_kana,city_roma,ward,ward_kana,ward_roma,kyoto_st,kyoto_st_kana,kyoto_st_roma,oaza_cho,oaza_cho_kana,oaza_cho_roma,chome,chome_kana,chome_number,chome_roma,koaza,koaza_kana,koaza_roma,oaza_cho_dist,koaza_dist,rsdt_addr_code,rsdt_addr_type_code,oaza_cho_aka_flg,koaza_aka_flg,status_flg,kiban_flg,efct_date,ablt_date,oaza_cho_gj,koaza_gj,kyoto_st_gj,rep_lon,rep_lat'.split(',');
const base = { pref_code: '99', lg_code: '999999', machiaza_id: '0001000', machiaza_type_code: '1', pref: '架空県', city: '見本市', oaza_cho: '例町', rsdt_addr_code: '0', oaza_cho_aka_flg: '0', status_flg: '1', kiban_flg: '1', efct_date: '1947-05-03', rep_lon: '139.5', rep_lat: '35.5' };
const cells = (x = {}) => NEW.map((n) => ({ ...base, ...x })[n] ?? '');
const run = (x) => {
  const { town, pos, notes } = createConverter(NEW)(cells(x));
  const name = (cols) => (r) => Object.fromEntries(cols.map((c, i) => [c, r[i]]));
  return { town: town.map(name(OLD_COLUMNS)), pos: pos.map(name(POS_COLUMNS)), notes };
};

test('列は38と18。名前が同じ列はそのまま', () => {
  assert.equal(OLD_COLUMNS.length, 38);
  assert.equal(POS_COLUMNS.length, 18);
  const { town: [t], pos: [p], notes } = run();
  assert.equal(t.machiaza_id, '0001000');
  assert.equal(t.oaza_cho, '例町');
  assert.equal(t.efct_date, '1947-05-03');
  assert.deepEqual([t.rsdt_addr_flg, t.rsdt_addr_mtd_code, t.koaza_aka_code], ['0', '0', '0']);
  assert.deepEqual([p.rep_lon, p.rep_lat, p.rep_srid], ['139.5', '35.5', '']);
  assert.deepEqual(notes, []);
});

test('住居表示の混在は0と1の2行に戻す', () => {
  const { town, pos } = run({ rsdt_addr_code: '2', rsdt_addr_type_code: '1' });
  assert.deepEqual(town.map((t) => t.rsdt_addr_flg + t.rsdt_addr_mtd_code), ['00', '11']);
  assert.deepEqual(pos.map((p) => p.rsdt_addr_flg), ['0', '1']);
});

test('京都の通り名は小字に戻す', () => {
  const { town: [t] } = run({ machiaza_type_code: '6', kyoto_st: '例通見本上る', kyoto_st_kana: 'レイドオリミホンアガル' });
  assert.deepEqual([t.machiaza_type, t.koaza, t.koaza_kana, t.koaza_aka_code], ['3', '例通見本上る', 'レイドオリミホンアガル', '2']);
});

test('小字名と通り名が両方あれば、小字名を残して知らせる', () => {
  const { town: [t], notes } = run({ koaza: '字例', koaza_aka_flg: '0', kyoto_st: '例通' });
  assert.equal(t.koaza, '字例');
  assert.equal(t.koaza_aka_code, '0');
  assert.equal(notes.length, 1);
});

test('起番フラグは0と2の意味が入れ替わる', () => {
  assert.deepEqual(['1', '0', ''].map((k) => run({ kiban_flg: k }).town[0].wake_num_flg), ['1', '2', '0']);
});

test('状態フラグの確認済みは、当てずに空欄にする', () => {
  assert.deepEqual(['0', '1'].map((k) => run({ status_flg: k }).town[0].status_flg), ['0', '']);
});

test('識別情報は片方だけなら戻し、両方なら空欄にして知らせる', () => {
  assert.equal(run({ oaza_cho_dist: '例通' }).town[0].machiaza_dist, '例通');
  assert.equal(run({ koaza_dist: '東' }).town[0].machiaza_dist, '東');
  const both = run({ oaza_cho_dist: '例通', koaza_dist: '東' });
  assert.equal(both.town[0].machiaza_dist, '');
  assert.equal(both.notes.length, 1);
});

test('仕様にない値は空欄にして知らせる', () => {
  const { town, notes } = run({ rsdt_addr_code: '9' });
  assert.equal(town.length, 1);
  assert.equal(town[0].rsdt_addr_flg, '');
  assert.match(notes[0], /rsdt_addr_code.*9/);
});

test('列の並びが変わっても、名前で読む', () => {
  const rev = [...NEW].reverse();
  assert.deepEqual(createConverter(rev)(cells().reverse()).town, createConverter(NEW)(cells()).town);
});

test('見出しの不足、旧フォーマット、列の数の違いは止める', () => {
  assert.throws(() => createConverter(NEW.filter((n) => n !== 'kiban_flg')), /kiban_flg/);
  assert.throws(() => createConverter(OLD_COLUMNS), /すでに旧フォーマット/);
  assert.throws(() => createConverter(NEW)(cells().slice(1)), /列の数/);
});

test('引用符の読み書き', () => {
  assert.deepEqual(parseLine('a,"b,""c""",'), ['a', 'b,"c"', '']);
  assert.equal(toLine(['a', 'b,"c"', '']), 'a,"b,""c""",');
  assert.throws(() => parseLine('a,"b'), /引用符/);
});

const cli = (...args) => spawnSync(process.execPath, [fileURLToPath(new URL('../cli.js', import.meta.url)), ...args], { encoding: 'utf8' });
test('コマンド: gzip を読み、CRLF で書き、上書きしない', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'machiaza-'));
  t.after(() => rmSync(dir, { recursive: true }));
  const at = (n) => join(dir, n);
  const csv = [NEW, cells(), cells({ machiaza_id: '0002000', rsdt_addr_code: '2', rsdt_addr_type_code: '1' })].map(toLine).join('\r\n') + '\r\n';
  writeFileSync(at('in.csv.gz'), gzipSync(csv));
  const ok = cli(at('in.csv.gz'), at('town.csv'), at('pos.csv'));
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(ok.stderr, /町字 2件、書いた行 3行/);
  const town = readFileSync(at('town.csv'), 'utf8');
  assert.equal(town.split('\r\n').length, 5);
  assert.ok(town.startsWith('lg_code,'));
  assert.equal(readFileSync(at('pos.csv'), 'utf8').split('\r\n').length, 5);
  const again = cli(at('in.csv.gz'), at('town.csv'));
  assert.equal(again.status, 1);
  assert.equal(readFileSync(at('town.csv'), 'utf8'), town);
});
test('コマンド: 壊れた gzip と、ないファイルは失敗で終わる', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'machiaza-'));
  t.after(() => rmSync(dir, { recursive: true }));
  writeFileSync(join(dir, 'bad.csv.gz'), 'not gzip');
  assert.equal(cli(join(dir, 'bad.csv.gz'), join(dir, 'o.csv')).status, 1);
  assert.equal(existsSync(join(dir, 'o.csv')), false);
  assert.equal(cli(join(dir, 'none.csv'), join(dir, 'o.csv')).status, 1);
});
test('コマンド: 途中で切れた gzip は、出力が不完全だと知らせて失敗で終わる', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'machiaza-'));
  t.after(() => rmSync(dir, { recursive: true }));
  const rows = Array.from({ length: 20000 }, (_, i) => cells({ machiaza_id: String(i).padStart(7, '0') }));
  const gz = gzipSync([NEW, ...rows].map(toLine).join('\r\n'));
  writeFileSync(join(dir, 'cut.csv.gz'), gz.subarray(0, gz.length >> 1));
  const r = cli(join(dir, 'cut.csv.gz'), join(dir, 'o.csv'));
  assert.equal(r.status, 1);
  assert.match(r.stderr, /読み込めませんでした.*途中まで書いた出力/);
});
