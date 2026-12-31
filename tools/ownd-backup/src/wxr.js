// Ameba Ownd の「WordPress用」書き出し（WXR）を読み、手元で開けるページにする
const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0' };
export const decode = (s) => s.replace(/&(?:#x([0-9a-f]+)|#(\d+)|(amp|lt|gt|quot|apos|nbsp));/gi, (m, h, d, n) => {
  if (n) return NAMED[n.toLowerCase()];
  const c = parseInt(h || d, h ? 16 : 10);
  return c > 0 && c < 0x110000 ? String.fromCodePoint(c) : m;
});
export const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const textOf = (s) => (s.includes('<![CDATA[') ? s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1') : decode(s)).trim();

/** 1つの XML を { site, items } にする。CDATA の中に </item> と書かれていても切れない */
export function parseWxr(xml) {
  if (!/<rss[\s>]/.test(xml) || !/<channel[\s>]/.test(xml)) throw new Error('WordPress用の書き出しファイルではないようです');
  const kept = [];
  const flat = xml.replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, (m) => `\u0001${kept.push(m) - 1}\u0002`);
  const back = (s) => s.replace(/\u0001(\d+)\u0002/g, (_, n) => kept[n]);
  const get = (s, n) => { const m = s.match(new RegExp(`<${n}(?:\\s[^>]*)?>([\\s\\S]*?)</${n}>`)); return m ? textOf(back(m[1])) : ''; };
  const head = flat.split(/<item[\s>]/)[0];
  const items = [...flat.matchAll(/<item(?:\s[^>]*)?>([\s\S]*?)<\/item>/g)].map(([, s]) => ({
    title: get(s, 'title'), link: get(s, 'link'), date: get(s, 'wp:post_date') || get(s, 'pubDate'),
    type: get(s, 'wp:post_type') || 'post', status: get(s, 'wp:status') || 'publish',
    file: get(s, 'wp:attachment_url'), body: get(s, 'content:encoded'),
    categories: [...s.matchAll(/<category[^>]*domain="category"[^>]*>([\s\S]*?)<\/category>/g)].map((m) => textOf(back(m[1]))),
  }));
  return { site: { title: get(head, 'title'), link: get(head, 'link') }, items };
}

/** 縮小の指定（?width=800 など）を外した URL。同じ写真を1回だけ取るための鍵にもなる */
export function imageKey(raw) {
  let u;
  try { u = new URL(decode(raw).trim().replace(/^\/\//, 'https://')); } catch { return null; }
  if (!/^https?:$/.test(u.protocol)) return null;
  u.protocol = 'https:'; u.hash = '';
  if (canFetch(u.href)) u.search = '';
  return u.href;
}
export const canFetch = (url) => { try { return /(^|\.)(amebaowndme|amebaownd)\.com$/.test(new URL(url).hostname); } catch { return false; } };

const TAG = /<(?:"[^"]*"|'[^']*'|[^"'>])*>/g;
const attr = (tag, name) => { const m = tag.match(new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i')); return m ? m[1] ?? m[2] ?? m[3] : ''; };
const isPic = (u) => /\.(jpe?g|png|gif|webp|bmp|heic|svg)$/i.test(u.split('?')[0]);

/** 本文の中の写真。img と、写真ファイルへのリンク */
export function imagesIn(body) {
  const out = new Set();
  for (const [tag] of body.matchAll(TAG)) {
    if (/^<img[\s/]/i.test(tag)) { const k = imageKey(attr(tag, 'src') || attr(tag, 'data-src')); if (k) out.add(k); }
    if (/^<a\s/i.test(tag)) { const k = imageKey(attr(tag, 'href')); if (k && isPic(k) && canFetch(k)) out.add(k); }
  }
  return [...out];
}

/** 複数の XML をまとめて、記事・ページ・写真の一覧にする */
export function plan(docs) {
  const seen = new Set(), pages = [], images = new Map();
  let others = 0;
  const use = (key, page) => { if (!images.has(key)) images.set(key, []); if (page && !images.get(key).includes(page)) images.get(key).push(page); };
  for (const { items } of docs) for (const it of items) {
    if (it.type === 'attachment') { const k = it.file && imageKey(it.file); if (k) use(k); continue; }
    if (it.type !== 'post' && it.type !== 'page') { others++; continue; }
    const id = [it.type, it.link, it.date, it.title, it.body].join('\n');
    if (seen.has(id)) continue; // 同じファイルを2回入れたとき
    seen.add(id);
    pages.push(it);
  }
  pages.sort((a, b) => (a.type === b.type ? (a.date < b.date ? 1 : a.date > b.date ? -1 : 0) : a.type === 'page' ? 1 : -1));
  pages.forEach((p, i) => { p.path = `pages/${String(i + 1).padStart(4, '0')}.html`; p.images = imagesIn(p.body); for (const k of p.images) use(k, p); });
  return { site: docs[0]?.site ?? { title: '', link: '' }, pages, images, others };
}

const pathKey = (u, base) => { try { const x = new URL(u, base || undefined); return x.hostname + x.pathname.replace(/\/+$/, ''); } catch { return null; } };

/** 本文を手元用に直す。saved は 写真のURL → zip の中の場所 */
export function localBody(body, saved, links, base) {
  const clean = body.replace(/<!--[\s\S]*?-->/g, '').replace(/<(script|style|noscript)\b[\s\S]*?<\/\1\s*>/gi, '');
  return clean.replace(TAG, (tag) => {
    if (/^<\/?(script|style|link|meta|base|object|embed|form)\b/i.test(tag)) return '';
    if (/^<\/iframe/i.test(tag)) return '';
    if (/^<iframe\b/i.test(tag)) { const u = decode(attr(tag, 'src')); return /^(https?:)?\/\//.test(u) ? `<p><a href="${esc(u)}">埋め込み: ${esc(u)}</a></p>` : ''; }
    if (/^<img[\s/]/i.test(tag)) {
      const raw = attr(tag, 'src') || attr(tag, 'data-src'), k = imageKey(raw), alt = esc(decode(attr(tag, 'alt')));
      if (saved.has(k)) return `<img src="../${saved.get(k)}" alt="${alt}">`;
      return `<span class="lost">保存できなかった写真: <a href="${esc(k || decode(raw))}">${esc(k || decode(raw) || '場所の記載なし')}</a></span>`;
    }
    if (/^<a\s/i.test(tag)) {
      const href = decode(attr(tag, 'href')), k = imageKey(href), to = links.get(pathKey(href, base));
      if (saved.has(k)) return `<a href="../${saved.get(k)}">`;
      if (to) return `<a href="../${to}">`;
      return /^(https?:|mailto:|tel:|#)/i.test(href) ? `<a href="${esc(href)}">` : '<a>';
    }
    return tag.replace(/\s(?:on\w+|srcset|sizes|loading)\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');
  });
}

const CSS = 'body{margin:0;font:16px/1.8 "Hiragino Sans","Yu Gothic UI",Meiryo,sans-serif;color:#222;background:#fff}main{max-width:760px;margin:auto;padding:24px 16px 60px}h1{font-size:25px;line-height:1.4}img{max-width:100%;height:auto}a{color:#1f5fa8}.sub{color:#666;font-size:14px}.lost{display:block;border:1px solid #c66;padding:8px;font-size:14px;overflow-wrap:anywhere}li{margin:6px 0}table{border-collapse:collapse;max-width:100%}td,th{border:1px solid #ccc;padding:4px 8px}figure{margin:16px 0}';
const shell = (title, main) => `<!DOCTYPE html>\n<html lang="ja">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width,initial-scale=1">\n<meta http-equiv="Content-Security-Policy" content="script-src 'none'; object-src 'none'; frame-src 'none'; form-action 'none'">\n<title>${esc(title)}</title>\n<style>${CSS}</style>\n</head>\n<body>\n<main>\n${main}\n</main>\n</body>\n</html>\n`;
const STATUS = { draft: '下書き', future: '予約投稿', private: '非公開', pending: '確認待ち' };
const label = (p) => [p.date.slice(0, 16), p.type === 'page' ? 'ページ' : '', STATUS[p.status] || '', ...p.categories].filter(Boolean).join(' / ');
const name = (p) => p.title || '（題名なし）';

export function linkMap(p) {
  const m = new Map();
  for (const x of p.pages) { const k = x.link && pathKey(x.link, p.site.link); if (k && new URL(x.link, p.site.link || undefined).pathname !== '/') m.set(k, x.path); }
  return m;
}
export const pageHtml = (page, p, saved, links) => shell(name(page), `<p class="sub"><a href="../index.html">一覧に戻る</a></p>\n<h1>${esc(name(page))}</h1>\n<p class="sub">${esc(label(page))}</p>\n${localBody(page.body, saved, links, p.site.link)}`);
export function indexHtml(p, madeOn) {
  const list = (type) => p.pages.filter((x) => x.type === type).map((x) => `<li><a href="${x.path}">${esc(name(x))}</a> <span class="sub">${esc(label(x))}</span></li>`).join('\n');
  const posts = list('post'), pages = list('page');
  return shell(p.site.title || '保存したサイト', `<h1>${esc(p.site.title || '保存したサイト')}</h1>\n<p class="sub">${esc(madeOn)}に保存。元のサイト: ${esc(p.site.link || '記載なし')}</p>\n${posts ? `<h2>記事</h2>\n<ul>\n${posts}\n</ul>` : ''}\n${pages ? `<h2>ページ</h2>\n<ul>\n${pages}\n</ul>` : ''}`);
}

const EXT = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/gif': 'gif', 'image/webp': 'webp', 'image/svg+xml': 'svg', 'image/bmp': 'bmp', 'image/heic': 'heic', 'image/avif': 'avif' };
export const imagePath = (n, type, url) => `images/${String(n).padStart(5, '0')}.${EXT[(type || '').split(';')[0]] || (url.match(/\.(\w{3,4})(?:\?|$)/)?.[1] ?? 'jpg').toLowerCase()}`;
const cell = (s) => { let t = String(s); if (/^[=+\-@\t\r]/.test(t)) t = `'${t}`; return /[",\r\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
export const reportCsv = (p, results) => '\ufeff' + [['結果', '写真のURL', '保存した場所', '使っている記事', '理由'], ...[...p.images].map(([url, pages]) => {
  const r = results.get(url) || {};
  return [r.path ? '保存済み' : '保存できず', url, r.path || '', pages.map(name).join(' / '), r.error || ''];
})].map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';
