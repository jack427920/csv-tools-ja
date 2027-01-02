// Office のファイルから VBA の文字を取り出す。形式は MS-CFB と MS-OVBA の公開仕様による。実行はしない。
import { readZip } from '../../ownd-backup/src/zip.js';

/** 古い Office 形式（CFB）の中のファイルを { 'VBA/dir': bytes } の形で返す */
export function readCfb(u) {
  const v = new DataView(u.buffer, u.byteOffset, u.byteLength), END = 0xfffffffa;
  const size = 1 << v.getUint16(30, true), mini = 1 << v.getUint16(32, true), cutoff = v.getUint32(56, true);
  const at = (n) => (n + 1) * size;
  const limit = Math.ceil(u.length / size) + 1;
  const fatAt = [];
  for (let i = 0; i < 109; i++) fatAt.push(v.getUint32(76 + i * 4, true));
  for (let d = v.getUint32(68, true), k = 0; d < END && k < limit; k++) {
    for (let i = 0; i < size / 4 - 1; i++) fatAt.push(v.getUint32(at(d) + i * 4, true));
    d = v.getUint32(at(d) + size - 4, true);
  }
  const fat = [];
  for (const s of fatAt) if (s < END) for (let i = 0; i < size / 4; i++) { const p = at(s) + i * 4; fat.push(p + 4 <= u.length ? v.getUint32(p, true) : 0xffffffff); }
  const join = (list) => { const out = new Uint8Array(list.reduce((n, b) => n + b.length, 0)); let p = 0; for (const b of list) { out.set(b, p); p += b.length; } return out; };
  const chain = (s, table, get) => {
    const list = [];
    for (let k = 0; s < END; k++) { if (k > table.length || table[s] === undefined) throw new Error('ファイルの中の目次が壊れています'); list.push(get(s)); s = table[s]; }
    return join(list);
  };
  const read = (s) => chain(s, fat, (n) => u.subarray(at(n), at(n) + size));
  const dir = read(v.getUint32(48, true)), dv = new DataView(dir.buffer);
  const miniFatBytes = v.getUint32(64, true) ? read(v.getUint32(60, true)) : new Uint8Array(0), mv = new DataView(miniFatBytes.buffer);
  const miniFat = Array.from({ length: miniFatBytes.length / 4 }, (_, i) => mv.getUint32(i * 4, true));
  const entry = (i) => {
    const p = i * 128, len = dv.getUint16(p + 64, true);
    return { name: new TextDecoder('utf-16le').decode(dir.subarray(p, p + Math.max(0, len - 2))), type: dir[p + 66], left: dv.getUint32(p + 68, true), right: dv.getUint32(p + 72, true), child: dv.getUint32(p + 76, true), start: dv.getUint32(p + 116, true), size: dv.getUint32(p + 120, true) };
  };
  const root = entry(0), box = root.start < END ? read(root.start) : new Uint8Array(0);
  const files = {}, seen = new Set(), todo = [[root.child, '']];
  while (todo.length) {
    const [i, path] = todo.pop();
    if (i >= dir.length / 128 || seen.has(i)) continue;
    seen.add(i);
    const e = entry(i), name = path + e.name;
    todo.push([e.left, path], [e.right, path]);
    if (e.type === 1) todo.push([e.child, name + '/']);
    // 中身は使うときに読む（大きいブックの本体は読まない）
    else if (e.type === 2) Object.defineProperty(files, name, { enumerable: true, get: () => (e.size === 0 ? new Uint8Array(0) : e.size < cutoff ? chain(e.start, miniFat, (n) => box.subarray(n * mini, (n + 1) * mini)) : read(e.start)).subarray(0, e.size) });
  }
  return files;
}

/** MS-OVBA 2.4.1 の圧縮を戻す */
export function decompress(b) {
  if (b[0] !== 1) throw new Error('マクロの圧縮形式が読めません');
  const out = [];
  for (let p = 1; p + 2 <= b.length;) {
    const head = b[p] | (b[p + 1] << 8), end = Math.min(b.length, p + (head & 0xfff) + 3), start = out.length;
    p += 2;
    if (!(head & 0x8000)) { while (p < end) out.push(b[p++]); continue; }
    while (p < end) {
      const flags = b[p++];
      for (let i = 0; i < 8 && p < end; i++) {
        if (!(flags >> i & 1)) { out.push(b[p++]); continue; }
        const token = b[p] | (b[p + 1] << 8); p += 2;
        let bits = 4; while ((1 << bits) < out.length - start) bits++;
        const len = (token & (0xffff >> bits)) + 3, back = (token >> (16 - bits)) + 1;
        if (back > out.length - start) throw new Error('マクロの圧縮が壊れています');
        for (let k = 0; k < len; k++) out.push(out[out.length - back]);
      }
    }
  }
  return Uint8Array.from(out);
}

const PAGES = { 932: 'shift_jis', 10001: 'shift_jis', 936: 'gbk', 949: 'euc-kr', 950: 'big5', 874: 'windows-874', 65001: 'utf-8' };

/** CFB の中の VBA を { modules: [{ name, code }], refs: [文字列] } で返す。なければ null */
export function readProject(files) {
  const names = Object.keys(files), dirName = names.find((n) => /(^|\/)VBA\/dir$/i.test(n));
  if (!dirName) return null;
  const base = dirName.slice(0, -3), d = decompress(files[dirName]), v = new DataView(d.buffer);
  let dec = new TextDecoder('windows-1252'), cur = null;
  const modules = [], refs = [];
  for (let p = 0; p + 6 <= d.length;) {
    const id = v.getUint16(p, true), size = id === 9 ? 6 : v.getUint32(p + 2, true), data = d.subarray(p + 6, p + 6 + size);
    p += 6 + size;
    if (id === 3) { const n = data[0] | (data[1] << 8); dec = new TextDecoder(PAGES[n] || (n >= 1250 && n <= 1258 ? `windows-${n}` : 'windows-1252')); }
    else if (id === 0x0d || id === 0x2f || id === 0x30 || id === 0x33) refs.push(dec.decode(data));
    // 0x0e はほかのブックへの参照設定。前の4バイトは長さ
    else if (id === 0x0e) refs.push(dec.decode(data.subarray(4)));
    else if (id === 0x19) modules.push(cur = { name: dec.decode(data) });
    else if (id === 0x47 && cur) cur.name = new TextDecoder('utf-16le').decode(data);
    else if (id === 0x1a && cur) cur.stream = dec.decode(data);
    else if (id === 0x32 && cur) cur.stream = new TextDecoder('utf-16le').decode(data);
    else if (id === 0x31 && cur) cur.offset = new DataView(data.buffer, data.byteOffset).getUint32(0, true);
    else if (id === 0x10) break;
  }
  for (const m of modules) {
    const key = names.find((n) => n.toLowerCase() === (base + m.stream).toLowerCase());
    if (!key) throw new Error(`モジュール ${m.name} が見つかりません`);
    m.code = dec.decode(decompress(files[key].subarray(m.offset)));
  }
  return { modules: modules.map(({ name, code }) => ({ name, code })), refs };
}

/** Office のファイル1つ。マクロがなければ null。読めないときは理由付きで投げる */
export async function readOffice(buffer) {
  const u = new Uint8Array(buffer);
  if (u[0] === 0x50 && u[1] === 0x4b) {
    const bin = (await readZip(buffer)).find((f) => /(^|\/)vbaProject\.bin$/i.test(f.name));
    return bin ? readProject(readCfb(bin.bytes)) : null;
  }
  if (u.length < 512 || u[0] !== 0xd0 || u[1] !== 0xcf) throw new Error('Office のファイルとして読めませんでした');
  const files = readCfb(u), names = Object.keys(files);
  if (names.includes('EncryptedPackage')) throw new Error('開くときのパスワードが付いています。外したコピーで調べてください');
  if (names.includes('PowerPoint Document')) throw new Error('古い PowerPoint 形式（.ppt）は読めません。.pptm で保存し直してください');
  return readProject(files);
}
