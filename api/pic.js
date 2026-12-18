// Fungsi server Vercel untuk portal PIC (halaman /pic). Hanya PIC yang didaftarkan HRD (koleksi pic/{empId}) yang bisa masuk.
// Masuk: buka /pic dari browser mana pun, pilih nama, masukkan PIN 6 angka. Salah 5 kali → terkunci 15 menit. Sesi berlaku 12 jam.
// Membuat PIN pertama kali (atau setelah Reset PIN) butuh salah satu: kode aktivasi 6 angka dari HRD (sekali pakai, 24 jam)
// atau link pribadi dari HRD (/pic#p=<empId>&k=<kunci>). HRD: Buat kode aktivasi, Reset PIN, Ganti link (link lama mati), Cabut.
// PIC mengirim Approval Cuti (kolektif) dan SPKL; masuk ke pengajuan/{id} dengan status 'hrd' dan disetujui HRD di aplikasi
// (Absensi → Pengajuan). Daftar karyawan, sisa cuti, SOP & Peraturan dibaca dari dokumen/portal yang ditulis aplikasi HRD.
// Akses per akun (pic/{empId}.akses): 'pic' (default, Cuti & SPKL), 'produksi' (cek absensi produksi saja), 'keduanya'.
// Manager produksi mengisi shift & over time di produksi/{YYYY-MM}; dicocokkan dengan absensi HRD tanpa mengubahnya.
// Variabel lingkungan: FIREBASE_SERVICE_ACCOUNT (wajib), GMAIL_USER & GMAIL_APP_PASSWORD (opsional, email ke HRD), MAIL_REPLY_TO.
const crypto = require('crypto');
const admin = require('firebase-admin');
const nodemailer = require('nodemailer');
const P = require('../lib/pic');
const PR = require('../lib/produksi');
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const SESI_JAM = 12, MAKS_GAGAL = 5, KUNCI_MENIT = 15;
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

function db() {
  if (!admin.apps.length) admin.initializeApp({ credential: admin.credential.cert(JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT)) });
  return admin.firestore();
}
let transport = null;
async function kirimEmail(settings, to, subject, html) {
  if (!to || !process.env.GMAIL_USER || !process.env.GMAIL_APP_PASSWORD) return false;
  const firma = String(settings.nama || 'HRD').replace(/["\r\n]/g, '');
  transport = transport || nodemailer.createTransport({ service: 'gmail', auth: { user: process.env.GMAIL_USER, pass: process.env.GMAIL_APP_PASSWORD } });
  const mail = { from: '"' + firma + '" <' + process.env.GMAIL_USER + '>', to, subject, html: html + '<p style="color:#666;font-size:12px">Email otomatis dari portal PIC ' + esc(firma) + '.</p>' };
  if (process.env.MAIL_REPLY_TO) mail.replyTo = process.env.MAIL_REPLY_TO;
  try { await transport.sendMail(mail); return true; } catch (e) { console.error('[pic] email', e && e.code); return false; }
}
const STATUS = { hrd: 'Menunggu HRD', disetujui: 'Disetujui', ditolak: 'Ditolak', batal: 'Dibatalkan' };
class Gagal extends Error { constructor(kode, pesan, extra) { super(pesan); this.kode = kode; this.extra = extra || {}; } }

function cekKunci(p, now) { if (p.kunci && p.kunci > now) throw new Gagal(423, 'Terlalu banyak salah. Coba lagi ' + Math.ceil((p.kunci - now) / 60000) + ' menit lagi, atau minta HRD Reset PIN.'); }
async function salah(ref, p, now, pesan) {
  const g = (+p.gagal || 0) + 1; const upd = g >= MAKS_GAGAL ? { gagal: 0, kunci: now + KUNCI_MENIT * 60000 } : { gagal: g };
  await ref.update(upd);
  throw new Gagal(401, g >= MAKS_GAGAL ? 'Salah ' + MAKS_GAGAL + ' kali. Akun terkunci ' + KUNCI_MENIT + ' menit.' : pesan + ' Sisa percobaan ' + (MAKS_GAGAL - g) + '.');
}
function sesiBaru(p, now) {
  const t = P.token(); const ses = (p.ses || []).filter((s) => s.exp > now).slice(-9).concat({ h: P.sha(t), exp: now + SESI_JAM * 3600e3 });
  return { t, ses };
}
async function ambilPic(fs, pid) {
  const id = String(pid || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 20); if (!id) throw new Gagal(401, 'Silakan masuk lagi.', { relogin: true });
  const ref = fs.doc('pic/' + id); const snap = await ref.get(); const p = snap.exists ? snap.data() : null;
  if (!p || p.aktif === false) throw new Gagal(401, 'Akses PIC tidak aktif. Hubungi HRD.', { relogin: true });
  return { ref, p, id };
}
const samaHash = (a, b) => !!a && !!b && crypto.timingSafeEqual(Buffer.from(P.sha(a)), Buffer.from(P.sha(b)));
const linkOk = (p, k) => !!p.link && samaHash(String(k || ''), String(p.link));
// Kode aktivasi: HRD menyimpan sha256(kode) di kodeHash dan batas waktunya di kodeExp.
const kodeOk = (p, kode, now) => !!p.kodeHash && +p.kodeExp > now && /^\d{6}$/.test(String(kode || '')) && samaHash(P.sha(String(kode)), String(p.kodeHash));

async function portal(fs) {
  const d = (await fs.doc('dokumen/portal').get()).data() || {};
  if (!Array.isArray(d.kar)) throw new Gagal(503, 'Data portal belum siap. Minta HRD membuka aplikasi HRD sekali, lalu coba lagi.');
  return d;
}
function ctxDari(d, now) {
  const kar = {}; d.kar.forEach((k) => { kar[k.id] = k; });
  const cy = d.cuti || [];
  return { kar, libur: d.libur || [], now, cutiYear: (t) => { const r = cy.find((c) => t >= c.from && t <= c.to); return r ? r.y : null; } };
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (!process.env.FIREBASE_SERVICE_ACCOUNT) return res.status(503).json({ error: 'Portal PIC belum diaktifkan HRD (FIREBASE_SERVICE_ACCOUNT belum diatur di Vercel).' });
  if (req.method !== 'POST') return res.status(405).json({ error: 'Metode tidak diizinkan.' });
  const q = req.body || {}; const a = String(q.a || ''); const now = Date.now();
  try {
    const fs = db();
    if (a === 'ping') return res.status(200).json({ ok: true });

    // ---- 0. daftar nama PIC aktif (halaman masuk) ----
    if (a === 'daftar') {
      const l = (await fs.collection('pic').get()).docs.map((x) => ({ pid: x.id, d: x.data() || {} })).filter((x) => x.d.aktif !== false)
        .map((x) => ({ pid: x.pid, nama: x.d.nama || x.pid })).sort((x, y) => String(x.nama).localeCompare(String(y.nama)));
      return res.status(200).json({ ok: true, pic: l });
    }
    // ---- 1. pilih nama / buka link: sudah punya PIN atau belum ----
    if (a === 'buka') {
      const { p } = await ambilPic(fs, q.pid);
      return res.status(200).json({ ok: true, nama: p.nama || '', adaPin: !!p.pinHash, link: q.k ? linkOk(p, q.k) : false });
    }
    // ---- 2a. cek kode aktivasi dari HRD (belum dipakai; dipakai saat PIN dibuat) ----
    if (a === 'kode') {
      const { ref, p } = await ambilPic(fs, q.pid); cekKunci(p, now);
      if (p.pinHash) throw new Gagal(409, 'PIN sudah dibuat. Masukkan PIN Anda.', { adaPin: true });
      if (!kodeOk(p, q.kode, now)) await salah(ref, p, now, 'Kode salah atau sudah kedaluwarsa. Minta kode baru ke HRD.');
      return res.status(200).json({ ok: true });
    }
    // ---- 2b. pertama kali / setelah Reset PIN: buat PIN (dengan kode aktivasi atau link) ----
    if (a === 'pinbaru') {
      const { ref, p } = await ambilPic(fs, q.pid);
      if (p.pinHash) throw new Gagal(409, 'PIN sudah dibuat. Masukkan PIN Anda.', { adaPin: true });
      if (q.kode) { cekKunci(p, now); if (!kodeOk(p, q.kode, now)) await salah(ref, p, now, 'Kode salah atau sudah kedaluwarsa. Minta kode baru ke HRD.'); }
      else if (!linkOk(p, q.k)) throw new Gagal(400, 'Masukkan kode aktivasi dari HRD.', { buatPin: true });
      const e = P.pinOk(q.pin); if (e) throw new Gagal(400, e);
      const h = P.buatHash(q.pin); const s = sesiBaru(p, now);
      await ref.update({ pinHash: h.hash, pinSalt: h.salt, pinDibuat: new Date(now).toISOString(), kodeHash: '', kodeExp: 0, gagal: 0, kunci: 0, ses: s.ses, terakhir: new Date(now).toISOString() });
      return res.status(200).json({ ok: true, sesi: s.t, nama: p.nama || '' });
    }
    // ---- 3. berikutnya: PIN saja (tanpa link) ----
    if (a === 'pin') {
      const { ref, p } = await ambilPic(fs, q.pid); cekKunci(p, now);
      if (!p.pinHash) throw new Gagal(400, 'PIN sudah direset HRD. Buat PIN baru.', { buatPin: true });
      if (!P.cocok(q.pin, p.pinSalt, p.pinHash)) await salah(ref, p, now, 'PIN salah.');
      const s = sesiBaru(p, now); await ref.update({ gagal: 0, ses: s.ses, terakhir: new Date(now).toISOString() });
      return res.status(200).json({ ok: true, sesi: s.t, nama: p.nama || '' });
    }

    // ---- butuh sesi ----
    const { ref, p, id: pid } = await ambilPic(fs, q.pid);
    if (!(p.ses || []).some((s) => s.h === P.sha(q.sesi || '') && s.exp > now)) throw new Gagal(401, 'Sesi berakhir. Masukkan PIN lagi.', { pin: true });
    const oleh = { id: pid, nama: p.nama || pid };
    const akses = ['produksi', 'keduanya'].includes(p.akses) ? p.akses : 'pic';
    const bisaPic = akses !== 'produksi', bisaProd = akses !== 'pic';
    if (['cuti', 'spkl', 'batal', 'rekap'].includes(a) && !bisaPic) throw new Gagal(403, 'Akun ini hanya untuk cek absensi produksi.');
    if (a.startsWith('prod') && !bisaProd) throw new Gagal(403, 'Menu ini hanya untuk manager produksi.');

    if (a === 'keluar') {
      await ref.update({ ses: (p.ses || []).filter((s) => s.h !== P.sha(q.sesi)) });
      return res.status(200).json({ ok: true });
    }
    if (a === 'dok') {
      const d = (await fs.doc('dokumen/portal').get()).data() || {}; const st = (await fs.doc('settings/company').get()).data() || {};
      return res.status(200).json({ ok: true, perusahaan: st.nama || '', sop: d.sop || [], pp: d.pp || null, hariIni: P.nowWIB(now).tgl });
    }
    if (a === 'data') {
      const d = await portal(fs);
      const mine = await fs.collection('pengajuan').where('oleh.id', '==', pid).get();
      const status = mine.docs.map((x) => Object.assign({ _id: x.id }, x.data())).sort((x, y) => String(y.dibuat).localeCompare(String(x.dibuat))).slice(0, 40)
        .map((x) => ({ id: x._id, jenis: x.jenis, ringkas: P.ringkas(x), st: x.status, status: x.mintaBatal && x.status === 'disetujui' ? 'Disetujui · minta dibatalkan' : (STATUS[x.status] || x.status),
          mintaBatal: !!x.mintaBatal, alasanTolak: x.alasanTolak || '', nomor: x.nomor || '', ket: x.jenis === 'lembur' ? (x.baris || []).map((b) => b.nama).join(', ') : (x.alasan || '') }));
      return res.status(200).json({ ok: true, nama: p.nama || '', kar: d.kar.map((k) => ({ id: k.id, nama: k.nama, bagian: k.bagian || '', lb: !!k.lb, sisa: k.sisa || {} })),
        libur: d.libur || [], liburNama: d.liburNama || {}, cuti: d.cuti || [], diubah: d.diubah || '', hariIni: P.nowWIB(now).tgl, jamIni: P.nowWIB(now).jam, timLalu: p.timLalu || [], status: bisaPic ? status : [], akses });
    }
    if (a === 'cuti' || a === 'spkl') {
      const d = await portal(fs); const ctx = ctxDari(d, now);
      const r = a === 'cuti' ? P.periksaCuti(q, ctx) : P.periksaSpkl(q, ctx);
      if (r.err) throw new Gagal(400, r.err);
      const list = a === 'cuti' ? r.data : [r.data];
      if (a === 'cuti') for (const c of list) {
        const ada = (await fs.collection('pengajuan').where('empId', '==', c.empId).get()).docs.map((x) => x.data())
          .find((x) => x.jenis === 'cuti' && x.status !== 'ditolak' && x.status !== 'batal' && x.dari <= c.sampai && x.sampai >= c.dari);
        if (ada) throw new Gagal(400, c.nama + ' sudah punya pengajuan cuti di tanggal itu (' + P.ringkas(ada) + ', ' + (STATUS[ada.status] || ada.status) + ').');
      }
      const at = new Date(now).toISOString(); const batch = fs.batch(); const ids = [];
      list.forEach((x) => { const id = 'P' + now.toString(36) + crypto.randomBytes(3).toString('hex'); ids.push(id);
        batch.set(fs.doc('pengajuan/' + id), Object.assign({}, x, { oleh, status: 'hrd', dibuat: at, riwayat: [{ at, oleh: oleh.nama, aksi: 'diajukan lewat portal PIC' }] })); });
      if (a === 'spkl') batch.update(ref, { timLalu: r.data.baris.map((b) => ({ id: b.id, mulai: b.mulai, selesai: b.selesai, kerja: b.kerja })) });
      await batch.commit();
      const st = (await fs.doc('settings/company').get()).data() || {};
      const to = (((st.pengingat || {}).to) || []).filter((x) => EMAIL_RE.test(x));
      if (to.length) await kirimEmail(st, to.join(', '), (a === 'cuti' ? list.length + ' approval cuti' : 'SPKL') + ' dari ' + oleh.nama + ' menunggu HRD',
        '<p>' + esc(oleh.nama) + ' mengirim lewat portal PIC:</p><ul>' + list.map((x) => '<li>' + esc(P.ringkas(x)) + (x.tanda && x.tanda.length ? ' <b style="color:#9a6700">(' + esc(x.tanda.join('; ')) + ')</b>' : '') + '</li>').join('') +
        '</ul><p>Setujui atau tolak di aplikasi HRD: Absensi → Pengajuan.</p>');
      return res.status(200).json({ ok: true, n: list.length, ringkas: list.map(P.ringkas) });
    }
    // ---- batalkan input sendiri: menunggu HRD → langsung batal; sudah disetujui → minta HRD membatalkan ----
    if (a === 'batal') {
      const id = String(q.id || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 40); const dref = fs.doc('pengajuan/' + id); const snap = id ? await dref.get() : null;
      const x = snap && snap.exists ? snap.data() : null;
      if (!x || !x.oleh || x.oleh.id !== pid) throw new Gagal(404, 'Pengajuan tidak ditemukan.');
      const alasan = String(q.alasan || '').trim().slice(0, 200); const at = new Date(now).toISOString();
      let pesan;
      if (x.status === 'hrd') {
        await dref.update({ status: 'batal', batalAt: at, batalAlasan: alasan, riwayat: (x.riwayat || []).concat({ at, oleh: oleh.nama, aksi: 'dibatalkan PIC' + (alasan ? ': ' + alasan : '') }) });
        pesan = 'Dibatalkan.';
      } else if (x.status === 'disetujui') {
        if (x.mintaBatal) throw new Gagal(409, 'Permintaan batal sudah dikirim. Menunggu HRD.');
        if (!alasan) throw new Gagal(400, 'Tulis alasan pembatalan.');
        await dref.update({ mintaBatal: { at, alasan, oleh: oleh.nama }, riwayat: (x.riwayat || []).concat({ at, oleh: oleh.nama, aksi: 'minta dibatalkan: ' + alasan }) });
        pesan = 'Permintaan batal dikirim ke HRD. Absensi/lembur dibatalkan setelah HRD memproses.';
      } else throw new Gagal(400, 'Pengajuan ini sudah ' + (STATUS[x.status] || x.status).toLowerCase() + '.');
      const st = (await fs.doc('settings/company').get()).data() || {};
      const to = (((st.pengingat || {}).to) || []).filter((e) => EMAIL_RE.test(e));
      if (to.length) await kirimEmail(st, to.join(', '), (x.status === 'hrd' ? 'Dibatalkan PIC: ' : 'Minta dibatalkan: ') + P.ringkas(x),
        '<p>' + esc(oleh.nama) + (x.status === 'hrd' ? ' membatalkan' : ' meminta pembatalan') + ' lewat portal PIC:</p><p><b>' + esc(P.ringkas(x)) + '</b>' + (alasan ? '<br>Alasan: ' + esc(alasan) : '') + '</p>' +
        (x.status === 'hrd' ? '' : '<p>Proses di aplikasi HRD: Absensi → Pengajuan → Minta batal.</p>'));
      return res.status(200).json({ ok: true, pesan });
    }
    // ---- rekap bulanan cuti & SPKL (semua PIC), bulan kalender YYYY-MM ----
    if (a === 'rekap') {
      const b = /^\d{4}-\d{2}$/.test(String(q.bulan || '')) ? q.bulan : P.nowWIB(now).tgl.slice(0, 7);
      const f = b + '-01', t = b + '-31';
      const all = (await fs.collection('pengajuan').get()).docs.map((x) => x.data()).filter((x) => x.status === 'hrd' || x.status === 'disetujui');
      const cuti = all.filter((x) => x.jenis === 'cuti' && x.dari <= t && x.sampai >= f).sort((x, y) => x.dari.localeCompare(y.dari) || String(x.nama).localeCompare(String(y.nama)))
        .map((x) => ({ nama: x.nama, bagian: x.bagian || '', dari: x.dari, sampai: x.sampai, hari: x.hari, hariBulan: (x.tanggalList || []).filter((d) => d >= f && d <= t).length, alasan: x.alasan || '', st: x.status, oleh: (x.oleh || {}).nama || '', saya: (x.oleh || {}).id === pid }));
      const spkl = all.filter((x) => x.jenis === 'lembur' && x.tanggal >= f && x.tanggal <= t).sort((x, y) => x.tanggal.localeCompare(y.tanggal))
        .map((x) => ({ tanggal: x.tanggal, tipe: x.tipe, nomor: x.nomor || '', totalJam: x.totalJam || 0, baris: (x.baris || []).map((r) => ({ nama: r.nama, jam: r.jam, mulai: r.mulai, selesai: r.selesai })), st: x.status, oleh: (x.oleh || {}).nama || '', saya: (x.oleh || {}).id === pid }));
      return res.status(200).json({ ok: true, bulan: b, cuti, spkl });
    }
    // ---- cek absensi produksi: data sebulan (catatan manager + absensi & lembur HRD untuk dicocokkan) ----
    if (a === 'prod') {
      const d = await portal(fs); const hariIni = P.nowWIB(now).tgl;
      const b = PR.BULAN_RE.test(String(q.bulan || '')) ? q.bulan : hariIni.slice(0, 7);
      const [y, m] = b.split('-').map(Number); const keys = [-1, 0, 1].map((i) => { const x = new Date(Date.UTC(y, m - 1 + i, 1)); return x.toISOString().slice(0, 7); });
      const pers = (await Promise.all(keys.map((k) => fs.doc('periods/' + k).get()))).map((x) => (x.exists ? x.data() : {}));
      const kar = d.kar.map((k) => ({ id: k.id, nama: k.nama, bagian: k.bagian || '' }));
      const hrd = PR.hrdBulan(pers, b, kar.map((k) => k.id));
      const doc = (await fs.doc('produksi/' + b).get()).data() || {}; const atur = (await fs.doc('produksi/_atur').get()).data() || {};
      return res.status(200).json({ ok: true, bulan: b, hariIni, kar, libur: d.libur || [], liburNama: d.liburNama || {}, shift: doc.shift || {}, ot: doc.ot || {},
        diubah: doc.diubah || '', olehNama: doc.oleh || '', hrdAbs: hrd.abs, hrdLem: hrd.lem, sembunyi: atur.sembunyi || [], mesin: atur.mesin || {} });
    }
    if (a === 'prodSimpan') {
      const d = await portal(fs); const ctx = ctxDari(d, now); ctx.hariIni = P.nowWIB(now).tgl;
      const r = PR.periksaUbah(q, ctx); if (r.err) throw new Gagal(400, r.err);
      const dref = fs.doc('produksi/' + q.bulan); const cur = (await dref.get()).data() || {};
      const nx = PR.terapkan(cur, r.list); const at = new Date(now).toISOString();
      await dref.set({ bulan: q.bulan, shift: nx.shift, ot: nx.ot, diubah: at, oleh: oleh.nama });
      return res.status(200).json({ ok: true, n: r.list.length, diubah: at, shift: nx.shift, ot: nx.ot });
    }
    if (a === 'prodAtur') {
      const d = await portal(fs); const ids = new Set(d.kar.map((k) => k.id));
      const sembunyi = (Array.isArray(q.sembunyi) ? q.sembunyi : []).map(String).filter((x) => ids.has(x)).slice(0, 500);
      const mesin = {}; Object.entries(q.mesin && typeof q.mesin === 'object' ? q.mesin : {}).forEach(([k, v]) => { const t = String(v || '').trim().slice(0, 30); if (ids.has(k) && t) mesin[k] = t; });
      await fs.doc('produksi/_atur').set({ sembunyi, mesin, diubah: new Date(now).toISOString(), oleh: oleh.nama });
      return res.status(200).json({ ok: true, sembunyi, mesin });
    }
    throw new Gagal(400, 'Permintaan tidak dikenal.');
  } catch (e) {
    if (e instanceof Gagal) return res.status(e.kode).json(Object.assign({ error: e.message }, e.extra));
    console.error('[pic]', e);
    return res.status(500).json({ error: 'Terjadi kesalahan di server. Coba lagi sebentar.' });
  }
};
