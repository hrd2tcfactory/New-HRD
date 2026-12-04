const test = require('node:test');
const assert = require('node:assert');
const { loadApp } = require('./app');
const app = loadApp;

test('KPI: skor 1–5 dari target (makin besar makin baik)', () => {
  const { kpiSkor } = app();
  const x = { arah: 'naik', isi: 'orang', target: 95 };
  assert.strictEqual(kpiSkor(x, 105), 5);
  assert.strictEqual(kpiSkor(x, 97), 4);
  assert.strictEqual(kpiSkor(x, 86), 3);
  assert.strictEqual(kpiSkor(x, 77), 2);
  assert.strictEqual(kpiSkor(x, 50), 1);
  assert.strictEqual(kpiSkor(x, ''), null);
  assert.strictEqual(kpiSkor(x, '97,5'), 4);
});

test('KPI: makin kecil makin baik dan hitungan telat', () => {
  const { kpiSkor } = app();
  const rej = { arah: 'turun', isi: 'orang', target: 2, satuan: '%' };
  assert.deepStrictEqual([0.8, 1.5, 2.4, 4, 6].map((v) => kpiSkor(rej, v)), [5, 4, 3, 2, 1]);
  const tl = { arah: 'turun', isi: 'telat', target: 1 };
  assert.deepStrictEqual([0, 1, 2, 3, 4, 9].map((v) => kpiSkor(tl, v)), [5, 4, 3, 2, 1, 1]);
});

test('KPI: skala atasan dan batas manual', () => {
  const { kpiSkor, kpiBatasTxt } = app();
  assert.strictEqual(kpiSkor({ arah: 'skala', target: 4 }, 5), 5);
  assert.strictEqual(kpiSkor({ arah: 'skala', target: 4 }, 9), 5);
  const m = { arah: 'naik', target: 90, batas: { s5: 100, s4: 90, s3: 70, s2: 50 } };
  assert.deepStrictEqual([100, 95, 75, 50, 10].map((v) => kpiSkor(m, v)), [5, 4, 3, 2, 1]);
  assert.deepStrictEqual([...kpiBatasTxt({ arah: 'turun', isi: 'orang', target: 2, satuan: '%' })], ['≤ 1%', '≤ 2%', '≤ 3%', '≤ 4%', 'di atasnya']);
});

test('KPI: nilai akhir rata-rata skor berbobot, kosong = belum lengkap', () => {
  const { S, kpiScore } = app();
  S.kpiD = { cnc: { nama: 'CNC', indikator: [
    { k: 'a', nama: 'Reject', arah: 'turun', isi: 'orang', target: 2, bobot: 50 },
    { k: 'b', nama: 'Produksi', arah: 'naik', isi: 'tim', target: 95, bobot: 30 },
    { k: 'c', nama: 'Atasan', arah: 'skala', isi: 'orang', target: 4, bobot: 20 },
  ] } };
  const e = { id: 'E1', nama: 'A', kpiDivisi: 'CNC', grupShift: 'A' };
  S.emps = { E1: e };
  S.kpiN = { '2027-01': { nilai: { E1: { a: 1.5, c: 5 } }, tim: { cnc: { A: { b: 97 } } } } };
  const r = kpiScore(e, '2027-01');
  assert.strictEqual(r.done, 3);
  assert.ok(Math.abs(r.skor - (4 * 50 + 4 * 30 + 5 * 20) / 100) < 1e-9);
  S.kpiN['2027-01'].tim.cnc.A.b = null;
  assert.strictEqual(kpiScore(e, '2027-01').skor, null);
  // bulan yang sudah dinilai memakai salinan indikatornya
  S.kpiN['2027-01'].tim.cnc.A.b = 97;
  S.kpiN['2027-01'].tpl = { cnc: S.kpiD.cnc.indikator.slice(0, 1).map((x) => Object.assign({}, x, { bobot: 100 })) };
  assert.strictEqual(kpiScore(e, '2027-01').skor, 4);
});

test('KPI: kehadiran 100% dapat skor 5 walau target 97%', () => {
  const { kpiSkor, kpiBatasTxt } = loadApp();
  const x = { arah: 'naik', isi: 'hadir', target: 97, satuan: '%' };
  assert.strictEqual(kpiSkor(x, 100), 5);
  assert.strictEqual(kpiSkor(x, 98), 4);
  assert.strictEqual(kpiBatasTxt(x)[0], '≥ 100%');
});
