// src/ を1枚の HTML（docs/path-check/index.html）にまとめる。外部の読み込みはなし。
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
const at = (p) => new URL(p, import.meta.url);
const read = (p) => readFileSync(at(p), 'utf8').replace(/\r\n/g, '\n');
const strip = (s) => s.replace(/^import .*$/gm, '').replace(/^export /gm, '');
const io = read('../list-match/src/match.js').split('/** CSV とタブ区切り')[1];
const style = read('../list-match/src/page.html').match(/<style>\n([\s\S]*?)<\/style>/)?.[1];
if (!io || !style) throw new Error('共通部分が見つからない');
const core = strip('/** CSV とタブ区切り' + io) + strip(read('../ownd-backup/src/zip.js')) + strip(read('../vbs-check/src/vba.js')) + strip(read('src/paths.js'));
mkdirSync(at('../../docs/path-check/'), { recursive: true });
writeFileSync(at('../../docs/path-check/index.html'), read('src/page.html').replace('/*STYLE*/', () => style).replace('/*CORE*/', () => core));
