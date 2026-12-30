// 新しい町字CSV（mt_machiaza）の1行を、これまでの列（mt_town / mt_town_pos）に直す。
// 仕様: https://www.digital.go.jp/policies/base_registry_address/csv-format-change/summary

export const OLD_COLUMNS = ('lg_code,machiaza_id,machiaza_type,pref,pref_kana,pref_roma,county,county_kana,county_roma,'
  + 'city,city_kana,city_roma,ward,ward_kana,ward_roma,oaza_cho,oaza_cho_kana,oaza_cho_roma,chome,chome_kana,chome_number,'
  + 'koaza,koaza_kana,koaza_roma,machiaza_dist,rsdt_addr_flg,rsdt_addr_mtd_code,oaza_cho_aka_flg,koaza_aka_code,'
  + 'oaza_cho_gsi_uncmn,koaza_gsi_uncmn,status_flg,wake_num_flg,efct_date,ablt_date,src_code,post_code,remarks').split(',');

export const POS_COLUMNS = ('lg_code,machiaza_id,rsdt_addr_flg,rep_lon,rep_lat,rep_srid,rep_scale,rep_src_code,plygn_fname,'
  + 'plygn_kcode,plygn_fmt,plygn_srid,plygn_scale,plygn_src_code,pos_oaza_cho_chome_code,pos_data_mnt_year,'
  + 'cns_bnd_s_area_kcode,cns_bnd_year').split(',');

const NEEDED = ('lg_code,machiaza_id,machiaza_type_code,pref,pref_kana,pref_roma,county,county_kana,county_roma,city,city_kana,'
  + 'city_roma,ward,ward_kana,ward_roma,kyoto_st,kyoto_st_kana,kyoto_st_roma,oaza_cho,oaza_cho_kana,oaza_cho_roma,chome,'
  + 'chome_kana,chome_number,koaza,koaza_kana,koaza_roma,oaza_cho_dist,koaza_dist,rsdt_addr_code,rsdt_addr_type_code,'
  + 'oaza_cho_aka_flg,koaza_aka_flg,status_flg,kiban_flg,efct_date,ablt_date,rep_lon,rep_lat').split(',');

export function parseLine(line) {
  if (!line.includes('"')) return line.split(',');
  const out = [];
  let cell = '', quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quoted) {
      if (c !== '"') cell += c;
      else if (line[i + 1] === '"') { cell += '"'; i++; }
      else quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === ',') { out.push(cell); cell = ''; }
    else cell += c;
  }
  if (quoted) throw new Error('引用符が閉じていない行があります（セルの中の改行には対応していません）');
  out.push(cell);
  return out;
}

export const toLine = (cells) => cells.map((c) => (/[",\r\n]/.test(c) ? `"${c.replaceAll('"', '""')}"` : c)).join(',');

/** 見出しを確かめて、行を { town, pos, notes } に直す関数を返す。town と pos は行の配列。 */
export function createConverter(header) {
  const names = header.map((h, i) => (i ? h : h.replace(/^\uFEFF/, '')));
  const missing = NEEDED.filter((n) => !names.includes(n));
  if (missing.length) {
    const old = names.includes('machiaza_type') && names.includes('rsdt_addr_flg');
    throw new Error(old ? 'すでに旧フォーマット（mt_town）の見出しです' : `見出しに次の列がありません: ${missing.join(', ')}`);
  }

  return (cells) => {
    if (cells.length !== names.length) throw new Error(`列の数が見出しと違います（見出し${names.length}、この行${cells.length}）`);
    const r = Object.fromEntries(names.map((n, i) => [n, cells[i]]));
    const notes = [];
    const code = (column, table) => {
      if (Object.hasOwn(table, r[column])) return table[r[column]];
      notes.push(`${column} に仕様にない値「${r[column]}」`);
      return '';
    };

    const o = Object.fromEntries(OLD_COLUMNS.map((n) => [n, r[n] ?? '']));
    // 京都の通り名は、旧フォーマットでは小字（区分3・通称コード2）として入っていた
    o.machiaza_type = code('machiaza_type_code', { 1: '1', 2: '2', 3: '3', 4: '4', 5: '5', 6: '3' });
    o.koaza_aka_code = code('koaza_aka_flg', { 0: '0', 1: '1', '': '0' });
    if (r.kyoto_st) {
      if (r.koaza) notes.push('小字名と京都通り名の両方あり（小字名だけを残した）');
      else {
        o.koaza = r.kyoto_st;
        o.koaza_kana = r.kyoto_st_kana;
        o.koaza_roma = r.kyoto_st_roma;
        o.koaza_aka_code = '2';
      }
    }
    if (r.oaza_cho_dist && r.koaza_dist) notes.push('同一大字と同一小字の識別情報が両方あり（machiaza_dist は空欄にした）');
    else o.machiaza_dist = r.oaza_cho_dist || r.koaza_dist;
    // 「確認済み」は旧の1（該当）と2（非該当）のどちらか分からない
    o.status_flg = code('status_flg', { 0: '0', 1: '' });
    o.wake_num_flg = code('kiban_flg', { 0: '2', 1: '1', '': '0' });

    const method = code('rsdt_addr_type_code', { 1: '1', 2: '2', '': '0' });
    // 混在（2）は、旧フォーマットと同じく0の行、1の行の順に分ける
    const flags = code('rsdt_addr_code', { 0: ['0'], 1: ['1'], 2: ['0', '1'] }) || [''];
    const town = [], pos = [];
    for (const flag of flags) {
      o.rsdt_addr_flg = flag;
      o.rsdt_addr_mtd_code = flag === '0' ? '0' : method;
      town.push(OLD_COLUMNS.map((n) => o[n]));
      const p = { lg_code: r.lg_code, machiaza_id: r.machiaza_id, rsdt_addr_flg: flag, rep_lon: r.rep_lon, rep_lat: r.rep_lat };
      pos.push(POS_COLUMNS.map((n) => p[n] ?? ''));
    }
    return { town, pos, notes };
  };
}
