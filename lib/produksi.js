// Cek absensi produksi: catatan shift & over time dari manager produksi, dicocokkan dengan absensi & lembur HRD.
// Catatan manager disimpan terpisah (produksi/{YYYY-MM}) dan TIDAK PERNAH mengubah absensi/lembur HRD.
// Shift: 1 / 2 / 3 / H = masuk; S, I, C, A, L, OFF atau kosong = tidak masuk. Over time: jam (0–24, kelipatan 0,5).
const MASUK = ['1', '2', '3', 'H'];
const KODE_SHIFT = MASUK.concat(['S', 'I', 'C', 'A', 'L', 'OFF']);
const HADIR_HRD = ['H', 'SH', 'LM', 'LTM'];
const BULAN_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const TGL_RE = /^\d{4}-\d{2}-\d{2}$/;

function normShift(v) {
  const s = String(v == null ? '' : v).trim().toUpperCase();
  if (!s) return '';
  return KODE_SHIFT.includes(s) ? s : null;
}
function normOt(v) {
  const s = String(v == null ? '' : v).trim().replace(',', '.');
  if (!s) return 0;
  const n = Number(s);
  if (!isFinite(n) || n < 0 || n > 24 || Math.round(n * 2) !== n * 2) return null;
  return n;
}
const hariDalam = (bulan) => { const [y, m] = bulan.split('-').map(Number); return new Date(Date.UTC(y, m, 0)).getUTCDate(); };

// Perubahan dari manager: [{id, t:'YYYY-MM-DD', j:'s'|'o', v}]. Kembalikan {err} atau {list} yang sudah dinormalkan.
function periksaUbah(q, ctx) {
  const bulan = String(q.bulan || '');
  if (!BULAN_RE.test(bulan)) return { err: 'Bulan tidak valid.' };
  const ubah = Array.isArray(q.ubah) ? q.ubah : [];
  if (!ubah.length) return { err: 'Tidak ada perubahan.' };
  if (ubah.length > 3000) return { err: 'Terlalu banyak perubahan sekaligus.' };
  const list = [];
  for (const u of ubah) {
    const id = String((u && u.id) || ''); const t = String((u && u.t) || ''); const j = u && u.j;
    if (!ctx.kar[id]) return { err: 'Karyawan tidak dikenal.' };
    if (!TGL_RE.test(t) || t.slice(0, 7) !== bulan || +t.slice(8) < 1 || +t.slice(8) > hariDalam(bulan)) return { err: 'Tanggal di luar bulan ' + bulan + '.' };
    if (t > ctx.hariIni) return { err: 'Tanggal ' + t + ' belum lewat.' };
    if (j === 's') {
      const v = normShift(u.v);
      if (v === null) return { err: ctx.kar[id].nama + ' tgl ' + +t.slice(8) + ': isi shift 1, 2, 3, H, atau S/I/C/A/L/OFF.' };
      list.push({ id, t, j, v });
    } else if (j === 'o') {
      const v = normOt(u.v);
      if (v === null) return { err: ctx.kar[id].nama + ' tgl ' + +t.slice(8) + ': jam lembur harus angka 0–24 (boleh ,5).' };
      list.push({ id, t, j, v });
    } else return { err: 'Jenis data tidak dikenal.' };
  }
  return { list };
}
// Terapkan ke dokumen bulan {shift:{id:{t:v}}, ot:{id:{t:n}}}; nilai kosong/0 dihapus.
function terapkan(doc, list) {
  const d = { shift: Object.assign({}, doc.shift), ot: Object.assign({}, doc.ot) };
  list.forEach((x) => {
    const k = x.j === 's' ? 'shift' : 'ot'; const row = Object.assign({}, d[k][x.id]);
    if (x.v === '' || x.v === 0) delete row[x.t]; else row[x.t] = x.v;
    if (Object.keys(row).length) d[k][x.id] = row; else delete d[k][x.id];
  });
  return d;
}
// Hasil cocok satu sel: 'c' cocok, 'x' beda, '' tidak ada data di kedua sisi.
function cocokShift(v, kodeHrd) {
  const m = v ? MASUK.includes(v) : false; const h = kodeHrd || '';
  if (!v && !h) return '';
  if (!h) return m ? 'x' : '';
  return HADIR_HRD.includes(h) === m ? 'c' : 'x';
}
// LM/LTM di HRD dicatat sebagai kode (bukan jam), jadi over time berapa pun di hari itu dianggap cocok.
function cocokOt(v, jamHrd, kodeHrd) {
  const a = +v || 0, b = +jamHrd || 0;
  if (kodeHrd === 'LM' || kodeHrd === 'LTM') return a > 0 ? 'c' : 'x';
  if (!a && !b) return '';
  return a === b ? 'c' : 'x';
}
// Gabungkan absensi/lembur HRD dari beberapa dokumen periode (periode payroll bisa melewati batas bulan) untuk tanggal di bulan itu.
function hrdBulan(periods, bulan, ids) {
  const abs = {}, lem = {}; const ok = (t) => String(t).slice(0, 7) === bulan;
  periods.forEach((p) => {
    ids.forEach((id) => {
      const a = ((p || {}).absensi || {})[id] || {}; const l = ((p || {}).lembur || {})[id] || {};
      Object.keys(a).forEach((t) => { if (ok(t) && a[t]) (abs[id] = abs[id] || {})[t] = a[t]; });
      Object.keys(l).forEach((t) => { if (ok(t) && +l[t]) (lem[id] = lem[id] || {})[t] = +l[t]; });
    });
  });
  return { abs, lem };
}
// Daftar selisih untuk bulan itu (sampai hari ini).
// Hanya karyawan yang punya isian (shift atau over time) di bulan itu yang dicocokkan; yang belum diisi sama sekali dilewati.
function selisih(doc, hrd, ids, bulan, hariIni) {
  const out = []; const n = hariDalam(bulan);
  ids.filter((id) => adaIsian(doc, id)).forEach((id) => {
    for (let d = 1; d <= n; d++) {
      const t = bulan + '-' + String(d).padStart(2, '0'); if (t > hariIni) break;
      const kode = ((hrd.abs[id] || {})[t]) || ''; const sv = ((doc.shift || {})[id] || {})[t] || '';
      const ov = ((doc.ot || {})[id] || {})[t] || 0; const hj = ((hrd.lem[id] || {})[t]) || 0;
      // Selisih shift hanya dihitung bila manager sudah mengisi sesuatu untuk orang itu di hari itu atau sesudahnya, supaya hari yang belum dicatat tidak dianggap beda.
      if (cocokShift(sv, kode) === 'x' && (sv || adaCatatan(doc, id, t))) out.push({ id, t, j: 's', hrd: kode, mgr: sv });
      if (cocokOt(ov, hj, kode) === 'x' && (ov || adaCatatan(doc, id, t))) out.push({ id, t, j: 'o', hrd: kode === 'LM' || kode === 'LTM' ? kode : hj, mgr: ov });
    }
  });
  return out;
}
// Manager dianggap sudah mencatat tanggal t bila ada isian shift untuk siapa pun di tanggal itu.
function adaCatatan(doc, id, t) { return Object.values(doc.shift || {}).some((r) => r && r[t]); }
function adaIsian(doc, id) { return Object.keys((doc.shift || {})[id] || {}).length > 0 || Object.keys((doc.ot || {})[id] || {}).length > 0; }

module.exports = { MASUK, KODE_SHIFT, HADIR_HRD, BULAN_RE, normShift, normOt, hariDalam, periksaUbah, terapkan, cocokShift, cocokOt, hrdBulan, selisih };
