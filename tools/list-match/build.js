// src/ を1枚の HTML（dist/index.html）にまとめる。外部の読み込みはなし。
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
const at = (p) => new URL(p, import.meta.url);
const strip = (p) => readFileSync(at(p), 'utf8').replace(/\r\n/g, '\n').replace(/^import .*$/gm, '').replace(/^export /gm, '');
// 消込の部分はこのページでは使わないので、名前の正規化と類似度までを入れる
const names = strip('../../nayose-mcp/src/nayose.js').split('function isKanaOnly')[0];
const core = names + strip('src/match.js');
mkdirSync(at('dist/'), { recursive: true });
writeFileSync(at('dist/index.html'), readFileSync(at('src/page.html'), 'utf8').replace(/\r\n/g, '\n').replace('/*CORE*/', () => core));
