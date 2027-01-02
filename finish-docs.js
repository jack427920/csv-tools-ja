// 公開ページを検索や共有で見つけてもらうための情報を、docs/ の全ページに付ける。何度実行しても同じ結果になる。
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
const BASE = 'https://jack427920.github.io/csv-tools-ja/';
const docs = new URL('docs/', import.meta.url);
const MARK = /<!--share-->[\s\S]*?<!--\/share-->\n/;

/** 1ページ分の HTML に、正式なURLと共有用の情報を入れる */
export function addShare(html, url) {
  const clean = html.replace(MARK, '');
  const head = clean.slice(0, clean.indexOf('</head>'));
  const title = head.match(/<title>([^<]*)<\/title>/)?.[1];
  const desc = head.match(/<meta name="description" content="([^"]*)">\r?\n/);
  if (!title || !desc) throw new Error(`題名か説明がない: ${url}`);
  const block = `<!--share-->
<link rel="canonical" href="${url}">
<meta property="og:type" content="website">
<meta property="og:locale" content="ja_JP">
<meta property="og:url" content="${url}">
<meta property="og:title" content="${title}">
<meta property="og:description" content="${desc[1]}">
<meta name="twitter:card" content="summary">
<!--/share-->
`;
  const at = desc.index + desc[0].length;
  return clean.slice(0, at) + block + clean.slice(at);
}

/** ページの一覧（sitemap.xml） */
export const sitemap = (urls) => `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map((u) => `<url><loc>${u}</loc></url>`).join('\n')}
</urlset>
`;

if (process.argv[1]?.endsWith('finish-docs.js')) {
  const dirs = readdirSync(docs, { withFileTypes: true })
    .filter((d) => d.isDirectory() && existsSync(new URL(`${d.name}/index.html`, docs)))
    .map((d) => `${d.name}/`).sort();
  const pages = ['', ...dirs];
  for (const p of pages) {
    const file = new URL(`${p}index.html`, docs);
    writeFileSync(file, addShare(readFileSync(file, 'utf8'), BASE + p));
  }
  writeFileSync(new URL('sitemap.xml', docs), sitemap(pages.map((p) => BASE + p)));
}
