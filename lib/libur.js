// Tanggal merah dari kalender publik Google "Hari Libur di Indonesia" (format iCalendar).
// Tiap acara digolongkan: 'libur' (libur nasional), 'cuti' (cuti bersama), 'peringatan' (hari peringatan, bukan libur).
// Cuti bersama dan hari peringatan tidak dicentang di aplikasi HRD; HRD tetap bisa mencentangnya manual.
const ICS_URL = 'https://calendar.google.com/calendar/ical/id.indonesian%23holiday%40group.v.calendar.google.com/public/basic.ics';
const CUTI_RE = /cuti\s*bersama|joint\s*(public\s*)?holiday|collective\s*leave|cuti\s*nasional/i;
const PERINGATAN_RE = /observance|perayaan|peringatan|hari\s*besar\s*nasional\s*\(bukan/i;

const unesc = (s) => String(s || '').replace(/\\n/gi, '\n').replace(/\\([,;\\])/g, '$1').trim();
// Hanya baris pertama keterangan yang dipakai: Google menambah kalimat "Untuk menyembunyikan perayaan, buka ... Hari libur di Indonesia".
function golong(nama, ket) {
  const k = String(ket || '').split('\n')[0];
  if (CUTI_RE.test(nama) || CUTI_RE.test(k)) return 'cuti';
  if (PERINGATAN_RE.test(k)) return 'peringatan';
  return 'libur';
}
// ics → [{tgl:'YYYY-MM-DD', nama, jenis, ket}] untuk tahun y (string 4 angka), urut tanggal, satu entri per tanggal+nama.
function parseIcs(ics, y) {
  const lines = String(ics || '').replace(/\r\n/g, '\n').replace(/\n[ \t]/g, '').split('\n');
  const out = []; let ev = null;
  for (const l of lines) {
    if (l === 'BEGIN:VEVENT') { ev = {}; continue; }
    if (l === 'END:VEVENT') {
      if (ev && ev.tgl && ev.nama && (!y || ev.tgl.slice(0, 4) === String(y))) {
        const hari = ev.akhir && ev.akhir > ev.tgl ? Math.round((Date.parse(ev.akhir) - Date.parse(ev.tgl)) / 864e5) : 1;
        for (let i = 0; i < Math.min(hari, 14); i++) {
          const d = new Date(Date.parse(ev.tgl) + i * 864e5).toISOString().slice(0, 10);
          if (!y || d.slice(0, 4) === String(y)) out.push({ tgl: d, nama: ev.nama, jenis: golong(ev.nama, ev.ket || ''), ket: (ev.ket || '').split('\n')[0].slice(0, 80) });
        }
      }
      ev = null; continue;
    }
    if (!ev) continue;
    const i = l.indexOf(':'); if (i < 0) continue;
    const k = l.slice(0, i).split(';')[0].toUpperCase(), v = l.slice(i + 1);
    const tg = (s) => { const m = /^(\d{4})(\d{2})(\d{2})/.exec(s); return m ? m[1] + '-' + m[2] + '-' + m[3] : ''; };
    if (k === 'DTSTART') ev.tgl = tg(v);
    else if (k === 'DTEND') ev.akhir = tg(v);
    else if (k === 'SUMMARY') ev.nama = unesc(v).slice(0, 120);
    else if (k === 'DESCRIPTION') ev.ket = unesc(v);
  }
  const seen = new Set();
  return out.filter((x) => { const s = x.tgl + '|' + x.nama; if (seen.has(s)) return false; seen.add(s); return true; })
    .sort((a, b) => a.tgl.localeCompare(b.tgl) || a.nama.localeCompare(b.nama));
}
module.exports = { ICS_URL, parseIcs, golong };
