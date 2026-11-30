// Log USB mesin absen (.txt): sandi XOR, pasangan jam masuk–pulang, shift malam dan longshift.
const test = require('node:test');
const assert = require('node:assert');
const { loadApp } = require('./app');

const app = loadApp();
const J = (o) => JSON.parse(JSON.stringify(o));
function logFile(rows, key) {
  const head = 'UDISKLOG\tversion=4\r\nNo\tMchn\tEnNo\t\tName\t\t\tMode\tIOMd\tDateTime\r\n';
  const body = rows.map((r, i) => [String(i + 1).padStart(6, '0'), 'MESIN', r[0], (r[1] + '                ').slice(0, 16), '268435456', r[2], r[3]].join('\t')).join('\r\n');
  const txt = head + body + '\r\n';
  return Uint8Array.from(txt, (ch) => ch.charCodeAt(0) ^ (key || 0));
}

test('membaca log USB yang disandikan dan memasangkan jam masuk–pulang', () => {
  const f = logFile([
    ['7', 'BUDI', '001', '2026/05/04  07:58:10'], ['7', 'BUDI', '002', '2026/05/04  17:02:00'],
    ['9', 'ANI', '001', '2026/05/04  23:47:00'], ['9', 'ANI', '002', '2026/05/05  08:15:00'],
  ], 0xd7);
  const M = app.mesinSusun(app.mesinTxt(f));
  assert.deepStrictEqual(Object.keys(M.people).sort(), ['7', '9']);
  assert.strictEqual(M.people['7'].nama, 'BUDI');
  assert.deepStrictEqual(J(M.jam['7']['2026-05-04']), [478, 1022]);
  // masuk 23.47 = shift 00.00 tanggal 5 Mei; jam masuk negatif (malam sebelumnya)
  assert.deepStrictEqual(J(M.jam['9']['2026-05-05']), [-13, 495]);
  assert.strictEqual(M.jam['9']['2026-05-04'], undefined);
  assert.strictEqual(M.from, '2026-05-04');
  assert.strictEqual(M.to, '2026-05-05');
});

test('file tanpa sandi juga terbaca', () => {
  const M = app.mesinSusun(app.mesinTxt(logFile([['3', 'C', '001', '2026/05/06  08:00:00'], ['3', 'C', '002', '2026/05/06  16:00:00']], 0)));
  assert.deepStrictEqual(J(M.jam['3']['2026-05-06']), [480, 960]);
});

test('longshift: pulang lalu lembur masuk disambung sampai lembur pulang', () => {
  const a = (d, m) => app.absMin(d, m);
  const dd = app.mesinJam([[a('2026-05-02', 946), 1, '2026-05-02', 946], [a('2026-05-03', 13), 2, '2026-05-03', 13], [a('2026-05-03', 15), 5, '2026-05-03', 15], [a('2026-05-03', 492), 6, '2026-05-03', 492]]);
  assert.deepStrictEqual(J(dd), { '2026-05-02': [946, 1440 + 492] });
});

test('dua kali scan pulang tanpa masuk: hari berikutnya ditandai tidak scan masuk', () => {
  const a = (d, m) => app.absMin(d, m);
  const dd = app.mesinJam([[a('2026-05-06', 1414), 1, '2026-05-06', 1414], [a('2026-05-07', 495), 2, '2026-05-07', 495], [a('2026-05-08', 494), 2, '2026-05-08', 494]]);
  assert.deepStrictEqual(J(dd['2026-05-07']), [-26, 495]);
  assert.deepStrictEqual(J(dd['2026-05-08']), [null, 494]);
});

test('scan pulang yang tertekan dua kali dalam beberapa menit diabaikan', () => {
  const a = (d, m) => app.absMin(d, m);
  const dd = app.mesinJam([[a('2026-05-09', 448), 1, '2026-05-09', 448], [a('2026-05-09', 450), 2, '2026-05-09', 450], [a('2026-05-09', 1020), 2, '2026-05-09', 1020]]);
  assert.deepStrictEqual(J(dd['2026-05-09']), [448, 1020]);
});

test('karyawan non-shift yang salah tekan tombol: scan pertama = masuk, terakhir = pulang', () => {
  const f = logFile([
    ['58', 'ENJANG', '002', '2026/11/19  07:00:04'], ['58', 'ENJANG', '002', '2026/11/19  16:20:22'],
    ['65', 'RIDWAN', '002', '2026/11/19  07:15:15'], ['65', 'RIDWAN', '001', '2026/11/19  16:06:34'],
    ['65', 'RIDWAN', '002', '2026/11/20  07:22:17'], ['58', 'ENJANG', '002', '2026/11/21  16:30:00'],
  ], 0xd7);
  app.S.emps = { K039: { id: 'K039', nama: 'ENJANG' }, K046: { id: 'K046', nama: 'RIDWAN' } };
  const M = app.mesinTxt(f);
  M.map = { 58: { id: 'K039' }, 65: { id: 'K046' } };
  app.mesinSusun(M);
  assert.deepStrictEqual(J(M.jam['58']['2026-11-19']), [420, 980]);
  assert.deepStrictEqual(J(M.jam['65']['2026-11-19']), [435, 966]);
  assert.deepStrictEqual(J(M.jam['65']['2026-11-20']), [442, null]);
  assert.deepStrictEqual(J(M.jam['58']['2026-11-21']), [null, 990]);
  // tanpa pasangan karyawan (atau karyawan shift) tetap memakai tombol: pagi "pulang" tidak dianggap masuk
  M.map = {};
  app.mesinSusun(M);
  assert.strictEqual((M.jam['58']['2026-11-19'] || [null])[0], null);
  app.S.emps = {};
});

test('grup shift: tombol salah tetap terbaca dari pola shift, longshift Minggu disambung', () => {
  app.S.settings = { shiftRef: { senin: '2026-11-23', A: '08:00', B: '00:00', C: '16:00' }, shiftJam: ['00:00', '08:00', '16:00'], libur: [] };
  const a = (d, hm) => { const [h, m] = hm.split(':').map(Number); return [app.absMin(d, h * 60 + m), 0, d, h * 60 + m]; };
  const io = (x, k) => { x[1] = k; return x; };
  // minggu 2 Nov: shift 08.00, tapi pulang ditekan "masuk"
  let dd = app.mesinJamShift([io(a('2026-11-06', '07:57'), 1), io(a('2026-11-06', '16:08'), 1), io(a('2026-11-07', '07:56'), 1), io(a('2026-11-07', '16:05'), 1)], 'A');
  assert.deepStrictEqual(J(dd['2026-11-06']), [477, 968]);
  assert.deepStrictEqual(J(dd['2026-11-07']), [476, 965]);
  // shift 00.00: masuk 23.4x malam sebelumnya ditekan "masuk", pulang 08.0x ditekan "masuk"
  dd = app.mesinJamShift([io(a('2026-11-03', '23:44'), 1), io(a('2026-11-04', '08:07'), 1)], 'A');
  assert.deepStrictEqual(J(dd['2026-11-04']), [-16, 487]);
  // Sabtu 16.00 → pulang 00.11, lembur masuk 00.12, lembur pulang Minggu 08.02 = satu sesi Sabtu
  const pekan = [];
  for (const [d, d2] of [['2026-11-09', '2026-11-10'], ['2026-11-10', '2026-11-11'], ['2026-11-11', '2026-11-12'], ['2026-11-12', '2026-11-13'], ['2026-11-13', '2026-11-14']]) pekan.push(io(a(d, '15:45'), 1), io(a(d2, '00:08'), 2));
  dd = app.mesinJamShift(pekan.concat([io(a('2026-11-14', '15:40'), 1), io(a('2026-11-15', '00:11'), 2), io(a('2026-11-15', '00:12'), 5), io(a('2026-11-15', '08:02'), 6)]), 'C');
  assert.deepStrictEqual(J(dd['2026-11-10']), [945, 1448]);
  assert.deepStrictEqual(J(dd['2026-11-14']), [940, 1440 + 482]);
  assert.strictEqual(dd['2026-11-15'], undefined);
});
