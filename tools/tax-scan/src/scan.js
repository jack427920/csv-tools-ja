/** 商品説明の HTML を、読む文字だけにする。画像の代わりの文字（alt）は残し、画像の枚数を数える */
export function toText(html) {
  const s = String(html ?? '');
  const images = (s.match(/<img\b/gi) || []).length;
  const ent = { nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', yen: '¥', percnt: '%', '#39': "'" };
  const text = s
    .replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, '\n')
    .replace(/<!--[\s\S]*?-->/g, '\n')
    .replace(/<img\b[^>]*?\balt\s*=\s*("([^"]*)"|'([^']*)')[^>]*>/gi, (_, _q, a, b) => `\n${a ?? b}\n`)
    // 文字の飾りは文の途中に入るので、つなげる。それ以外のタグは区切りにする
    .replace(/<\/?(span|b|strong|em|i|u|font|small|big|a|mark|s|del|sup|sub)\b[^>]*>/gi, '')
    .replace(/<\/?[a-z][^>]*>/gi, '\n')
    .replace(/&#x([0-9a-f]+);|&#(\d+);/gi, (m, h, d) => { const c = h ? parseInt(h, 16) : +d; return c > 0 && c < 0x110000 ? String.fromCodePoint(c) : m; })
    .replace(/&([a-z]+|#39);/gi, (m, n) => ent[n.toLowerCase()] ?? m)
    // URL の中の %E3 などを「8%」と読まない
    .replace(/https?:\/\/[^\s"'<>]+/gi, ' ');
  return { text: text.normalize('NFKC').replace(/[^\S\n]+/g, ' ').replace(/ ?\n\s*/g, '\n').trim(), images };
}

// 金額。後ろに % や「個」などの単位が付く数は金額とみなさない
const YEN = String.raw`(?:[¥\\] ?)?\d[\d,]*(?:\.\d+)?(?: ?円|(?![\d,.]| ?(?:%|パーセント|個|本|枚|袋|箱|点|g|kg|ml|月|日|年|時|分|つ|倍)))`;
const PRICE = String.raw`(?:[¥\\] ?\d[\d,]*(?: ?円)?|\d[\d,]* ?円)`;
const RULES = [
  // 1,080円(税込)。すぐ後ろに別の金額が続くときは、次の書き方として読む
  { kind: '税込の金額', re: new RegExp(String.raw`${PRICE} ?[(\[【]? ?(?:消費税込|税込|内税)(?!み?[^\d\n。)\]】]{0,8}[¥\d])`, 'g') },
  // 税込1,080円、税込価格:1,080、消費税込みで1,080円
  { kind: '税込の金額', re: new RegExp(String.raw`(?:税込|内税)[^\d\n。]{0,8}${YEN}`, 'g') },
  // 1,080円 / 税込
  { kind: '税込の金額', re: new RegExp(String.raw`${PRICE}[^\d\n。]{0,8}(?:税込|内税)`, 'g') },
  { kind: '税率8%', re: /(?<![\d.,])8(?:\.0)? ?(?:%|パーセント)/g },
  { kind: '1.08での計算', re: /(?<![\d.,])1\.08(?!\d)/g },
  { kind: '軽減税率の説明', re: /軽減税率/g },
];

/** 1つの文章から、税の表記が残っている所を探す。同じ所は1回だけ数える */
export function findMarks(text) {
  const found = [];
  for (const { kind, re } of RULES) for (const m of text.matchAll(re)) {
    const s = m.index, e = s + m[0].length;
    if (found.some((f) => s < f.e && f.s < e)) continue;
    const ls = text.lastIndexOf('\n', s - 1) + 1, le0 = text.indexOf('\n', e), le = le0 < 0 ? text.length : le0;
    const before = text.slice(Math.max(ls, s - 20), s), after = text.slice(e, Math.min(le, e + 20));
    let k = kind, memo = '';
    if (kind === '税率8%') {
      const off = /^ ?(?:off|オフ|引|割|還元|ポイント|増量|配合|含有|以上|以下|未満)/i.test(after);
      if (off || !/税/.test(before + after)) { k = '税以外かもしれない8%'; memo = '値引きや成分の割合なら、直す必要はありません'; }
    } else if (kind === '1.08での計算' && !/税|円|×|\*|x/i.test(before + after)) continue;
    if (kind === '税込の金額' && /送料|手数料|代引|ラッピング|箱代|のし/.test(before + m[0])) memo = '送料や手数料の金額かもしれません。食品とは税率が違うことがあります';
    found.push({ s, e, kind: k, memo, hit: m[0], before: (s - 20 > ls ? '…' : '') + before, after: after + (e + 20 < le ? '…' : '') });
  }
  // 同じ行に「軽減税率8%」のように並ぶときは、8%の方だけ残す
  return found
    .filter((f) => f.kind !== '軽減税率の説明' || !found.some((g) => g.kind === '税率8%' && Math.abs(g.s - f.e) < 12 && !text.slice(f.e, g.s).includes('\n')))
    .sort((a, b) => a.s - b.s);
}

const norm = (h) => String(h).normalize('NFKC').trim().toLowerCase();
const NAME = ['title', '商品名', '商品名称', '品名', 'name', '名前'];
const ID = ['url handle', 'handle', '商品id', '商品コード', '商品番号', '品番', '商品管理番号', 'sku', 'id'];
const pick = (heads, list) => list.map((n) => heads.indexOf(n)).find((i) => i >= 0) ?? -1;

/** 表全体を調べる。rows の1行目は見出し */
export function scanTable(rows) {
  const heads = rows[0].map(norm), name = pick(heads, NAME), id = pick(heads, ID);
  const names = new Map(), products = new Set(), hitProducts = new Set(), seen = new Set(), marks = [];
  let images = 0;
  const imageProducts = new Set();
  rows.slice(1).forEach((r, i) => {
    const code = id >= 0 ? r[id].trim() : '', own = name >= 0 ? r[name].trim() : '';
    const key = code || own || `#${i}`;
    // Shopify は、2つ目以降の種類の行に商品名が入らない。同じ商品の名前を使う
    if (own && !names.has(key)) names.set(key, own);
    products.add(key);
    r.forEach((v, c) => {
      if (!v || c === id) return;
      const t = toText(v);
      if (t.images && !seen.has(`${key}\t${c}\t${v}`)) { seen.add(`${key}\t${c}\t${v}`); images += t.images; imageProducts.add(key); }
      const inCell = new Map();
      for (const m of findMarks(t.text)) {
        const sig = [m.kind, m.before, m.hit, m.after].join('\t'), n = (inCell.get(sig) || 0) + 1;
        inCell.set(sig, n);
        const k = [key, c, sig, n].join('\t');
        if (seen.has(k)) continue; // 色やサイズ違いの行に同じ説明が入っているとき
        seen.add(k); hitProducts.add(key);
        marks.push({ key, code, no: i + 1, column: rows[0][c].trim() || `${c + 1}列目`, ...m });
      }
    });
  });
  for (const m of marks) m.name = names.get(m.key) || m.code || `${m.no}件目`;
  return {
    marks, images, products: products.size, hitProducts: hitProducts.size, imageProducts: imageProducts.size,
    hasDescription: heads.some((h) => /説明|description|body|本文|詳細|コメント|キャッチ/.test(h)),
  };
}
