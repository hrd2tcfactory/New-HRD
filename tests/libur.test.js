const test = require('node:test'); const assert = require('node:assert');
const L = require('../lib/libur');
const ics = ['BEGIN:VCALENDAR',
 'BEGIN:VEVENT','DTSTART;VALUE=DATE:20270101','DTEND;VALUE=DATE:20270102','SUMMARY:Tahun Baru Masehi','DESCRIPTION:Hari libur umum','END:VEVENT',
 'BEGIN:VEVENT','DTSTART;VALUE=DATE:20270311','DTEND;VALUE=DATE:20270313','SUMMARY:Cuti Bersama Idul Fitri','DESCRIPTION:Hari libur umum','END:VEVENT',
 'BEGIN:VEVENT','DTSTART;VALUE=DATE:20270421','DTEND;VALUE=DATE:20270422','SUMMARY:Hari Kartini','DESCRIPTION:Observance\\nTo hide observances','END:VEVENT',
 'BEGIN:VEVENT','DTSTART;VALUE=DATE:20270817','DTEND;VALUE=DATE:20270818','SUMMARY:Independence Day','DESCRIPTION:Public holiday','END:VEVENT',
 'BEGIN:VEVENT','DTSTART;VALUE=DATE:20271224','DTEND;VALUE=DATE:20271225','SUMMARY:Christmas Eve Joint Holiday','DESCRIPTION:Public holiday','END:VEVENT',
 'BEGIN:VEVENT','DTSTART;VALUE=DATE:20270328','SUMMARY:Hari Paskah','DESCRIPTION:Perayaan\\nUntuk menyembunyikan perayaan\\, buka Setelan Google Kalender > Hari libur di Indonesia','END:VEVENT',
 'BEGIN:VEVENT','DTSTART;VALUE=DATE:20270325','SUMMARY:Joint Holiday for Good Friday','DESCRIPTION:Hari libur nasional','END:VEVENT',
 'BEGIN:VEVENT','DTSTART;VALUE=DATE:20261225','SUMMARY:Natal','DESCRIPTION:Public holiday','END:VEVENT',
 'BEGIN:VEVENT','DTSTART;VALUE=DATE:20270601','SUMMARY:Hari Lahir','  Pancasila','END:VEVENT',
 'END:VCALENDAR'].join('\r\n');
test('libur: golongkan libur, cuti bersama, peringatan; filter tahun', () => {
  const r = L.parseIcs(ics, '2027');
  assert.deepStrictEqual(r.map((x) => x.tgl + ' ' + x.jenis), ['2027-01-01 libur', '2027-03-11 cuti', '2027-03-12 cuti', '2027-03-25 cuti', '2027-03-28 peringatan', '2027-04-21 peringatan', '2027-06-01 libur', '2027-08-17 libur', '2027-12-24 cuti']);
  assert.strictEqual(r.find((x) => x.tgl === '2027-06-01').nama, 'Hari Lahir Pancasila');
  assert.strictEqual(L.parseIcs(ics, '2026').length, 1);
});
