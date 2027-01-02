import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { addShare, sitemap } from '../finish-docs.js';

const docs = new URL('../docs/', import.meta.url);
const page = '<head>\n<title>題名</title>\n<meta name="description" content="$& と説明">\n</head><body>本文</body>';

test('2回かけても同じで、本文と記号は変わらない', () => {
  const once = addShare(page, 'https://example.com/');
  assert.equal(addShare(once, 'https://example.com/'), once);
  assert.match(once, /<link rel="canonical" href="https:\/\/example\.com\/">/);
  assert.ok(once.includes('og:description" content="$& と説明"'));
  assert.ok(once.endsWith('</head><body>本文</body>'));
});
test('題名か説明がなければ止まる', () => assert.throws(() => addShare('<head></head>', 'x')));
test('公開ページがすべて sitemap にあり、正式なURLを1つだけ持つ', () => {
  const map = readFileSync(new URL('sitemap.xml', docs), 'utf8');
  const dirs = ['', ...readdirSync(docs).filter((d) => existsSync(new URL(`${d}/index.html`, docs))).map((d) => `${d}/`)];
  for (const d of dirs) {
    const url = `https://jack427920.github.io/csv-tools-ja/${d}`;
    assert.ok(map.includes(`<loc>${url}</loc>`), url);
    const html = readFileSync(new URL(`${d}index.html`, docs), 'utf8');
    assert.equal(html.split(`<link rel="canonical" href="${url}">`).length, 2, url);
  }
  assert.equal(map.split('<loc>').length - 1, dirs.length);
  assert.ok(sitemap(['a']).includes('<loc>a</loc>'));
});
