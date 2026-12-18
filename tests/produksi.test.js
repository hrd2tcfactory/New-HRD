const test = require('node:test');
const assert = require('node:assert');
const PR = require('../lib/produksi');

const ctx = { kar: { K1: { nama: 'ANDI' }, K2: { nama: 'BUDI' } }, hariIni: '2026-12-18' };

test('periksaUbah: normalisasi shift & over time', () => {
  const r = PR.periksaUbah({ bulan: '2026-12', ubah: [{ id: 'K1', t: '2026-12-01', j: 's', v: ' 2 ' }, { id: 'K1', t: '2026-12-02', j: 's', v: 'off' }, { id: 'K2', t: '2026-12-03', j: 'o', v: '1,5' }, { id: 'K2', t: '2026-12-04', j: 's', v: '' }] }, ctx);
  assert.deepStrictEqual(r.list.map((x) => x.v), ['2', 'OFF', 1.5, '']);
});
test('periksaUbah: tolak data salah', () => {
  const base = { id: 'K1', t: '2026-12-01', j: 's', v: '1' };
  const e = (u, b) => PR.periksaUbah({ bulan: b || '2026-12', ubah: [Object.assign({}, base, u)] }, ctx).err;
  assert.ok(e({ id: 'K9' }));
  assert.ok(e({ t: '2026-11-30' }));
  assert.ok(e({ t: '2026-12-19' }), 'tanggal belum lewat');
  assert.ok(e({ v: '4' }));
  assert.ok(e({ j: 'o', v: '25' }));
  assert.ok(e({ j: 'o', v: '1.2' }));
  assert.ok(e({}, '2026-13'));
  assert.ok(PR.periksaUbah({ bulan: '2026-12', ubah: [] }, ctx).err);
});
test('terapkan: isi, ganti, hapus', () => {
  let d = PR.terapkan({}, [{ id: 'K1', t: '2026-12-01', j: 's', v: '1' }, { id: 'K1', t: '2026-12-01', j: 'o', v: 2 }]);
  assert.deepStrictEqual(d, { shift: { K1: { '2026-12-01': '1' } }, ot: { K1: { '2026-12-01': 2 } } });
  d = PR.terapkan(d, [{ id: 'K1', t: '2026-12-01', j: 's', v: '' }, { id: 'K1', t: '2026-12-01', j: 'o', v: 0 }]);
  assert.deepStrictEqual(d, { shift: {}, ot: {} });
});
test('rentangOt: minggu Sabtu–Jumat yang Selasanya di bulan itu (sama dengan sheet)', () => {
  assert.deepStrictEqual([PR.rentangOt('2026-12').mulai, PR.rentangOt('2026-12').akhir], ['2026-11-28', '2027-01-01']);
  assert.deepStrictEqual([PR.rentangOt('2026-11').mulai, PR.rentangOt('2026-11').akhir], ['2026-10-31', '2026-11-27']);
  assert.deepStrictEqual([PR.rentangOt('2026-10').mulai, PR.rentangOt('2026-10').akhir], ['2026-10-03', '2026-10-30']);
  assert.strictEqual(PR.rentangOt('2026-12').minggu.length, 5);
  // tiap tanggal masuk tepat satu periode
  const s = new Set(); ['2026-10', '2026-11', '2026-12'].forEach((b) => { const r = PR.rentangOt(b); for (let t = r.mulai; t <= r.akhir; t = new Date(Date.parse(t) + 864e5).toISOString().slice(0, 10)) { assert.ok(!s.has(t)); s.add(t); } });
});
test('periksaUbah: over time ikut periode Sabtu–Jumat, sd divalidasi', () => {
  assert.ok(!PR.periksaUbah({ bulan: '2026-12', ubah: [{ id: 'K1', t: '2026-11-28', j: 'o', v: '8' }] }, ctx).err);
  assert.ok(PR.periksaUbah({ bulan: '2026-12', ubah: [{ id: 'K1', t: '2026-11-28', j: 's', v: '1' }] }, ctx).err);
  assert.ok(PR.periksaUbah({ bulan: '2026-11', ubah: [{ id: 'K1', t: '2026-11-28', j: 'o', v: '8' }] }, ctx).err);
  assert.deepStrictEqual(PR.periksaUbah({ bulan: '2026-12', ubah: [], sd: '2026-12-17' }, ctx), { list: [], sd: '2026-12-17' });
  assert.ok(PR.periksaUbah({ bulan: '2026-12', ubah: [], sd: '2026-12-19' }, ctx).err);
  assert.ok(PR.periksaUbah({ bulan: '2026-12', ubah: [], sd: '2026-11-30' }, ctx).err);
  assert.deepStrictEqual(PR.periksaUbah({ bulan: '2026-12', ubah: [{ id: 'K1', t: '2026-12-01', j: 's', v: '2.0' }, { id: 'K1', t: '2026-12-02', j: 's', v: 'sh' }, { id: 'K1', t: '2026-12-03', j: 's', v: 't' }] }, ctx).list.map((x) => x.v), ['2', 'SH', 'T']);
});
test('cocokShift: kosong = masuk, dibandingkan sampai sd', () => {
  const B = { libur: false, banding: true, hrdAda: true }, N = { libur: false, banding: false, hrdAda: true }, M = { libur: true, banding: true, hrdAda: true };
  assert.strictEqual(PR.cocokShift('', 'H', B), '');
  assert.strictEqual(PR.cocokShift('', 'S', B), 'x', 'HRD sakit, sheet kosong');
  assert.strictEqual(PR.cocokShift('', 'S', N), '', 'sesudah sd tidak dibandingkan');
  assert.strictEqual(PR.cocokShift('', '', B), '');
  assert.strictEqual(PR.cocokShift('I', 'H', N), 'x', 'yang ditulis selalu dibandingkan');
  assert.strictEqual(PR.cocokShift('S', 'S', B), 'c');
  assert.strictEqual(PR.cocokShift('S', 'I', B), 'x');
  assert.strictEqual(PR.cocokShift('OFF', 'C', B), 'c');
  assert.strictEqual(PR.cocokShift('2', 'H', B), 'c');
  assert.strictEqual(PR.cocokShift('T', 'H', B), 'c');
  assert.strictEqual(PR.cocokShift('SH', 'H', B), 'x');
  assert.strictEqual(PR.cocokShift('SH', 'SH', B), 'c');
  assert.strictEqual(PR.cocokShift('I', '', { libur: false, banding: true, hrdAda: false }), '', 'HRD belum isi tanggal itu');
  assert.strictEqual(PR.cocokShift('I', '', B), 'x');
  assert.strictEqual(PR.cocokShift('', '', M), '');
  assert.strictEqual(PR.cocokShift('', 'LM', M), 'x', 'HRD lembur Minggu, sheet kosong');
  assert.strictEqual(PR.cocokShift('L', 'LM', M), 'c');
  assert.strictEqual(PR.cocokShift('L', '', M), 'x');
});
test('cocokOt', () => {
  const B = { banding: true }, N = { banding: false };
  assert.strictEqual(PR.cocokOt(3, 3, 'H', N), 'c');
  assert.strictEqual(PR.cocokOt(3, 2, 'H', N), 'x');
  assert.strictEqual(PR.cocokOt(0, 2, 'H', N), '');
  assert.strictEqual(PR.cocokOt(0, 2, 'H', B), 'x');
  assert.strictEqual(PR.cocokOt(8, 0, 'LM', N), 'c');
  assert.strictEqual(PR.cocokOt(0, 0, 'LM', B), 'x');
  assert.strictEqual(PR.cocokOt(0, 0, '', B), '');
});
test('hrdBulan gabung periode dan ikut rentang over time', () => {
  const p1 = { absensi: { K1: { '2026-11-28': 'LM', '2026-11-20': 'H', '2026-12-01': 'H' }, K9: { '2026-12-02': 'H' } }, lembur: { K1: { '2026-11-28': 8 } } };
  const p2 = { absensi: { K1: { '2027-01-01': 'H', '2027-01-02': 'H' } }, lembur: {} };
  const h = PR.hrdBulan([p1, p2], '2026-12', ['K1']);
  assert.deepStrictEqual(h.abs, { K1: { '2026-11-28': 'LM', '2026-12-01': 'H', '2027-01-01': 'H' } });
  assert.deepStrictEqual(h.lem, { K1: { '2026-11-28': 8 } });
  assert.deepStrictEqual(h.ada, ['2026-11-28', '2026-12-01', '2026-12-02', '2027-01-01']);
});
test('selisih & idsBanding', () => {
  const doc = { sd: '2026-12-03', shift: { K1: { '2026-12-02': 'I' } }, ot: { K2: { '2026-11-30': 4 } } };
  const atur = { grup: { K1: 'Grup A', K3: 'Grup A', K4: 'Grup B', KX: 'Grup B' } };
  const ids = PR.idsBanding(doc, atur, ['K1', 'K2', 'K3', 'K4']);
  assert.deepStrictEqual(ids.sort(), ['K1', 'K2', 'K3', 'K4']);
  const hrd = { abs: { K1: { '2026-12-01': 'H', '2026-12-02': 'H' }, K3: { '2026-12-01': 'S', '2026-12-05': 'S' }, K4: { '2026-12-01': 'H' } }, lem: { K2: { '2026-11-30': 4 }, K4: { '2026-12-01': 2 } }, ada: ['2026-12-01', '2026-12-02', '2026-12-05'] };
  const out = PR.selisih(doc, hrd, ids, '2026-12', '2026-12-18', []);
  assert.deepStrictEqual(out.map((x) => x.id + ' ' + x.t + ' ' + x.j).sort(), ['K1 2026-12-02 s', 'K3 2026-12-01 s', 'K4 2026-12-01 o']);
});
test('periksaAtur: hanya karyawan dikenal, alias boleh "-"', () => {
  const r = PR.periksaAtur({ grup: { K1: ' Grup A ', K9: 'x', K2: '' }, mesin: { K1: 'MC.1&2' }, urut: { K1: '20', K2: -1 }, alias: { 'andi': 'K1', 'pkl x': '-', 'zz': 'K9' } }, new Set(['K1', 'K2']));
  assert.deepStrictEqual(r, { grup: { K1: 'Grup A' }, mesin: { K1: 'MC.1&2' }, urut: { K1: 20 }, alias: { andi: 'K1', 'pkl x': '-' } });
});
