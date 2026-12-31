#!/usr/bin/env node
import { createReadStream, createWriteStream, existsSync } from 'node:fs';
import { createGunzip } from 'node:zlib';
import { createInterface } from 'node:readline';
import { once } from 'node:events';
import { finished } from 'node:stream/promises';
import { OLD_COLUMNS, POS_COLUMNS, createConverter, parseLine, toLine } from './convert.js';

const USAGE = `使い方: node cli.js <新フォーマットの .csv か .csv.gz> <出力する町字CSV> [位置参照拡張のCSV]
例:     node cli.js mt_machiaza_pref13.csv.gz mt_town_pref13.csv mt_town_pos_pref13.csv
すでにあるファイルには上書きしません。`;

async function main([input, townPath, posPath]) {
  if (!input || !townPath) throw new Error(USAGE);
  if (!existsSync(input)) throw new Error(`ファイルがありません: ${input}`);
  for (const p of [townPath, posPath]) if (p && existsSync(p)) throw new Error(`すでにあるので書き込みません: ${p}`);
  if (townPath === posPath) throw new Error('出力先の2つが同じです');

  const file = createReadStream(input);
  const source = input.endsWith('.gz') ? file.pipe(createGunzip()) : file;
  let failed;
  const fail = (e) => { failed = e; source.destroy(e); };
  if (source !== file) file.on('error', fail);
  source.on('error', (e) => { failed ??= e; lines.close(); });
  const lines = createInterface({ input: source, crlfDelay: Infinity });
  lines.on('error', (e) => { failed ??= e; });

  const open = async (path, columns) => {
    const s = createWriteStream(path, { flags: 'wx' });
    await once(s, 'open');
    s.write(toLine(columns) + '\r\n');
    return s;
  };
  let convert, town, pos, read = 0, wrote = 0, no = 0;
  const notes = new Map();
  for await (const line of lines) {
    no++;
    if (!line) continue;
    try {
      const cells = parseLine(line);
      if (!convert) {
        convert = createConverter(cells);
        town = await open(townPath, OLD_COLUMNS);
        pos = posPath && await open(posPath, POS_COLUMNS);
        continue;
      }
      const result = convert(cells);
      read++;
      wrote += result.town.length;
      for (const n of result.notes) {
        const e = notes.get(n) ?? { count: 0, first: no };
        e.count++;
        notes.set(n, e);
      }
      for (const [s, rows] of [[town, result.town], [pos, result.pos]]) {
        if (s && !s.write(rows.map((r) => toLine(r) + '\r\n').join(''))) await once(s, 'drain');
      }
    } catch (e) {
      throw new Error(`${no}行目: ${e.message}`);
    }
  }
  if (failed) throw new Error(`読み込めませんでした: ${failed.message}${convert ? '（途中まで書いた出力は使わず、消してください）' : ''}`);
  if (!convert) throw new Error('中身が空です');
  for (const s of [town, pos]) if (s) { s.end(); await finished(s); }

  console.error(`読んだ町字 ${read}件、書いた行 ${wrote}行（住居表示の混在で増えた行 ${wrote - read}）`);
  for (const [n, e] of notes) console.error(`要確認: ${n} … ${e.count}件（最初は${e.first}行目）`);
  console.error('空欄にした列: status_flg（確認済みの行）、oaza_cho_gsi_uncmn、koaza_gsi_uncmn、src_code、post_code、remarks');
}

main(process.argv.slice(2)).catch((e) => { console.error(e.message); process.exitCode = 1; });
