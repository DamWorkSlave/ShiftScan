import test from 'node:test';
import assert from 'node:assert/strict';
import { asDay, bangkokNow, dayCount, DEFAULT_CODES, defaultData, duration, findCode, gregorianYear,
  monthLabel, nextShift, statistics, uncertainDay, validateBackup } from '../src/model.js';
import { calendarFile } from '../src/ics.js';

const id = 'fc214ac2-0386-4f55-aaf3-305d2104689d';
test('Thai years and all Gregorian month lengths', () => {
  assert.equal(gregorianYear('๒๕๖๙'), 2026);
  assert.equal(gregorianYear('2026'), 2026);
  assert.equal(monthLabel('2026-12', 'th'), 'ธันวาคม 2569');
  assert.deepEqual(['2026-02','2028-02','2026-04','2026-12','2100-02'].map(dayCount), [28, 29, 30, 31, 28]);
});
test('default shift codes, pauses, overnight duration, confirmed rest and distinct overtime', () => {
  assert.equal(findCode(DEFAULT_CODES, ' ๘A ').end, '16:30');
  assert.deepEqual(DEFAULT_CODES.map(({start, end}) => duration(start, end)), [750,510,510,750,630]);
  const shifts = {
    1: { ...asDay(DEFAULT_CODES[0], 'valid'), pause: 45, overtime: 60 },
    2: { ...asDay(DEFAULT_CODES[2], 'valid'), start: '22:00', end: '06:00', pause: 30 },
    3: { ...asDay(DEFAULT_CODES[2], 'valid'), type:'rest', start:'', end:'' },
    4: uncertainDay('8?'),
    5: asDay(DEFAULT_CODES[0]),
  };
  assert.deepEqual(statistics({ days: shifts }, '2026-04'),
    { work: 2, rest: 1, long: 1, unknown: 27, presence: 1230, net: 1155, overtime: 60, overtimeKnown: 1 });
  assert.equal(duration('08:00', '08:00'), 0);
});
test('next shift uses the current Bangkok date and minute', () => {
  const now = bangkokNow(new Date('2026-11-30T17:10:00Z'));
  assert.deepEqual(now, { date:'2026-12-01', month:'2026-12', day:1, time:'00:10' });
  assert.equal(nextShift({ '2026-12': { days: { 1: asDay(DEFAULT_CODES[0]), 2: asDay(DEFAULT_CODES[1],'valid') } } }, now).date, '2026-12-02');
});
test('ICS emits only confirmed shifts with stable IDs, CRLF, timezone and overnight rollover', () => {
  const data = defaultData(id);
  data.profile.title = '{service}, {code}; \\';
  data.profile.service = 'แผนก'.repeat(10);
  data.schedules['2026-12'] = { days: {
    29: asDay(DEFAULT_CODES[0]), 30: uncertainDay('8?'), 31: { ...asDay(DEFAULT_CODES[0],'valid'), start:'22:00', end:'07:00' },
  } };
  const { text, count } = calendarFile(data, '2026-12', null, new Date('2026-12-01T10:00:00Z'));
  const unfolded = text.replace(/\r\n /g, '');
  assert.equal(count, 1);
  assert.ok(text.endsWith('\r\n'));
  assert.ok(text.split('\r\n').every((line) => Buffer.byteLength(line) <= 75));
  assert.ok(unfolded.includes('DTSTART;TZID=Asia/Bangkok:20261231T220000'));
  assert.ok(unfolded.includes('DTEND;TZID=Asia/Bangkok:20270101T070000'));
  assert.ok(unfolded.includes('DTSTAMP:20261201T100000Z'));
  assert.ok(unfolded.includes(`${data.profile.service}\\, 7t\\; \\\\`));
  assert.ok(calendarFile(data, '2026-12', 31).text.includes(`UID:${id}-2026-12-31@shiftscan.local`));
  assert.equal(calendarFile(data, '2026-12', 29).count, 0);
});
test('backup round trip rejects invalid days, hours, colors, and drops extra fields', () => {
  const original = defaultData(id);
  original.schedules['2028-02'] = { days: { 29: asDay(DEFAULT_CODES[1], 'valid') }, updated: '2028-02-01T10:00:00Z' };
  const stored = JSON.parse(JSON.stringify(original));
  stored.profile.extra = 'unused';
  stored.schedules['2028-02'].days[29].extra = 'unused';
  assert.deepEqual(validateBackup(stored), original);
  stored.schedules['2028-02'].days[30] = stored.schedules['2028-02'].days[29];
  assert.throws(() => validateBackup(stored));
  delete stored.schedules['2028-02'].days[30];
  stored.schedules['2028-02'].days[29].start = '25:00';
  assert.throws(() => validateBackup(stored));
  stored.profile.codes[0].color = 'invalid';
  assert.throws(() => validateBackup(stored));
});
