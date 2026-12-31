// VBA やバッチの文字から、VBScript に頼る書き方を探す。
export const KINDS = {
  regexp: { label: '正規表現（RegExp）', then: 'Microsoft 365 のバージョン2508以降なら動く。それより古い版では、VBScriptが無効のWindowsで止まる' },
  vbs: { label: '.vbs の呼び出し', then: 'VBScriptが無効のWindowsでは、呼び出した .vbs が動かない。VBAかPowerShellに移す' },
  engine: { label: 'VBScriptを直接使う', then: 'VBScriptのエンジンを使う書き方。無効にしたWindowsで試して確かめる' },
};
const RULES = [
  ['regexp', /\b(?:Create|Get)Object\s*\(\s*(?:,\s*)?"VBScript\.RegExp[^"]*"/i],
  ['regexp', /\bVBScript_RegExp_(?:55|10)\b/i],
  ['vbs', /\.vbs\b/i],
  ['vbs', /\b[cw]script(?:\.exe)?\s+\S/i, true],
  ['engine', /\b(?:MSScriptControl\.)?ScriptControl\b/i],
  ['engine', /"VBScript"|\bvbscript:/i],
];

/** VBA の行末コメントを落とす。文字列の中の ' は残す */
export function stripComment(line) {
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '"') quoted = !quoted;
    else if (!quoted && line[i] === "'") return line.slice(0, i);
    else if (!quoted && /^rem(\s|$)/i.test(line.slice(i)) && /(^|:)\s*$/.test(line.slice(0, i))) return line.slice(0, i);
  }
  return line;
}
const strings = (line) => (line.match(/"(?:[^"]|"")*"/g) || []).join(' ');

/** VBA のコード。行番号は VBE の画面と同じ（隠れている Attribute の行は数えない） */
export function scanCode(code, where = '') {
  const hits = [], lines = code.split(/\r\n|\r|\n/).filter((l) => !/^Attribute\s+[\w.]+\s*=/i.test(l));
  for (let i = 0; i < lines.length; i++) {
    const no = i + 1;
    let text = lines[i];
    while (/(^|\s)_\s*$/.test(text) && i + 1 < lines.length) text = text.replace(/_\s*$/, '') + lines[++i].trim();
    const body = stripComment(text), found = new Set();
    for (const [kind, re, inString] of RULES) if (!found.has(kind) && re.test(inString ? strings(body) : body)) { found.add(kind); hits.push({ kind, where, line: no, text: text.trim() }); }
  }
  return hits;
}

/** バッチや PowerShell。行ごとに .vbs などを探す */
export function scanScript(code) {
  const hits = [];
  code.split(/\r\n|\r|\n/).forEach((l, i) => {
    if (/^\s*(@?rem\s|::|#)/i.test(l)) return;
    const kind = /\.vbs\b/i.test(l) ? 'vbs' : /\bvbscript(:|\.regexp)|\/\/e:vbscript/i.test(l) ? 'engine' : null;
    if (kind) hits.push({ kind, where: '', line: i + 1, text: l.trim() });
  });
  return hits;
}

/** 参照設定。VBScript の正規表現と Script Control だけを見る */
export function scanRefs(refs) {
  const hits = [];
  for (const r of refs) {
    const kind = /3F4DACA[07]-160D-11D2-A8E9-00104B365C9F|vbscript\.dll/i.test(r) ? 'regexp' : /0E59F1D2-1FBE-11D0-8FF2-00A0D10038BC|msscript\.ocx/i.test(r) ? 'engine' : null;
    if (kind && !hits.some((h) => h.kind === kind)) hits.push({ kind, where: '参照設定', line: null, text: r.split('#').filter(Boolean).pop().replace(/\0/g, '') });
  }
  return hits;
}
export const scanProject = ({ modules, refs }) => [...scanRefs(refs), ...modules.flatMap((m) => scanCode(m.code, m.name))];
