// Tes aturan form pengajuan karyawan (lib/pengajuan.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const P = require('../lib/pengajuan');

const emps = { K1: { nama: 'BUDI', wa: '6281234567890', aktif: true }, K2: { nama: 'SITI', wa: '0812-1111-2222', aktif: true }, K3: { nama: 'LAMA', wa: '6289999999999', aktif: false } };
const atasan = [{ nama: 'WAWAN', email: 'w@contoh.id' }];
// 17 Des 2026 10.00 WIB
const now = Date.UTC(2026, 11, 17, 3, 0);
const ctx = { emps, atasan, libur: ['2026-12-25'], now };

test('karyawan dikenali dari nomor WhatsApp (format apa saja), nonaktif ditolak', () => {
  assert.equal(P.cariKaryawan(emps, '0812 3456 7890').id, 'K1');
  assert.equal(P.cariKaryawan(emps, '+62 812-1111-2222').id, 'K2');
  assert.equal(P.cariKaryawan(emps, '6289999999999'), null);
  assert.equal(P.cariKaryawan(emps, '0812'), null);
});

test('cuti tahunan paling lambat H-7; hari kerja tanpa Minggu & libur', () => {
  assert.match(P.periksa({ jenis: 'cuti', dari: '2026-12-23', sampai: '2026-12-23', alasan: 'x', atasan: 0 }, ctx).err, /7 hari sebelumnya.*24 Des 2026/);
  const r = P.periksa({ jenis: 'cuti', dari: '2026-12-24', sampai: '2026-12-28', alasan: 'Acara', atasan: 0 }, ctx);
  assert.deepEqual(r.data.tanggalList, ['2026-12-24', '2026-12-26', '2026-12-28'], '25 libur, 27 Minggu');
  assert.equal(r.data.hari, 3);
  assert.ok(P.periksa({ jenis: 'sakit', dari: '2026-12-15', alasan: 'demam', atasan: 0 }, ctx).data, 'sakit boleh menyusul');
  assert.match(P.periksa({ jenis: 'izin', dari: '2026-12-18', alasan: 'x' }, ctx).err, /atasan/);
});

test('SPKL wajib sebelum lembur dimulai', () => {
  const b = { jenis: 'lembur', tanggal: '2026-12-17', tipe: 'jam', mulai: '09:30', selesai: '12:00', karyawan: ['K1'], alasan: 'order', atasan: 0 };
  assert.match(P.periksa(b, ctx).err, /sebelum lembur/);
  const r = P.periksa(Object.assign({}, b, { mulai: '17:00', selesai: '20:30', karyawan: ['K1', 'K2', 'K1'] }), ctx);
  assert.equal(r.data.jam, 3.5);
  assert.deepEqual(r.data.karyawan.map((k) => k.id), ['K1', 'K2']);
  assert.match(P.periksa(Object.assign({}, b, { tanggal: '2026-12-19', tipe: 'LM' }), ctx).err, /bukan hari Minggu/);
  assert.match(P.periksa(Object.assign({}, b, { tanggal: '2026-12-19', karyawan: ['K3'] }), ctx).err, /Pilih karyawan/);
  assert.equal(P.jamLembur('22:00', '02:00'), 4, 'lewat tengah malam');
});
