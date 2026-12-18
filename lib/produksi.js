// Cek absensi produksi: catatan shift & over time dari manager produksi, dicocokkan dengan absensi & lembur HRD.
// Catatan manager disimpan terpisah (produksi/{YYYY-MM}) dan TIDAK PERNAH mengubah absensi/lembur HRD.
// Format mengikuti sheet Production Plan:
// - Shift (bulan kalender): KOSONG = masuk sesuai jadwal. Yang ditulis: 1/2/3/H/T/L = masuk (T telat, L lembur wajib),
//   SH = setengah hari, S/I/A/C/OFF = tidak masuk.
// - Over time: minggu Sabtu–Jumat yang hari Selasanya jatuh di bulan itu (Desember 2026 = 28 Nov – 1 Jan), jam 0–24 kelipatan 0,5.
// - Sel kosong hanya dibandingkan sampai tanggal "sudah diisi s/d" (doc.sd); yang ditulis selalu dibandingkan.
const MASUK = ['1', '2', '3', 'H', 'T', 'L'];
const TIDAK = ['S', 'I', 'A', 'C', 'OFF'];
const KODE_SHIFT = MASUK.concat(TIDAK, ['SH']);
const HADIR_HRD = ['H', 'SH', 'LM', 'LTM'];
const BULAN_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const TGL_RE = /^\d{4}-\d{2}-\d{2}$/;

const pd = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)); };
const iso = (d) => d.toISOString().slice(0, 10);
const tambah = (s, n) => { const d = pd(s); d.setUTCDate(d.getUTCDate() + n); return iso(d); };
const hariDalam = (bulan) => { const [y, m] = bulan.split('-').map(Number); return new Date(Date.UTC(y, m, 0)).getUTCDate(); };
const tglKe = (bulan, d) => bulan + '-' + String(d).padStart(2, '0');

function normShift(v) {
  let s = String(v == null ? '' : v).trim().toUpperCase();
  if (!s) return '';
  s = s.replace(/^([123])[.,]0+$/, '$1');
  return KODE_SHIFT.includes(s) ? s : null;
}
function normOt(v) {
  const s = String(v == null ? '' : v).trim().replace(',', '.');
  if (!s) return 0;
  const n = Number(s);
  if (!isFinite(n) || n < 0 || n > 24 || Math.round(n * 2) !== n * 2) return null;
  return n;
}
// Periode over time: minggu Sabtu–Jumat yang Selasanya di bulan itu.
function rentangOt(bulan) {
  const [y, m] = bulan.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1, 1)); d.setUTCDate(d.getUTCDate() - 7);
  while (d.getUTCDay() !== 6) d.setUTCDate(d.getUTCDate() + 1);
  const minggu = [];
  for (let i = 0; i < 7; i++) { const sab = iso(d); if (+tambah(sab, 3).slice(5, 7) === m) minggu.push(sab); d.setUTCDate(d.getUTCDate() + 7); }
  return { mulai: minggu[0], akhir: tambah(minggu[minggu.length - 1], 6), minggu };
}
// Rentang tanggal yang disentuh bulan itu (bulan kalender + periode over time).
function rentangBulan(bulan) {
  const o = rentangOt(bulan); const a = bulan + '-01', z = tglKe(bulan, hariDalam(bulan));
  return { mulai: o.mulai < a ? o.mulai : a, akhir: o.akhir > z ? o.akhir : z };
}

// Perubahan dari manager: [{id, t:'YYYY-MM-DD', j:'s'|'o', v}] + sd (opsional). Kembalikan {err} atau {list, sd}.
function periksaUbah(q, ctx) {
  const bulan = String(q.bulan || '');
  if (!BULAN_RE.test(bulan)) return { err: 'Bulan tidak valid.' };
  const ubah = Array.isArray(q.ubah) ? q.ubah : [];
  let sd;
  if (q.sd != null && q.sd !== '') {
    sd = String(q.sd); const r = rentangBulan(bulan);
    if (!TGL_RE.test(sd) || sd < bulan + '-01' || sd > r.akhir) return { err: 'Tanggal "sudah diisi s/d" di luar bulan ' + bulan + '.' };
    if (sd > ctx.hariIni) return { err: 'Tanggal "sudah diisi s/d" belum lewat.' };
  }
  if (!ubah.length && sd === undefined) return { err: 'Tidak ada perubahan.' };
  if (ubah.length > 5000) return { err: 'Terlalu banyak perubahan sekaligus.' };
  const ot = rentangOt(bulan); const akhirBln = tglKe(bulan, hariDalam(bulan));
  const list = [];
  for (const u of ubah) {
    const id = String((u && u.id) || ''); const t = String((u && u.t) || ''); const j = u && u.j;
    if (!ctx.kar[id]) return { err: 'Karyawan tidak dikenal.' };
    if (!TGL_RE.test(t)) return { err: 'Tanggal tidak valid.' };
    if (j === 's' && (t < bulan + '-01' || t > akhirBln)) return { err: 'Tanggal di luar bulan ' + bulan + '.' };
    if (j === 'o' && (t < ot.mulai || t > ot.akhir)) return { err: 'Tanggal ' + t + ' di luar periode over time ' + bulan + '.' };
    if (t > ctx.hariIni) return { err: 'Tanggal ' + t + ' belum lewat.' };
    const nm = ctx.kar[id].nama + ' tgl ' + +t.slice(8);
    if (j === 's') {
      const v = normShift(u.v);
      if (v === null) return { err: nm + ': kode shift harus kosong, 1/2/3, H, T, L, SH, S, I, A, C, atau OFF.' };
      list.push({ id, t, j, v });
    } else if (j === 'o') {
      const v = normOt(u.v);
      if (v === null) return { err: nm + ': jam lembur harus angka 0–24 (boleh ,5).' };
      list.push({ id, t, j, v });
    } else return { err: 'Jenis data tidak dikenal.' };
  }
  return { list, sd };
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
// Hasil cocok satu sel shift: 'c' cocok, 'x' beda, '' tidak dibandingkan.
// o = {libur: Minggu/tanggal merah, banding: tanggal <= sudah diisi s/d, hrdAda: HRD sudah mengisi absensi tanggal itu}
function cocokShift(v, kodeHrd, o) {
  v = String(v || '').toUpperCase(); const k = kodeHrd || ''; const h = HADIR_HRD.includes(k);
  if (!v) { if (!o.banding) return ''; if (o.libur) return h ? 'x' : ''; return !k || h ? '' : 'x'; }
  if (!k && !o.hrdAda) return '';
  if (o.libur) { if (MASUK.includes(v) || v === 'SH') return h ? 'c' : 'x'; return h ? 'x' : ''; }
  if (v === 'SH' || k === 'SH') return v === k ? 'c' : 'x';
  if (MASUK.includes(v)) return h ? 'c' : 'x';
  if (!k || h) return 'x';
  return v === k || v === 'OFF' ? 'c' : 'x';
}
// LM/LTM di HRD dicatat sebagai kode (bukan jam), jadi over time berapa pun di hari itu dianggap cocok.
function cocokOt(v, jamHrd, kodeHrd, o) {
  const a = +v || 0, b = +jamHrd || 0;
  if (!a && !o.banding) return '';
  if (kodeHrd === 'LM' || kodeHrd === 'LTM') return a > 0 ? 'c' : 'x';
  if (!a && !b) return '';
  return a === b ? 'c' : 'x';
}
// Gabungkan absensi/lembur HRD dari beberapa dokumen periode (periode payroll melewati batas bulan) untuk rentang bulan itu.
function hrdBulan(periods, bulan, ids) {
  const r = rentangBulan(bulan); const abs = {}, lem = {}; const ok = (t) => t >= r.mulai && t <= r.akhir; const ada = new Set();
  periods.forEach((p) => {
    Object.entries((p || {}).absensi || {}).forEach(([, row]) => Object.keys(row || {}).forEach((t) => { if (ok(t) && row[t]) ada.add(t); }));
    ids.forEach((id) => {
      const a = ((p || {}).absensi || {})[id] || {}; const l = ((p || {}).lembur || {})[id] || {};
      Object.keys(a).forEach((t) => { if (ok(t) && a[t]) (abs[id] = abs[id] || {})[t] = a[t]; });
      Object.keys(l).forEach((t) => { if (ok(t) && +l[t]) (lem[id] = lem[id] || {})[t] = +l[t]; });
    });
  });
  return { abs, lem, ada: [...ada].sort() };
}
// Karyawan yang dicocokkan: yang masuk daftar manager (punya grup) + yang punya isian di bulan itu.
function idsBanding(doc, atur, karIds) {
  const ada = new Set(karIds); const g = (atur && atur.grup) || {};
  return [...new Set(Object.keys(g).filter((id) => g[id] && ada.has(id)).concat(Object.keys(doc.shift || {}), Object.keys(doc.ot || {})))];
}
// Daftar selisih (sampai hari ini). libur = daftar tanggal merah.
function selisih(doc, hrd, ids, bulan, hariIni, libur) {
  const out = []; const n = hariDalam(bulan); const sd = doc.sd || ''; const lib = new Set(libur || []); const ada = new Set(hrd.ada || []);
  const ot = rentangOt(bulan);
  ids.forEach((id) => {
    for (let d = 1; d <= n; d++) {
      const t = tglKe(bulan, d); if (t > hariIni) break;
      const kode = ((hrd.abs[id] || {})[t]) || ''; const sv = ((doc.shift || {})[id] || {})[t] || '';
      const o = { libur: pd(t).getUTCDay() === 0 || lib.has(t), banding: !!sd && t <= sd, hrdAda: ada.has(t) };
      if (cocokShift(sv, kode, o) === 'x') out.push({ id, t, j: 's', hrd: kode, mgr: sv });
    }
    for (let t = ot.mulai; t <= ot.akhir && t <= hariIni; t = tambah(t, 1)) {
      const kode = ((hrd.abs[id] || {})[t]) || ''; const ov = ((doc.ot || {})[id] || {})[t] || 0; const hj = ((hrd.lem[id] || {})[t]) || 0;
      if (cocokOt(ov, hj, kode, { banding: !!sd && t <= sd }) === 'x') out.push({ id, t, j: 'o', hrd: kode === 'LM' || kode === 'LTM' ? kode : hj, mgr: ov });
    }
  });
  return out;
}
// Susunan daftar (dari Atur daftar / tempelan sheet): grup, jabatan/mesin, urutan, dan nama di sheet yang sudah dipilih (alias).
function periksaAtur(q, ids) {
  const s = (v, n) => String(v == null ? '' : v).trim().slice(0, n);
  const obj = (x) => (x && typeof x === 'object' && !Array.isArray(x) ? x : {});
  const grup = {}, mesin = {}, urut = {}, alias = {};
  Object.entries(obj(q.grup)).forEach(([k, v]) => { const t = s(v, 40); if (ids.has(k) && t) grup[k] = t; });
  Object.entries(obj(q.mesin)).forEach(([k, v]) => { const t = s(v, 40); if (ids.has(k) && t) mesin[k] = t; });
  Object.entries(obj(q.urut)).forEach(([k, v]) => { const n = Math.round(+v); if (ids.has(k) && isFinite(n) && n >= 0 && n <= 99999) urut[k] = n; });
  Object.entries(obj(q.alias)).slice(0, 2000).forEach(([k, v]) => { const kk = s(k, 60); const vv = String(v || ''); if (kk && (vv === '-' || ids.has(vv))) alias[kk] = vv; });
  return { grup, mesin, urut, alias };
}

module.exports = { MASUK, TIDAK, KODE_SHIFT, HADIR_HRD, BULAN_RE, normShift, normOt, hariDalam, rentangOt, rentangBulan, periksaUbah, terapkan, cocokShift, cocokOt, hrdBulan, idsBanding, selisih, periksaAtur };
