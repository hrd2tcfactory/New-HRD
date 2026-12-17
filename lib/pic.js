// Aturan portal PIC (/pic): hitung hari cuti, periksa isian Approval Cuti & SPKL, hash password/PIN.
// Dipakai api/pic.js dan dites di tests/pic.test.js.
const crypto = require('crypto');
const MS = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
const HARI = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
const TIPE = { jam: 'Jam', LM: 'Minggu', LTM: 'Tanggal Merah' };
const MIN_CUTI_HARI = 7; // cuti diajukan paling lambat H-7 (lewat dari itu tetap terkirim, ditandai untuk HRD)
const ITER = 100000; // PBKDF2-SHA256, sama dengan yang dipakai aplikasi HRD saat membuat password awal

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

// Hari cuti yang dihitung: hari Minggu tidak dihitung. Tanggal merah (selain Minggu) tidak dihitung hanya untuk karyawan
// yang ditandai bebasLibur (Data karyawan → Cuti → Tanggal merah tidak dihitung cuti).
function hariCuti(dari, sampai, libur, bebasLibur) {
  const L = new Set(libur || []); const out = []; const skip = [];
  for (let d = dari, n = 0; d <= sampai && n < 400; d = addDays(d, 1), n++) {
    if (parse(d).getUTCDay() === 0) { skip.push({ d, k: 'Minggu' }); continue; }
    if (bebasLibur && L.has(d)) { skip.push({ d, k: 'tanggal merah' }); continue; }
    out.push(d);
  }
  return { hari: out, skip };
}

const menit = (j) => { const m = /^(\d{1,2})[.:](\d{2})$/.exec(String(j || '')); return m && +m[1] < 24 && +m[2] < 60 ? +m[1] * 60 + +m[2] : null; };
const jamTxt = (j) => String(j || '').replace(':', '.');
function jamLembur(mulai, selesai) { const a = menit(mulai), b = menit(selesai); if (a == null || b == null) return null; let d = b - a; if (d <= 0) d += 1440; return Math.round(d / 30) / 2; }

// Approval Cuti kolektif. b = {tglAju, items:[{empId, dari, sampai, alasan}]}, ctx = {kar:{id:{nama,bagian,lb,sisa:{y:n}}}, libur, cutiYear(d), now}.
// Mengembalikan {err} atau {data:[...]} — satu data per karyawan, siap disimpan sebagai pengajuan.
function periksaCuti(b, ctx) {
  const { tgl } = nowWIB(ctx.now);
  const tglAju = isIso(b.tglAju) ? b.tglAju : tgl;
  if (tglAju > tgl) return { err: 'Tanggal pengajuan tidak boleh setelah hari ini.' };
  const items = Array.isArray(b.items) ? b.items : [];
  if (!items.length) return { err: 'Tambahkan minimal satu karyawan.' };
  if (items.length > 40) return { err: 'Paling banyak 40 karyawan sekali kirim.' };
  const seen = new Set(); const out = [];
  for (let i = 0; i < items.length; i++) {
    const it = items[i] || {}; const no = 'Kartu ' + (i + 1) + ': ';
    const k = ctx.kar[String(it.empId || '')]; if (!k) return { err: no + 'pilih nama karyawan dari daftar.' };
    const dari = String(it.dari || ''), sampai = String(it.sampai || it.dari || '');
    if (!isIso(dari) || !isIso(sampai)) return { err: no + k.nama + ' — isi tanggal mulai dan selesai cuti.' };
    if (sampai < dari) return { err: no + k.nama + ' — tanggal selesai sebelum tanggal mulai.' };
    if (parse(sampai) - parse(dari) > 62 * 864e5) return { err: no + k.nama + ' — rentang cuti terlalu panjang.' };
    if (dari < addDays(tgl, -60)) return { err: no + k.nama + ' — tanggal cuti terlalu lama lewat. Hubungi HRD.' };
    const key = String(it.empId) + dari; if (seen.has(key)) return { err: no + k.nama + ' tercantum dua kali.' }; seen.add(key);
    const h = hariCuti(dari, sampai, ctx.libur, k.lb);
    if (!h.hari.length) return { err: no + k.nama + ' — semua tanggalnya hari Minggu/tanggal merah, tidak ada hari cuti yang dihitung.' };
    const tanda = [];
    if (dari < addDays(tglAju, MIN_CUTI_HARI)) tanda.push('Kurang dari H-7');
    const y = ctx.cutiYear ? ctx.cutiYear(dari) : null; const sisa = k.sisa && y != null && k.sisa[y] != null ? +k.sisa[y] : null;
    if (sisa != null && sisa < h.hari.length) tanda.push('Sisa cuti ' + sisa + ', diajukan ' + h.hari.length);
    out.push({ jenis: 'cuti', empId: String(it.empId), nama: k.nama, bagian: k.bagian || '', dari, sampai, tanggalList: h.hari, hari: h.hari.length,
      lewat: h.skip.map((s) => s.d + ' ' + s.k), tglAju, alasan: String(it.alasan || '').trim().slice(0, 200), tanda, sisaSaatAju: sisa });
  }
  return { data: out };
}

// SPKL: b = {tanggal, tipe:'jam'|'LM'|'LTM', baris:[{empId, mulai, selesai, kerja}]}. Wajib sebelum lembur dimulai.
function periksaSpkl(b, ctx) {
  const { tgl, jam } = nowWIB(ctx.now);
  const tanggal = String(b.tanggal || ''); if (!isIso(tanggal)) return { err: 'Isi tanggal lembur.' };
  const tipe = String(b.tipe || ''); if (!TIPE[tipe]) return { err: 'Pilih jenis lembur.' };
  if (tanggal > addDays(tgl, 60)) return { err: 'Tanggal lembur terlalu jauh.' };
  if (tipe === 'LM' && parse(tanggal).getUTCDay() !== 0) return { err: 'Jenis Minggu: tanggal ' + fmtD(tanggal) + ' bukan hari Minggu.' };
  const rows = Array.isArray(b.baris) ? b.baris.filter((r) => r && (r.empId || r.kerja)) : [];
  if (!rows.length) return { err: 'Tambahkan minimal satu karyawan.' };
  if (rows.length > 60) return { err: 'Paling banyak 60 baris sekali kirim.' };
  const seen = new Set(); const out = [];
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i]; const no = 'Baris ' + (i + 1) + ': ';
    const k = ctx.kar[String(r.empId || '')]; if (!k) return { err: no + 'pilih nama karyawan dari daftar.' };
    if (seen.has(String(r.empId))) return { err: no + k.nama + ' tercantum dua kali.' }; seen.add(String(r.empId));
    const j = jamLembur(r.mulai, r.selesai); if (j == null) return { err: no + k.nama + ' — isi jam mulai dan selesai.' };
    if (j > 16) return { err: no + k.nama + ' — lebih dari 16 jam, periksa jamnya.' };
    const kerja = String(r.kerja || '').trim().slice(0, 200); if (!kerja) return { err: no + k.nama + ' — isi pekerjaan.' };
    if (tanggal < tgl || (tanggal === tgl && menit(r.mulai) <= menit(jam))) return { err: no + k.nama + ' — SPKL wajib diajukan sebelum lembur dimulai.' };
    out.push({ id: String(r.empId), nama: k.nama, bagian: k.bagian || '', jabatan: k.jabatan || '', mulai: jamTxt(r.mulai), selesai: jamTxt(r.selesai), jam: j, kerja });
  }
  const tanda = []; if (tipe === 'LTM' && !(ctx.libur || []).includes(tanggal)) tanda.push('Tanggal belum tercatat sebagai tanggal merah di Pengaturan');
  return { data: { jenis: 'lembur', tanggal, tipe, baris: out, totalJam: out.reduce((s, r) => s + r.jam, 0), tanda } };
}

function ringkas(p) {
  if (p.jenis === 'lembur') return 'SPKL ' + TIPE[p.tipe] + ' · ' + hariTgl(p.tanggal) + ' · ' + p.baris.length + ' orang · ' + p.totalJam + ' jam';
  return 'Cuti ' + p.nama + ' · ' + (p.dari === p.sampai ? fmtD(p.dari) : fmtD(p.dari) + ' – ' + fmtD(p.sampai)) + ' · ' + p.hari + ' hari';
}

// ---- password & PIN ----
const hash = (s, salt) => crypto.pbkdf2Sync(String(s), Buffer.from(salt, 'hex'), ITER, 32, 'sha256').toString('hex');
function buatHash(s) { const salt = crypto.randomBytes(16).toString('hex'); return { salt, hash: hash(s, salt) }; }
function cocok(s, salt, h) { if (!salt || !h) return false; const a = Buffer.from(hash(s, salt), 'hex'), b = Buffer.from(String(h), 'hex'); return a.length === b.length && crypto.timingSafeEqual(a, b); }
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const token = () => crypto.randomBytes(24).toString('hex');
function passOk(p) { p = String(p || ''); if (p.length < 8) return 'Password minimal 8 karakter.'; if (!/\d/.test(p) || !/[a-z]/i.test(p)) return 'Password harus berisi huruf dan angka.'; return ''; }
function pinOk(p) { p = String(p || ''); if (!/^\d{6}$/.test(p)) return 'PIN harus 6 angka.'; if (/^(\d)\1{5}$/.test(p) || '0123456789'.includes(p) || '9876543210'.includes(p)) return 'PIN terlalu mudah ditebak.'; return ''; }

module.exports = { TIPE, MIN_CUTI_HARI, ITER, normHp, hariCuti, jamLembur, periksaCuti, periksaSpkl, ringkas, fmtD, hariTgl, nowWIB, addDays, isIso,
  buatHash, cocok, sha, token, passOk, pinOk };
