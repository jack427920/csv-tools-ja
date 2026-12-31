// src/ を1枚の HTML にまとめ、公開用の docs/ownd-backup/ に置く。外部のスクリプトは読み込まない。
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
const at = (p) => new URL(p, import.meta.url);
const read = (p) => readFileSync(at(p), 'utf8').replace(/\r\n/g, '\n');
const strip = (s) => s.replace(/^import .*$/gm, '').replace(/^export /gm, '');
const style = read('../list-match/src/page.html').match(/<style>\n([\s\S]*?)<\/style>/)?.[1];
if (!style) throw new Error('共通の見た目が見つからない');
const core = strip(read('src/zip.js')) + strip(read('src/wxr.js'));
if (/<\/script/i.test(core)) throw new Error('閉じタグが混ざっている');
mkdirSync(at('../../docs/ownd-backup/'), { recursive: true });
writeFileSync(at('../../docs/ownd-backup/index.html'), read('src/page.html').replace('/*STYLE*/', () => style).replace('/*CORE*/', () => core));
