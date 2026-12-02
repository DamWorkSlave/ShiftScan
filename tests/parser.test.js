import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_CODES } from '../src/model.js';
import { detectMonth, mapCells, parseRoster } from '../src/parser.js';

const word = (text, x, y, confidence = 99) => ({ text, x: x - 5, y, w: 10, h: 12, confidence });
const cell = (text, day, y, confidence) => word(text, 220 + (day - 1) * 22, y, confidence);
const make = (header = 'ธันวาคม ๒๕๖๙', size = 31) => [
  word(header, 560, 15),
  ...Array.from({ length: size }, (_, i) => cell(String(i + 1), i + 1, 49)).filter((_, i) => ![4,12,16].includes(i)),
  word('900010', 38, 72), cell('7s', 1, 72), cell('8e', 21, 72), cell('8b', 31, 72),
  word('900012', 38, 95), cell('8a', 2, 95), cell('8b', 16, 95, 55), cell('8e', size, 95), cell('8p', 9, 95),
  word('OT', 195, 115), cell('1.5', 2, 115), cell('7t', 9, 115),
  word('900014', 38, 139), cell('7s', 4, 139),
];
const options = { employee: '900012', codes: DEFAULT_CODES, month: '' };
test('recognizes full, abbreviated, Thai-digit, and ISO month headings', () => {
  assert.equal(detectMonth('ตารางเวร เดือน ธันวาคม พ.ศ. ๒๕๖๙'), '2026-12');
  assert.equal(detectMonth('ก.พ. 2571'), '2028-02');
  assert.equal(detectMonth('Dec. 2026'), '2026-12');
  assert.equal(detectMonth('Roster 2028-02'), '2028-02');
  assert.equal(detectMonth('900012'), '');
});
test('assigns codes to the exact employee and dates, and retains uncertainty', () => {
  const result = parseRoster(make(), { ...options, numericOvertime: true });
  assert.equal(result.month, '2026-12');
  assert.equal(result.reason, null);
  assert.equal(result.overtimeFound, true);
  assert.deepEqual(Object.keys(result.days), ['2','9','16','31']);
  assert.equal(result.days[2].code, '8a');
  assert.equal(result.days[2].overtime, 90);
  assert.equal(result.days[9].otRaw, '7t');
  assert.equal(result.days[16].confidence, 55);
  assert.equal(result.days[16].state, 'uncertain');
  assert.equal(result.days[31].code, '8e');
  assert.equal(parseRoster(make(), options).days[2].state, 'uncertain');
  const lowConfidence = make().map((entry) => entry.text === '1.5' ? { ...entry, confidence: 60 } : entry);
  assert.equal(parseRoster(lowConfidence, { ...options, numericOvertime: true }).days[2].overtime, null);
  const suggestion = mapCells([{ text: '8a', confidence: null, suggested: true }], null, DEFAULT_CODES)[1];
  assert.equal(suggestion.code, '8a');
  assert.equal(suggestion.state, 'uncertain');
});
test('handles leap months, missing headers, exact ID matching, duplicates and manual row selection', () => {
  assert.equal(parseRoster(make('February 2028', 29), options).days[29].code, '8e');
  assert.equal(parseRoster(make(), { ...options, employee: '90001' }).reason, 'noEmployee');
  assert.equal(parseRoster([...make(), word('900012', 38, 165)], options).reason, 'ambiguousEmployee');
  assert.equal(parseRoster(make(), { ...options, employee: '', pickedY: 101 }).days[2].code, '8a');
  assert.equal(parseRoster(make().filter(({ y }) => y !== 49), options).reason, 'noHeader');
});
test('blanks and dash characters require no implied rest and explicit rest keeps its status', () => {
  const blank = (text) => ({ text, confidence: null });
  const rest = { code:'R', type:'rest', start:'', end:'', pause:0, color:'#146441' };
  const result = mapCells(['', '-', 'R', 'xx'].map(blank), null, [rest]);
  assert.deepEqual(Object.keys(result), ['3', '4']);
  assert.equal(result[3].type, 'rest');
  assert.equal(result[3].state, 'review');
  assert.equal(result[4].state, 'uncertain');
  assert.equal(mapCells([blank('-')], null, [{ ...rest, code:'-' }])[1].type, 'rest');
});
