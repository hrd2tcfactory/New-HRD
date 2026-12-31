// Tes aturan portal PIC (lib/pic.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const P = require('../lib/pic');

// 17 Des 2026 10.00 WIB
const now = Date.UTC(2026, 11, 17, 3, 0);
const kar = {
  K1: { nama: 'ANDI', bagian: 'Produksi CNC', lb: false, sisa: { 2026: 9 } },
  K2: { nama: 'YAHYA', bagian: 'Admin', lb: true, sisa: { 2026: 6 } },
  K3: { nama: 'CITRA', bagian: 'Gudang', lb: false, sisa: { 2026: 2, 2027: 12 } },
};
const ctx = { kar, libur: ['2026-12-25', '2027-01-01'], now, cutiYear: (d) => (d <= '2027-01-20' ? 2026 : 2027) };

test('hari Minggu tidak dihitung; tanggal merah tidak dihitung hanya untuk karyawan bebas libur', () => {
  // Sab 26 – Sel 29 Des: Minggu 27 dilewati → 3 hari
  assert.deepEqual(P.hariCuti('2026-12-26', '2026-12-29', ctx.libur, false).hari, ['2026-12-26', '2026-12-28', '2026-12-29']);
  // Kam 24 – Sab 26 Des: 25 Des tanggal merah
  assert.equal(P.hariCuti('2026-12-24', '2026-12-26', ctx.libur, true).hari.length, 2);
  assert.equal(P.hariCuti('2026-12-24', '2026-12-26', ctx.libur, false).hari.length, 3);
});

test('Approval Cuti kolektif: satu data per karyawan, H-7 dan sisa kurang hanya ditandai', () => {
  const r = P.periksaCuti({ tglAju: '2026-12-17', items: [
    { empId: 'K1', dari: '2026-12-26', sampai: '2026-12-29', alasan: '' },
    { empId: 'K2', dari: '2026-12-23', sampai: '2026-12-26', alasan: 'Menikahkan adik' },
    { empId: 'K3', dari: '2027-01-04', sampai: '2027-01-08' },
  ] }, ctx);
  assert.equal(r.err, undefined);
  assert.deepEqual(r.data.map((d) => d.hari), [3, 3, 5]);
  assert.deepEqual(r.data[0].tanda, []);
  assert.match(r.data[1].tanda.join(), /H-7/);
  assert.match(r.data[2].tanda.join(), /Sisa cuti 2, diajukan 5/);
  assert.equal(r.data[1].alasan, 'Menikahkan adik');
});

test('Approval Cuti menolak nama di luar daftar, tanggal terbalik, dan cuti yang seluruhnya hari Minggu', () => {
  assert.match(P.periksaCuti({ items: [{ empId: 'X', dari: '2026-12-28' }] }, ctx).err, /pilih nama/);
  assert.match(P.periksaCuti({ items: [{ empId: 'K1', dari: '2026-12-29', sampai: '2026-12-28' }] }, ctx).err, /sebelum tanggal mulai/);
  assert.match(P.periksaCuti({ items: [{ empId: 'K1', dari: '2026-12-27', sampai: '2026-12-27' }] }, ctx).err, /tidak ada hari cuti/);
  assert.match(P.periksaCuti({ tglAju: '2026-12-20', items: [{ empId: 'K1', dari: '2026-12-28' }] }, ctx).err, /setelah hari ini/);
});

test('SPKL: jam, karyawan dan pekerjaan per baris; tanggal lampau boleh tapi ditandai; jenis Minggu harus hari Minggu', () => {
  const ok = P.periksaSpkl({ tanggal: '2026-12-19', tipe: 'jam', baris: [
    { empId: 'K1', mulai: '17:00', selesai: '20:00', kerja: 'Kejar order' },
    { empId: 'K3', mulai: '17.00', selesai: '19.00', kerja: 'Packing' },
  ] }, ctx);
  assert.equal(ok.err, undefined);
  assert.deepEqual(ok.data.baris.map((b) => [b.nama, b.bagian, b.jam]), [['ANDI', 'Produksi CNC', 3], ['CITRA', 'Gudang', 2]]);
  assert.equal(ok.data.totalJam, 5);
  assert.match(P.periksaSpkl({ tanggal: '2026-12-17', tipe: 'jam', baris: [{ empId: 'K1', mulai: '09:00', selesai: '12:00', kerja: 'x' }] }, ctx).data.tanda.join(), /setelah lembur/);
  assert.match(P.periksaSpkl({ tanggal: '2026-11-01', tipe: 'jam', baris: [{ empId: 'K1', mulai: '17:00', selesai: '20:00', kerja: 'x' }] }, ctx).err, /31 hari/);
  assert.equal(P.periksaSpkl({ tanggal: '2026-12-17', tipe: 'jam', baris: [{ empId: 'K1', mulai: '17:00', selesai: '20:00', kerja: 'x' }] }, ctx).err, undefined);
  assert.match(P.periksaSpkl({ tanggal: '2026-12-19', tipe: 'LM', baris: [{ empId: 'K1', mulai: '08:00', selesai: '16:00', kerja: 'x' }] }, ctx).err, /bukan hari Minggu/);
  assert.match(P.periksaSpkl({ tanggal: '2026-12-19', tipe: 'jam', baris: [{ empId: 'K1', mulai: '17:00', selesai: '20:00', kerja: '' }] }, ctx).err, /isi pekerjaan/);
  assert.match(P.periksaSpkl({ tanggal: '2026-12-19', tipe: 'jam', baris: [{ empId: 'K1', mulai: '17:00', selesai: '20:00', kerja: 'a' }, { empId: 'K1', mulai: '17:00', selesai: '20:00', kerja: 'b' }] }, ctx).err, /dua kali/);
  assert.match(P.periksaSpkl({ tanggal: '2026-12-26', tipe: 'LTM', baris: [{ empId: 'K1', mulai: '08:00', selesai: '12:00', kerja: 'x' }] }, ctx).data.tanda.join(), /tanggal merah/);
});

test('PIN: hash cocok, aturan kekuatan', () => {
  const h = P.buatHash('482915');
  assert.ok(P.cocok('482915', h.salt, h.hash));
  assert.ok(!P.cocok('482916', h.salt, h.hash));
  assert.match(P.pinOk('123456'), /mudah/);
  assert.match(P.pinOk('111111'), /mudah/);
  assert.match(P.pinOk('12a456'), /6 angka/);
  assert.equal(P.pinOk('482915'), '');
  assert.equal(P.normHp('0812-3456-7890'), '6281234567890');
});
