// src/ を1枚の HTML（dist/index.html）にまとめる。外部の読み込みはなし。
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
const at = (p) => new URL(p, import.meta.url);
const read = (p) => readFileSync(at(p), 'utf8').replace(/\r\n/g, '\n');
const strip = (s) => s.replace(/^import .*$/gm, '').replace(/^export /gm, '');
// CSV の読み書きと見た目は名簿の突き合わせと共通
const mark = '/** CSV とタブ区切り';
const io = read('../list-match/src/match.js').split(mark)[1];
const style = read('../list-match/src/page.html').match(/<style>\n([\s\S]*?)<\/style>/)?.[1];
if (!io || !style) throw new Error('共通部分が見つからない');
const core = strip(mark + io) + strip(read('src/merge.js'));
mkdirSync(at('dist/'), { recursive: true });
writeFileSync(at('dist/index.html'), read('src/page.html').replace('/*STYLE*/', () => style).replace('/*CORE*/', () => core));
