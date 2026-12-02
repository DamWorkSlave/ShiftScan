import { dayCount, duration, isWork, pad, validMonth, ZONE } from './model.js';

const escapeText = (value) => String(value).replace(/\\/g, '\\\\').replace(/\r\n|\r|\n/g, '\\n').replace(/[,;]/g, '\\$&');
const encoder = new TextEncoder();
function fold(line) {
  let result = '';
  let bytes = 0;
  for (const char of line) {
    const size = encoder.encode(char).length;
    if (bytes + size > 75) {
      result += '\r\n ';
      bytes = 1;
    }
    result += char;
    bytes += size;
  }
  return result;
}
export function calendarFile(data, month, onlyDay, now = new Date()) {
  if (!validMonth(month)) throw Error('month');
  const lines = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//ShiftScan//Personal roster//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    'BEGIN:VTIMEZONE', `TZID:${ZONE}`, 'BEGIN:STANDARD', 'DTSTART:19700101T000000', 'TZOFFSETFROM:+0700',
    'TZOFFSETTO:+0700', 'TZNAME:ICT', 'END:STANDARD', 'END:VTIMEZONE',
  ];
  let count = 0;
  for (let number = 1; number <= dayCount(month); number++) {
    if (onlyDay && number !== onlyDay) continue;
    const day = data.schedules[month]?.days[number];
    if (!isWork(day)) continue;
    count++;
    const date = `${month}-${pad(number)}`;
    const endDate = day.end < day.start ? new Date(Date.parse(`${date}T00:00:00Z`) + 86400000).toISOString().slice(0, 10) : date;
    const local = (value, time) => `${value.replaceAll('-', '')}T${time.replace(':', '')}00`;
    const service = data.profile.service || 'ShiftScan';
    const title = (data.profile.title.trim() || '{service} - {code}').replace(/\{(service|code)\}/g, (_, field) => field === 'service' ? service : day.code);
    const th = data.profile.lang === 'th';
    const description = [
      `${service} · ${day.code} · ${ZONE}`,
      `${th ? 'เวลาพัก' : 'Break'} ${day.pause} ${th ? 'นาที' : 'min'}`,
      `${th ? 'เวลาทำงานสุทธิ' : 'Net scheduled work'} ${duration(day.start, day.end) - day.pause} ${th ? 'นาที' : 'min'}`,
    ];
    if (day.overtime !== null) description.push(`${th ? 'ล่วงเวลา' : 'Overtime'} ${day.overtime} ${th ? 'นาที' : 'min'}`);
    lines.push('BEGIN:VEVENT', `UID:${data.id}-${date}@shiftscan.local`,
      `DTSTAMP:${now.toISOString().replace(/[-:]|\.\d{3}/g, '')}`,
      `DTSTART;TZID=${ZONE}:${local(date, day.start)}`, `DTEND;TZID=${ZONE}:${local(endDate, day.end)}`,
      `SUMMARY:${escapeText(title)}`, `DESCRIPTION:${escapeText(description.join('\n'))}`, 'END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return { count, text: lines.map(fold).join('\r\n') + '\r\n' };
}
