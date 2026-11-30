// Karyawan yang sudah keluar: hilang dari absensi bila tidak ada kehadiran, kecuali gajinya belum dibayar.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadApp, baseSettings } = require('./app');

test('karyawan keluar tanpa kehadiran tidak tampil; dengan kehadiran atau gaji tertunggak tetap tampil', () => {
  const app = loadApp();
  app.S.settings = baseSettings();
  app.S.emps = {
    A: { id: 'A', nama: 'AKTIF', jabatan: 'OPERATOR' },
    B: { id: 'B', nama: 'KELUAR KOSONG', aktif: false, tglKeluar: '2026-11-25' },
    C: { id: 'C', nama: 'KELUAR HADIR', aktif: false, tglKeluar: '2026-11-25' },
    D: { id: 'D', nama: 'KELUAR ALPHA', aktif: false, tglKeluar: '2026-11-25' },
    E: { id: 'E', nama: 'KELUAR TERTUNGGAK', aktif: false, tglKeluar: '2026-10-10', gajiTertunggak: true },
    F: { id: 'F', nama: 'KELUAR LEMBUR', aktif: false, tglKeluar: '2026-11-25' },
  };
  app.S.periods = { '2026-12': { absensi: { C: { '2026-11-23': 'H' }, D: { '2026-11-23': 'A', '2026-11-24': 'A' } }, lembur: { F: { '2026-11-22': 3 } } } };
  const ids = app.periodEmps('2026-12').map((e) => e.id).sort();
  assert.deepEqual(ids, ['A', 'C', 'E', 'F']);
});
