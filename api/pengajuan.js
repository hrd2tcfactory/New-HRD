// Fungsi server Vercel: form pengajuan cuti/sakit/izin dan SPKL lembur dari HP karyawan (halaman /form, tanpa login).
// Alur: karyawan kirim → atasan setujui lewat link di email → HRD setujui di aplikasi (Absensi → Pengajuan) → masuk absensi/lembur.
// Karyawan dikenali dari nomor WhatsApp di data karyawan. Variabel lingkungan: FIREBASE_SERVICE_ACCOUNT (wajib), GMAIL_USER,
// GMAIL_APP_PASSWORD, ALLOWED_EMAILS, APP_URL (opsional), MAIL_REPLY_TO (opsional).
const crypto = require('crypto');
const admin = require('firebase-admin');
const nodemailer = require('nodemailer');
const P = require('../lib/pengajuan');
const FIREBASE_API_KEY = process.env.FIREBASE_API_KEY || 'AIzaSyDqhQJU69-ORsBwqbS78rTWbvObo0xXsyA';
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

function db() {
  if (!admin.apps.length) admin.initializeApp({ credential: admin.credential.cert(JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT)) });
  return admin.firestore();
}
const toMap = (snap) => { const o = {}; snap.forEach((d) => { o[d.id] = d.data(); }); return o; };
const baseUrl = (req) => (/^https:\/\/[a-z0-9.-]+$/i.test(process.env.APP_URL || '') ? process.env.APP_URL : 'https://' + String(req.headers.host || '').replace(/[^a-z0-9.:-]/gi, ''));
let transport = null;
async function kirimEmail(settings, to, subject, html) {
  if (!to || !process.env.GMAIL_USER || !process.env.GMAIL_APP_PASSWORD) return false;
  const firma = String(settings.nama || 'HRD').replace(/["\r\n]/g, '');
  transport = transport || nodemailer.createTransport({ service: 'gmail', auth: { user: process.env.GMAIL_USER, pass: process.env.GMAIL_APP_PASSWORD } });
  const mail = { from: '"' + firma + '" <' + process.env.GMAIL_USER + '>', to, subject, html: html + '<p style="color:#666;font-size:12px">Email otomatis dari aplikasi HRD ' + esc(firma) + '.</p>' };
  if (process.env.MAIL_REPLY_TO) mail.replyTo = process.env.MAIL_REPLY_TO;
  try { await transport.sendMail(mail); return true; } catch (e) { console.error('[pengajuan] email', e && e.code); return false; }
}
async function verifyHrd(req) {
  const m = /^Bearer (.+)$/.exec(req.headers.authorization || '');
  if (!m) return null;
  const r = await fetch('https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=' + FIREBASE_API_KEY, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ idToken: m[1] }),
  });
  if (!r.ok) return null;
  const u = ((await r.json()).users || [])[0];
  const allowed = (process.env.ALLOWED_EMAILS || '').toLowerCase().split(',').map((s) => s.trim()).filter(Boolean);
  return u && u.email && allowed.includes(u.email.toLowerCase()) ? u.email : null;
}
const atasanList = (st) => ((st.formAtasan || []).filter((a) => a && a.nama && EMAIL_RE.test(a.email || '')));
const STATUS = { atasan: 'Menunggu atasan', hrd: 'Menunggu HRD', disetujui: 'Disetujui', ditolak: 'Ditolak' };
function detailHtml(p) {
  const rows = p.jenis === 'lembur'
    ? [['Jenis', P.TIPE_LEMBUR[p.tipe]], ['Tanggal', P.hariTgl(p.tanggal)], ['Jam', p.mulai + '–' + p.selesai + ' (' + p.jam + ' jam)'], ['Karyawan', p.karyawan.map((k) => k.nama).join(', ')], ['Pekerjaan', p.alasan], ['Diajukan oleh', p.nama]]
    : [['Nama', p.nama + (p.jabatan ? ' · ' + p.jabatan : '')], ['Jenis', P.JENIS[p.jenis]], ['Tanggal', p.dari === p.sampai ? P.hariTgl(p.dari) : P.fmtD(p.dari) + ' – ' + P.fmtD(p.sampai)], ['Hari kerja', p.hari + ' hari'], ['Alasan', p.alasan]];
  return '<table style="border-collapse:collapse;font-size:14px">' + rows.map((r) => '<tr><td style="padding:4px 12px 4px 0;color:#5d6879;vertical-align:top">' + esc(r[0]) + '</td><td style="padding:4px 0"><b>' + esc(r[1]) + '</b></td></tr>').join('') + '</table>';
}
function halaman(judul, isi) {
  return '<!doctype html><html lang="id"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>' + esc(judul) + '</title>' +
    '<style>body{font:15px/1.5 system-ui,sans-serif;background:#f3f4f6;color:#16202e;margin:0;padding:24px 16px}.c{max-width:460px;margin:0 auto;background:#fff;border:1px solid #d9dde5;border-radius:16px;padding:20px}h1{font-size:20px;margin:0 0 12px}' +
    'button{font:600 15px system-ui;border-radius:10px;padding:11px 16px;border:1px solid #d9dde5;background:#fff;cursor:pointer}.ok{background:#1d7a46;border-color:#1d7a46;color:#fff}textarea{width:100%;box-sizing:border-box;border:1px solid #d9dde5;border-radius:10px;padding:9px;font:14px system-ui;margin:8px 0}.s{color:#5d6879;font-size:13px}</style></head><body><div class="c"><h1>' + esc(judul) + '</h1>' + isi + '</div></body></html>';
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (!process.env.FIREBASE_SERVICE_ACCOUNT) {
    if (req.method === 'GET') return res.status(503).send(halaman('Belum aktif', '<p>Form pengajuan belum diaktifkan oleh HRD.</p>'));
    return res.status(503).json({ error: 'Form belum diaktifkan HRD (FIREBASE_SERVICE_ACCOUNT belum diatur).' });
  }
  try {
    const fs = db();
    const q = req.method === 'GET' ? req.query || {} : req.body || {};
    const a = String(q.a || '');
    const settings = (await fs.doc('settings/company').get()).data() || {};

    // ---- Atasan membuka link di email ----
    if (a === 'atasan' || a === 'putus') {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      const id = String(q.id || '').replace(/[^A-Za-z0-9]/g, ''); const ref = fs.doc('pengajuan/' + id); const snap = id ? await ref.get() : null;
      const p = snap && snap.exists ? snap.data() : null;
      if (!p || !q.t || typeof p.token !== 'string' || !crypto.timingSafeEqual(Buffer.from(String(q.t).padEnd(64).slice(0, 64)), Buffer.from(p.token.padEnd(64).slice(0, 64))))
        return res.status(404).send(halaman('Link tidak berlaku', '<p>Pengajuan tidak ditemukan atau link sudah tidak berlaku.</p>'));
      if (p.status !== 'atasan') return res.status(200).send(halaman('Sudah diputuskan', detailHtml(p) + '<p>Status sekarang: <b>' + esc(STATUS[p.status] || p.status) + '</b>.</p>'));
      if (a === 'atasan' || req.method !== 'POST')
        return res.status(200).send(halaman('Persetujuan ' + (p.jenis === 'lembur' ? 'SPKL lembur' : P.JENIS[p.jenis].toLowerCase()), '<p class="s">Untuk: ' + esc(p.atasan.nama) + '</p>' + detailHtml(p) +
          '<form method="post" action="/api/pengajuan"><input type="hidden" name="a" value="putus"><input type="hidden" name="id" value="' + esc(id) + '"><input type="hidden" name="t" value="' + esc(q.t) + '">' +
          '<textarea name="ket" rows="2" maxlength="200" placeholder="Catatan (wajib bila ditolak)"></textarea><button class="ok" name="v" value="ok">Setujui</button> <button name="v" value="tolak">Tolak</button></form>' +
          '<p class="s">Setelah disetujui, pengajuan diteruskan ke HRD.</p>'));
      const ok = q.v === 'ok'; const ket = String(q.ket || '').trim().slice(0, 200);
      if (!ok && !ket) return res.status(400).send(halaman('Isi alasan', '<p>Alasan penolakan wajib diisi. Kembali dan isi kolom catatan.</p>'));
      const at = new Date().toISOString();
      const upd = { status: ok ? 'hrd' : 'ditolak', atasanAt: at, atasanKet: ket, token: admin.firestore.FieldValue.delete(), riwayat: admin.firestore.FieldValue.arrayUnion({ at, oleh: p.atasan.nama, aksi: ok ? 'disetujui atasan' : 'ditolak atasan' + (ket ? ': ' + ket : '') }) };
      if (!ok) upd.alasanTolak = ket;
      await ref.update(upd);
      const np = Object.assign({}, p, { status: upd.status });
      if (ok) {
        const to = ((settings.pengingat || {}).to || []).filter((x) => EMAIL_RE.test(x));
        if (to.length) await kirimEmail(settings, to.join(', '), 'Pengajuan menunggu HRD: ' + P.ringkas(p).slice(0, 90),
          '<p>' + esc(p.atasan.nama) + ' sudah menyetujui pengajuan berikut. Silakan setujui atau tolak di aplikasi HRD (Absensi → Pengajuan).</p>' + detailHtml(p) + '<p><a href="' + esc(baseUrl(req)) + '">Buka aplikasi HRD</a></p>');
      } else {
        const em = ((await fs.doc('employees/' + p.empId).get()).data() || {}).email;
        if (EMAIL_RE.test(em || '')) await kirimEmail(settings, em, 'Pengajuan ditolak atasan: ' + P.ringkas(p).slice(0, 90), '<p>Halo ' + esc(p.nama) + ',</p><p>Pengajuan Anda <b>ditolak</b> oleh ' + esc(p.atasan.nama) + '.</p>' + detailHtml(p) + '<p>Alasan: ' + esc(ket) + '</p>');
      }
      return res.status(200).send(halaman(ok ? 'Disetujui' : 'Ditolak', detailHtml(np) + '<p>' + (ok ? 'Terima kasih. Pengajuan sudah diteruskan ke HRD.' : 'Pengajuan ditolak dan karyawan diberi tahu.') + '</p>'));
    }

    if (req.method !== 'POST') return res.status(405).json({ error: 'Metode tidak diizinkan.' });

    // ---- HRD memberi kabar keputusan ke karyawan (dipanggil aplikasi setelah HRD menyetujui/menolak) ----
    if (a === 'kabar') {
      if (!(await verifyHrd(req))) return res.status(401).json({ error: 'Tidak berwenang.' });
      const id = String(q.id || '').replace(/[^A-Za-z0-9]/g, ''); const p = id ? (await fs.doc('pengajuan/' + id).get()).data() : null;
      if (!p || (p.status !== 'disetujui' && p.status !== 'ditolak')) return res.status(400).json({ error: 'Pengajuan belum diputuskan.' });
      const ids = p.jenis === 'lembur' ? [...new Set([p.empId].concat(p.karyawan.map((k) => k.id)))] : [p.empId];
      const emps = await Promise.all(ids.map((x) => fs.doc('employees/' + x).get().then((s) => s.data() || {})));
      const to = emps.map((e) => e.email).filter((x) => EMAIL_RE.test(x || ''));
      if (!to.length) return res.status(200).json({ ok: true, terkirim: 0 });
      const ok = p.status === 'disetujui';
      await kirimEmail(settings, to.join(', '), (ok ? 'Disetujui: ' : 'Ditolak: ') + P.ringkas(p).slice(0, 100),
        '<p>Halo,</p><p>Pengajuan berikut <b>' + (ok ? 'disetujui' : 'ditolak') + '</b> oleh HRD' + (p.nomor ? ' (No. ' + esc(p.nomor) + ')' : '') + '.</p>' + detailHtml(p) + (!ok && p.alasanTolak ? '<p>Alasan: ' + esc(p.alasanTolak) + '</p>' : ''));
      return res.status(200).json({ ok: true, terkirim: to.length });
    }

    if (a === 'ping') return res.status(200).json({ ok: true });
    // ---- Karyawan ----
    const emps = toMap(await fs.collection('employees').get());
    const me = P.cariKaryawan(emps, q.hp);
    if (!me) { await new Promise((r) => setTimeout(r, 800)); return res.status(404).json({ error: 'Nomor WhatsApp tidak terdaftar. Hubungi HRD untuk memperbarui nomor Anda.' }); }
    const atasan = atasanList(settings);

    if (a === 'cek') {
      const mine = toMap(await fs.collection('pengajuan').where('empId', '==', me.id).get());
      const riwayat = Object.values(mine).sort((x, y) => String(y.dibuat).localeCompare(String(x.dibuat))).slice(0, 10)
        .map((p) => ({ ringkas: P.ringkas(p), status: STATUS[p.status] || p.status, st: p.status, dibuat: p.dibuat, alasanTolak: p.alasanTolak || '' }));
      const rekan = Object.entries(emps).filter(([, e]) => e.aktif !== false).map(([id, e]) => ({ id, nama: e.nama, jabatan: e.jabatan || '' })).sort((x, y) => x.nama.localeCompare(y.nama));
      return res.status(200).json({ ok: true, id: me.id, nama: me.nama, jabatan: me.jabatan || '', atasan: atasan.map((x) => x.nama), rekan, riwayat, hariIni: P.nowWIB().tgl, minCuti: P.addDays(P.nowWIB().tgl, P.MIN_CUTI_HARI) });
    }

    if (a === 'kirim') {
      if (!atasan.length) return res.status(400).json({ error: 'HRD belum mengisi daftar atasan.' });
      const r = P.periksa(q, { emps, atasan, libur: settings.libur || [] });
      if (r.err) return res.status(400).json({ error: r.err });
      const d = r.data;
      if (d.jenis !== 'lembur') {
        const mine = Object.values(toMap(await fs.collection('pengajuan').where('empId', '==', me.id).get()));
        const bentrok = mine.find((p) => p.jenis !== 'lembur' && p.status !== 'ditolak' && p.dari <= d.sampai && p.sampai >= d.dari);
        if (bentrok) return res.status(400).json({ error: 'Sudah ada pengajuan di tanggal itu: ' + P.ringkas(bentrok) + ' (' + STATUS[bentrok.status] + ').' });
      }
      const at = new Date().toISOString(); const id = 'P' + Date.now().toString(36) + crypto.randomBytes(3).toString('hex'); const token = crypto.randomBytes(24).toString('hex');
      const doc = Object.assign({}, d, { empId: me.id, nama: me.nama, jabatan: me.jabatan || '', status: 'atasan', token, dibuat: at, riwayat: [{ at, oleh: me.nama, aksi: 'diajukan' }] });
      await fs.doc('pengajuan/' + id).set(doc);
      const link = baseUrl(req) + '/api/pengajuan?a=atasan&id=' + id + '&t=' + token;
      const sent = await kirimEmail(settings, d.atasan.email, 'Mohon persetujuan: ' + P.ringkas(doc).slice(0, 90) + ' - ' + me.nama,
        '<p>Halo ' + esc(d.atasan.nama) + ',</p><p>Ada pengajuan yang menunggu persetujuan Anda:</p>' + detailHtml(doc) +
        '<p style="margin:18px 0"><a href="' + esc(link) + '" style="background:#1f4fa3;color:#fff;padding:10px 16px;border-radius:8px;text-decoration:none;font-weight:600">Buka &amp; setujui / tolak</a></p>');
      return res.status(200).json({ ok: true, id, emailAtasan: sent, ringkas: P.ringkas(doc) });
    }
    return res.status(400).json({ error: 'Permintaan tidak dikenal.' });
  } catch (e) {
    console.error('[pengajuan]', e);
    return res.status(500).json({ error: 'Terjadi kesalahan di server. Coba lagi sebentar.' });
  }
};
