// zip の読み書き。書くときは圧縮しない（写真はもともと圧縮済みのため）
const TABLE = Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
export function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = TABLE[(c ^ bytes[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** zip の中のファイルを返す。[{ name, bytes }]。want を渡すと、その名前だけを読む */
export async function readZip(buffer, want = () => true) {
  const v = new DataView(buffer), u = new Uint8Array(buffer);
  let e = buffer.byteLength - 22;
  while (e >= 0 && v.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) throw new Error('zipとして読めませんでした');
  const count = v.getUint16(e + 10, true), files = [];
  let p = v.getUint32(e + 16, true);
  for (let i = 0; i < count; i++) {
    if (p + 46 > buffer.byteLength || v.getUint32(p, true) !== 0x02014b50) throw new Error('zipの目次が壊れています');
    const method = v.getUint16(p + 10, true), crc = v.getUint32(p + 16, true), size = v.getUint32(p + 20, true);
    const nameLen = v.getUint16(p + 28, true), at = v.getUint32(p + 42, true);
    const name = new TextDecoder().decode(u.subarray(p + 46, p + 46 + nameLen));
    p += 46 + nameLen + v.getUint16(p + 30, true) + v.getUint16(p + 32, true);
    if (name.endsWith('/') || !want(name)) continue;
    const start = at + 30 + v.getUint16(at + 26, true) + v.getUint16(at + 28, true);
    let bytes = u.slice(start, start + size);
    if (method === 8) bytes = new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer());
    else if (method !== 0) throw new Error(`${name} は読めない圧縮形式です`);
    if (crc32(bytes) !== crc) throw new Error(`${name} が壊れています。もう一度ダウンロードしてください`);
    files.push({ name, bytes });
  }
  return files;
}

/** 1つずつ足して、最後に Blob にする。4GB を超える zip は作らない */
export class ZipWriter {
  constructor(date = new Date()) {
    this.parts = []; this.dir = []; this.at = 0; this.count = 0;
    this.time = (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1);
    this.day = ((date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  }
  add(name, data) {
    const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data;
    const n = new TextEncoder().encode(name);
    if (this.at + bytes.length > 0xf0000000 || this.count >= 65000) throw new Error('大きすぎるため、1つのzipに入りません');
    const common = (v, o) => {
      v.setUint16(o, 20, true); v.setUint16(o + 2, 0x800, true); v.setUint16(o + 4, 0, true);
      v.setUint16(o + 6, this.time, true); v.setUint16(o + 8, this.day, true);
      v.setUint32(o + 10, crc, true); v.setUint32(o + 14, bytes.length, true); v.setUint32(o + 18, bytes.length, true);
      v.setUint16(o + 22, n.length, true);
    };
    const crc = crc32(bytes);
    const h = new DataView(new ArrayBuffer(30)); h.setUint32(0, 0x04034b50, true); common(h, 4);
    const d = new DataView(new ArrayBuffer(46)); d.setUint32(0, 0x02014b50, true); d.setUint16(4, 20, true); common(d, 6); d.setUint32(42, this.at, true);
    // Blob にしておくと、大きいときにブラウザがメモリの外へ逃がせる
    this.parts.push(new Blob([h.buffer, n, bytes])); this.dir.push(d.buffer, n);
    this.at += 30 + n.length + bytes.length; this.count++;
  }
  finish() {
    const dir = new Blob(this.dir), e = new DataView(new ArrayBuffer(22));
    e.setUint32(0, 0x06054b50, true); e.setUint16(8, this.count, true); e.setUint16(10, this.count, true);
    e.setUint32(12, dir.size, true); e.setUint32(16, this.at, true);
    return new Blob([...this.parts, dir, e.buffer], { type: 'application/zip' });
  }
}
