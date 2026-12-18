// Fungsi server Vercel: daftar tanggal merah dari kalender publik Google "Hari Libur di Indonesia".
// GET /api/libur?y=2027 → {ok, y, libur:[{tgl,nama,jenis:'libur'|'cuti'|'peringatan',ket}]}. Data publik, tanpa login.
// Dipakai di aplikasi HRD: Pengaturan → Absensi → Ambil dari Google Kalender (HRD memeriksa dulu sebelum disimpan).
const L = require('../lib/libur');
let cache = { t: 0, ics: '' };
module.exports = async (req, res) => {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Metode tidak diizinkan.' });
  const y = String((req.query && req.query.y) || new Date().getFullYear());
  if (!/^20\d{2}$/.test(y)) return res.status(400).json({ error: 'Tahun tidak valid.' });
  try {
    if (!cache.ics || Date.now() - cache.t > 6 * 3600e3) {
      const r = await fetch(L.ICS_URL, { headers: { 'user-agent': 'hrd-app' } });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      cache = { t: Date.now(), ics: await r.text() };
    }
    res.setHeader('Cache-Control', 'public, s-maxage=21600, max-age=0');
    return res.status(200).json({ ok: true, y, libur: L.parseIcs(cache.ics, y) });
  } catch (e) {
    console.error('[libur]', e && e.message);
    return res.status(502).json({ error: 'Kalender Google tidak bisa dibuka sekarang. Coba lagi nanti, atau isi tanggal merah manual.' });
  }
};
