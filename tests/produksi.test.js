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
test('cocokShift & cocokOt', () => {
  assert.strictEqual(PR.cocokShift('1', 'H'), 'c');
  assert.strictEqual(PR.cocokShift('2', 'SH'), 'c');
  assert.strictEqual(PR.cocokShift('', 'H'), 'x');
  assert.strictEqual(PR.cocokShift('3', 'S'), 'x');
  assert.strictEqual(PR.cocokShift('S', 'S'), 'c');
  assert.strictEqual(PR.cocokShift('1', ''), 'x');
  assert.strictEqual(PR.cocokShift('OFF', ''), '');
  assert.strictEqual(PR.cocokOt(3, 3, 'H'), 'c');
  assert.strictEqual(PR.cocokOt(3, 2, 'H'), 'x');
  assert.strictEqual(PR.cocokOt(0, 0, 'H'), '');
  assert.strictEqual(PR.cocokOt(7, 0, 'LM'), 'c');
  assert.strictEqual(PR.cocokOt(0, 0, 'LTM'), 'x');
});
test('hrdBulan gabung periode yang melewati batas bulan', () => {
  const p1 = { absensi: { K1: { '2026-11-30': 'H', '2026-12-01': 'H' } }, lembur: { K1: { '2026-12-01': 2, '2026-11-29': 1 } } };
  const p2 = { absensi: { K1: { '2026-12-21': 'S' } }, lembur: {} };
  const h = PR.hrdBulan([p1, p2], '2026-12', ['K1']);
  assert.deepStrictEqual(h, { abs: { K1: { '2026-12-01': 'H', '2026-12-21': 'S' } }, lem: { K1: { '2026-12-01': 2 } } });
});
test('selisih: hari yang belum dicatat manager tidak dianggap beda', () => {
  const doc = { shift: { K1: { '2026-12-01': '1', '2026-12-02': '1' }, K2: { '2026-12-01': '1' } }, ot: { K1: { '2026-12-01': 3 } } };
  const hrd = { abs: { K1: { '2026-12-01': 'H', '2026-12-02': 'S', '2026-12-03': 'H' }, K2: { '2026-12-01': 'H', '2026-12-02': 'H' } }, lem: { K1: { '2026-12-01': 2 } } };
  const out = PR.selisih(doc, hrd, ['K1', 'K2'], '2026-12', '2026-12-03');
  assert.deepStrictEqual(out.map((x) => x.id + x.t.slice(8) + x.j), ['K101o', 'K102s', 'K202s']);
});
test('selisih: karyawan tanpa isian sama sekali di bulan itu dilewati', () => {
  const doc = { shift: { K1: { '2026-12-01': '1' } }, ot: {} };
  const hrd = { abs: { K1: { '2026-12-01': 'H' }, K3: { '2026-12-01': 'H' } }, lem: {} };
  assert.deepStrictEqual(PR.selisih(doc, hrd, ['K1', 'K3'], '2026-12', '2026-12-18'), []);
});
