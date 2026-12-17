// Aturan pengajuan cuti/sakit/izin dan SPKL dari form karyawan (/form). Dipakai api/pengajuan.js dan dites di tests/pengajuan.test.js.
const MS = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
const HARI = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
const JENIS = { cuti: 'Cuti tahunan', sakit: 'Sakit', izin: 'Izin', lembur: 'SPKL lembur' };
const TIPE_LEMBUR = { jam: 'Lembur per jam', LM: 'Lembur hari Minggu', LTM: 'Lembur tanggal merah' };
const MIN_CUTI_HARI = 7; // cuti tahunan diajukan paling lambat H-7
const MAX_HARI = 30;

const pad = (n) => String(n).padStart(2, '0');
const parse = (s) => { const [y, m, d] = String(s).slice(0, 10).split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)); };
const iso = (d) => d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate());
const isIso = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || '')) && iso(parse(s)) === s;
const fmtD = (s) => { const d = parse(s); return d.getUTCDate() + ' ' + MS[d.getUTCMonth()] + ' ' + d.getUTCFullYear(); };
const hariTgl = (s) => HARI[parse(s).getUTCDay()] + ', ' + fmtD(s);
const addDays = (s, n) => { const d = parse(s); d.setUTCDate(d.getUTCDate() + n); return iso(d); };
const nowWIB = (now) => { const d = new Date((now || Date.now()) + 7 * 3600e3); return { tgl: iso(d), jam: pad(d.getUTCHours()) + ':' + pad(d.getUTCMinutes()) }; };

// 0812-3456-789 / +62 812... / 62812... → 62812...
function normHp(s) { let d = String(s || '').replace(/\D/g, ''); if (d.startsWith('0')) d = '62' + d.slice(1); else if (d.startsWith('8')) d = '62' + d; return d; }
function cariKaryawan(emps, hp) {
  const h = normHp(hp); if (h.length < 10) return null;
  return Object.entries(emps || {}).map(([id, e]) => Object.assign({ id }, e)).find((e) => e.aktif !== false && normHp(e.wa) === h) || null;
}
// Hari kerja (bukan Minggu, bukan tanggal libur) dari..sampai.
function hariKerja(dari, sampai, libur) {
  const L = new Set(libur || []); const out = [];
  for (let d = dari; d <= sampai && out.length <= 62; d = addDays(d, 1)) if (parse(d).getUTCDay() !== 0 && !L.has(d)) out.push(d);
  return out;
}
const menit = (j) => { const m = /^(\d{1,2})[.:](\d{2})$/.exec(String(j || '')); return m && +m[1] < 24 && +m[2] < 60 ? +m[1] * 60 + +m[2] : null; };
function jamLembur(mulai, selesai) { const a = menit(mulai), b = menit(selesai); if (a == null || b == null) return null; let d = b - a; if (d <= 0) d += 1440; return Math.round(d / 30) / 2; }

// Periksa isi pengajuan. Mengembalikan {err} atau {data} yang siap disimpan (tanpa identitas & status).
function periksa(b, ctx) {
  const jenis = String(b.jenis || ''); if (!JENIS[jenis]) return { err: 'Jenis pengajuan tidak dikenal.' };
  const { tgl, jam } = nowWIB(ctx.now); const ket = String(b.alasan || '').trim().slice(0, 300);
  const atasan = (ctx.atasan || [])[+b.atasan]; if (!atasan) return { err: 'Pilih atasan.' };
  if (jenis !== 'lembur') {
    const dari = String(b.dari || ''), sampai = String(b.sampai || b.dari || '');
    if (!isIso(dari) || !isIso(sampai)) return { err: 'Tanggal belum benar.' };
    if (sampai < dari) return { err: 'Tanggal selesai sebelum tanggal mulai.' };
    if (jenis === 'cuti' && dari < addDays(tgl, MIN_CUTI_HARI)) return { err: 'Cuti tahunan diajukan paling lambat 7 hari sebelumnya (paling cepat ' + fmtD(addDays(tgl, MIN_CUTI_HARI)) + ').' };
    if (jenis !== 'cuti' && dari < addDays(tgl, -14)) return { err: 'Tanggal terlalu lama lewat. Hubungi HRD.' };
    const hk = hariKerja(dari, sampai, ctx.libur); if (!hk.length) return { err: 'Tidak ada hari kerja di tanggal itu.' };
    if (hk.length > MAX_HARI) return { err: 'Paling banyak ' + MAX_HARI + ' hari kerja per pengajuan.' };
    if (!ket) return { err: 'Isi alasan.' };
    return { data: { jenis, dari, sampai, hari: hk.length, tanggalList: hk, alasan: ket, atasan } };
  }
  const tanggal = String(b.tanggal || ''); if (!isIso(tanggal)) return { err: 'Tanggal lembur belum benar.' };
  const tipe = String(b.tipe || ''); if (!TIPE_LEMBUR[tipe]) return { err: 'Pilih jenis lembur.' };
  const jl = jamLembur(b.mulai, b.selesai); if (jl == null) return { err: 'Jam mulai/selesai belum benar (contoh 17.00).' };
  if (jl > 16) return { err: 'Lembur lebih dari 16 jam. Periksa jamnya.' };
  const mul = String(b.mulai).replace(':', '.');
  if (tanggal < tgl || (tanggal === tgl && menit(b.mulai) <= menit(jam))) return { err: 'SPKL wajib diajukan sebelum lembur dimulai.' };
  if (tanggal > addDays(tgl, 60)) return { err: 'Tanggal lembur terlalu jauh.' };
  if (tipe === 'LM' && parse(tanggal).getUTCDay() !== 0) return { err: 'Tanggal itu bukan hari Minggu.' };
  const ids = [...new Set((Array.isArray(b.karyawan) ? b.karyawan : []).map(String))].slice(0, 40);
  const kar = ids.map((id) => ctx.emps[id] && ctx.emps[id].aktif !== false ? { id, nama: ctx.emps[id].nama, jabatan: ctx.emps[id].jabatan || '' } : null).filter(Boolean);
  if (!kar.length || kar.length !== ids.length) return { err: 'Pilih karyawan yang lembur.' };
  if (!ket) return { err: 'Isi pekerjaan / alasan lembur.' };
  return { data: { jenis, tanggal, tipe, mulai: mul, selesai: String(b.selesai).replace(':', '.'), jam: jl, karyawan: kar, alasan: ket, atasan } };
}

function ringkas(p) {
  if (p.jenis === 'lembur') return 'SPKL ' + TIPE_LEMBUR[p.tipe].toLowerCase() + ' · ' + hariTgl(p.tanggal) + ' · ' + p.mulai + '–' + p.selesai + ' (' + p.jam + ' jam) · ' + p.karyawan.length + ' orang';
  return JENIS[p.jenis] + ' · ' + (p.dari === p.sampai ? hariTgl(p.dari) : fmtD(p.dari) + ' – ' + fmtD(p.sampai)) + ' · ' + p.hari + ' hari kerja';
}

module.exports = { JENIS, TIPE_LEMBUR, MIN_CUTI_HARI, normHp, cariKaryawan, hariKerja, jamLembur, periksa, ringkas, fmtD, hariTgl, nowWIB, addDays };
