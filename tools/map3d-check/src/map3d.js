// Excel のブックから「3D マップ」のツアーを探す。ブックの中の customXml に、名前・説明・縮小画像が入っている。
import { readZip } from '../../ownd-backup/src/zip.js';

const NS = 'http://microsoft.data.visualization.Client.Excel/1.0';
const xmlText = (b) => new TextDecoder(b[0] === 0xff && b[1] === 0xfe ? 'utf-16le' : b[0] === 0xfe && b[1] === 0xff ? 'utf-16be' : 'utf-8').decode(b);
const plain = (s) => s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>|&(?:#x([\da-f]+)|#(\d+)|(lt|gt|amp|quot|apos));/gi, (all, cdata, hex, dec, name) => {
  if (cdata !== undefined) return cdata;
  if (name) return { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" }[name.toLowerCase()];
  const n = parseInt(hex || dec, hex ? 16 : 10);
  return n <= 0x10ffff ? String.fromCodePoint(n) : all;
});
const inner = (xml, tag) => plain(xml.match(new RegExp(`<(?:\\w+:)?${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</(?:\\w+:)?${tag}>`))?.[1] ?? '').trim();

/** 縮小画像。中身の先頭を見て、画像と分かるものだけ data: の形で返す */
export function picture(base64) {
  const s = base64.replace(/\s/g, '');
  const type = /^iVBORw0KGgo/.test(s) ? 'png' : /^\/9j\//.test(s) ? 'jpeg' : /^R0lGOD/.test(s) ? 'gif' : /^Qk/.test(s) ? 'bmp' : null;
  return type && /^[A-Za-z0-9+/]+=*$/.test(s) ? `data:image/${type};base64,${s}` : '';
}

/** customXml の1つから、ツアーを取り出す。3D マップのものでなければ空 */
export function readTours(xml) {
  if (!xml.includes(`"${NS}"`) && !xml.includes(`'${NS}'`)) return [];
  return [...xml.matchAll(/<(?:\w+:)?Tour(\s(?:"[^"]*"|'[^']*'|[^>"'])*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?Tour>)/g)].map(([, attrs, body = '']) => {
    const name = attrs.match(/\sName\s*=\s*(?:"([^"]*)"|'([^']*)')/);
    return { name: plain(name?.[1] ?? name?.[2] ?? '').trim(), description: inner(body, 'Description'), image: picture(inner(body, 'Image')) };
  });
}

/** ブック1つ。{ tours, by, at }。読めないときは理由付きで投げる */
export async function readBook(buffer) {
  const u = new Uint8Array(buffer);
  if (u[0] === 0xd0 && u[1] === 0xcf) throw new Error('暗号化されています。開くときのパスワードや秘密度ラベルを外したコピーで調べてください');
  if (u[0] !== 0x50 || u[1] !== 0x4b) throw new Error('Excelのファイルとして読めませんでした');
  const files = await readZip(buffer, (n) => /^\/?(customXml\/item\d+\.xml|docProps\/core\.xml|\[Content_Types\]\.xml)$/i.test(n));
  if (!files.some((f) => /Content_Types/i.test(f.name))) throw new Error('Excelのファイルとして読めませんでした');
  const core = files.find((f) => /core\.xml$/i.test(f.name)), info = core ? xmlText(core.bytes) : '';
  return {
    tours: files.filter((f) => /item\d+\.xml$/i.test(f.name)).flatMap((f) => readTours(xmlText(f.bytes))),
    by: inner(info, 'lastModifiedBy'), at: inner(info, 'modified'),
  };
}
