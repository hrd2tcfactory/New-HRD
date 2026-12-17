// Fungsi server Vercel untuk portal PIC (halaman /pic). Hanya PIC yang didaftarkan HRD (koleksi pic/{empId}) yang bisa masuk.
// Masuk: nomor WhatsApp + password (password awal dari HRD, wajib diganti saat pertama masuk), lalu PIN 6 angka per HP.
// HP diingat 30 hari; berikutnya cukup PIN. Salah 5 kali → terkunci 15 menit. Sesi berlaku 12 jam.
// PIC mengirim Approval Cuti (kolektif) dan SPKL; masuk ke pengajuan/{id} dengan status 'hrd' dan disetujui HRD di aplikasi
// (Absensi → Pengajuan). Daftar karyawan, sisa cuti, SOP & Peraturan dibaca dari dokumen/portal yang ditulis aplikasi HRD.
// Variabel lingkungan: FIREBASE_SERVICE_ACCOUNT (wajib), GMAIL_USER & GMAIL_APP_PASSWORD (opsional, email ke HRD), MAIL_REPLY_TO.
const crypto = require('crypto');
const admin = require('firebase-admin');
const nodemailer = require('nodemailer');
const P = require('../lib/pic');
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DEV_HARI = 30, SESI_JAM = 12, MAKS_GAGAL = 5, KUNCI_MENIT = 15;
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
const STATUS = { hrd: 'Menunggu HRD', disetujui: 'Disetujui', ditolak: 'Ditolak' };
class Gagal extends Error { constructor(kode, pesan, extra) { super(pesan); this.kode = kode; this.extra = extra || {}; } }

function cekKunci(p, now) { if (p.kunci && p.kunci > now) throw new Gagal(423, 'Terlalu banyak salah. Coba lagi ' + Math.ceil((p.kunci - now) / 60000) + ' menit lagi, atau minta HRD reset.'); }
async function salah(ref, p, now, pesan) {
  const g = (+p.gagal || 0) + 1; const upd = g >= MAKS_GAGAL ? { gagal: 0, kunci: now + KUNCI_MENIT * 60000 } : { gagal: g };
  await ref.update(upd);
  throw new Gagal(401, g >= MAKS_GAGAL ? 'Salah ' + MAKS_GAGAL + ' kali. Akun terkunci ' + KUNCI_MENIT + ' menit.' : pesan + ' Sisa percobaan ' + (MAKS_GAGAL - g) + '.');
}
function sesiBaru(p, now, dev) {
  const t = P.token(); const ses = (p.ses || []).filter((s) => s.exp > now).slice(-9).concat({ h: P.sha(t), exp: now + SESI_JAM * 3600e3, dev: dev ? P.sha(dev).slice(0, 12) : '' });
  return { t, ses };
}
async function ambilPic(fs, pid) {
  const id = String(pid || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 20); if (!id) throw new Gagal(401, 'Silakan masuk lagi.', { relogin: true });
  const ref = fs.doc('pic/' + id); const snap = await ref.get(); const p = snap.exists ? snap.data() : null;
  if (!p || p.aktif === false) throw new Gagal(401, 'Akses PIC tidak aktif. Hubungi HRD.', { relogin: true });
  return { ref, p, id };
}
function cekTiket(p, tiket, now) { const t = p.tiket || {}; if (!tiket || t.exp < now || t.h !== P.sha(tiket)) throw new Gagal(401, 'Waktu habis. Silakan masuk lagi dengan password.', { relogin: true }); }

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

    // ---- 1. password ----
    if (a === 'login') {
      const hp = P.normHp(q.hp); const snap = hp.length >= 10 ? await fs.collection('pic').where('hp', '==', hp).limit(2).get() : { docs: [] };
      const doc = snap.docs.length === 1 ? snap.docs[0] : null; const p = doc ? doc.data() : null;
      if (!p || p.aktif === false || !p.passHash) { P.cocok('x', '00', '00'); await new Promise((r) => setTimeout(r, 600)); throw new Gagal(401, 'Nomor WhatsApp atau password salah.'); }
      cekKunci(p, now);
      if (!P.cocok(q.pass, p.passSalt, p.passHash)) await salah(doc.ref, p, now, 'Nomor WhatsApp atau password salah.');
      const tiket = P.token(); await doc.ref.update({ gagal: 0, kunci: 0, tiket: { h: P.sha(tiket), exp: now + 10 * 60000 } });
      return res.status(200).json({ ok: true, step: p.gantiPass ? 'ganti' : 'pin', tiket, pid: doc.id, nama: p.nama || '' });
    }
    if (a === 'ganti') {
      const { ref, p } = await ambilPic(fs, q.pid); cekTiket(p, q.tiket, now);
      const e = P.passOk(q.baru); if (e) throw new Gagal(400, e);
      if (P.cocok(q.baru, p.passSalt, p.passHash)) throw new Gagal(400, 'Password baru harus berbeda dari password awal.');
      const h = P.buatHash(q.baru); await ref.update({ passHash: h.hash, passSalt: h.salt, gantiPass: false, passDiganti: new Date(now).toISOString() });
      return res.status(200).json({ ok: true, step: 'pin' });
    }
    // ---- 2. buat PIN untuk HP ini ----
    if (a === 'pinbaru') {
      const { ref, p } = await ambilPic(fs, q.pid); cekTiket(p, q.tiket, now);
      if (p.gantiPass) throw new Gagal(400, 'Ganti password awal dulu.');
      const e = P.pinOk(q.pin); if (e) throw new Gagal(400, e);
      const dev = P.token(); const h = P.buatHash(q.pin);
      const devs = (p.dev || []).filter((d) => d.exp > now).slice(-4).concat({ h: P.sha(dev), salt: h.salt, hash: h.hash, exp: now + DEV_HARI * 864e5 });
      const s = sesiBaru(p, now, dev);
      await ref.update({ dev: devs, ses: s.ses, tiket: admin.firestore.FieldValue.delete(), terakhir: new Date(now).toISOString() });
      return res.status(200).json({ ok: true, dev, sesi: s.t, nama: p.nama || '' });
    }
    // ---- 3. buka berikutnya: PIN ----
    if (a === 'pin') {
      const { ref, p } = await ambilPic(fs, q.pid); cekKunci(p, now);
      const d = (p.dev || []).find((x) => x.h === P.sha(q.dev || '') && x.exp > now);
      if (!d) throw new Gagal(401, 'HP ini perlu masuk lagi dengan password.', { relogin: true });
      if (!P.cocok(q.pin, d.salt, d.hash)) await salah(ref, p, now, 'PIN salah.');
      const s = sesiBaru(p, now, q.dev); await ref.update({ gagal: 0, ses: s.ses, terakhir: new Date(now).toISOString() });
      return res.status(200).json({ ok: true, sesi: s.t, nama: p.nama || '' });
    }

    // ---- butuh sesi ----
    const { ref, p, id: pid } = await ambilPic(fs, q.pid);
    if (!(p.ses || []).some((s) => s.h === P.sha(q.sesi || '') && s.exp > now)) throw new Gagal(401, 'Sesi berakhir. Masukkan PIN lagi.', { pin: true });
    const oleh = { id: pid, nama: p.nama || pid };

    if (a === 'keluar') {
      const dh = P.sha(q.dev || ''); await ref.update({ ses: (p.ses || []).filter((s) => s.h !== P.sha(q.sesi)), dev: (p.dev || []).filter((d) => d.h !== dh) });
      return res.status(200).json({ ok: true });
    }
    if (a === 'dok') {
      const d = (await fs.doc('dokumen/portal').get()).data() || {}; const st = (await fs.doc('settings/company').get()).data() || {};
      return res.status(200).json({ ok: true, perusahaan: st.nama || '', sop: d.sop || [], pp: d.pp || null, hariIni: P.nowWIB(now).tgl });
    }
    if (a === 'data') {
      const d = await portal(fs);
      const mine = await fs.collection('pengajuan').where('oleh.id', '==', pid).get();
      const status = mine.docs.map((x) => x.data()).sort((x, y) => String(y.dibuat).localeCompare(String(x.dibuat))).slice(0, 20)
        .map((x) => ({ ringkas: P.ringkas(x), st: x.status, status: STATUS[x.status] || x.status, alasanTolak: x.alasanTolak || '', nomor: x.nomor || '' }));
      return res.status(200).json({ ok: true, nama: p.nama || '', kar: d.kar.map((k) => ({ id: k.id, nama: k.nama, bagian: k.bagian || '', lb: !!k.lb, sisa: k.sisa || {} })),
        libur: d.libur || [], cuti: d.cuti || [], diubah: d.diubah || '', hariIni: P.nowWIB(now).tgl, jamIni: P.nowWIB(now).jam, timLalu: p.timLalu || [], status });
    }
    if (a === 'cuti' || a === 'spkl') {
      const d = await portal(fs); const ctx = ctxDari(d, now);
      const r = a === 'cuti' ? P.periksaCuti(q, ctx) : P.periksaSpkl(q, ctx);
      if (r.err) throw new Gagal(400, r.err);
      const list = a === 'cuti' ? r.data : [r.data];
      if (a === 'cuti') for (const c of list) {
        const ada = (await fs.collection('pengajuan').where('empId', '==', c.empId).get()).docs.map((x) => x.data())
          .find((x) => x.jenis === 'cuti' && x.status !== 'ditolak' && x.dari <= c.sampai && x.sampai >= c.dari);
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
    throw new Gagal(400, 'Permintaan tidak dikenal.');
  } catch (e) {
    if (e instanceof Gagal) return res.status(e.kode).json(Object.assign({ error: e.message }, e.extra));
    console.error('[pic]', e);
    return res.status(500).json({ error: 'Terjadi kesalahan di server. Coba lagi sebentar.' });
  }
};
