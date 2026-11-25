const SINGAPORE_TIME_ZONE = 'Asia/Singapore';
const SINGAPORE_UTC_OFFSET = '+08:00';

function dateTimeParts(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw new TypeError('A valid date or timestamp is required.');

  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: SINGAPORE_TIME_ZONE,
    calendar: 'gregory',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return { ...values, millisecond: String(date.getUTCMilliseconds()).padStart(3, '0') };
}

export function singaporeIsoTimestamp(value = new Date()) {
  const { year, month, day, hour, minute, second, millisecond } = dateTimeParts(value);
  return `${year}-${month}-${day}T${hour}:${minute}:${second}.${millisecond}${SINGAPORE_UTC_OFFSET}`;
}

export function singaporeLogTimestamp(value = new Date()) {
  const { year, month, day, hour, minute, second } = dateTimeParts(value);
  return `${year}-${month}-${day} ${hour}:${minute}:${second} SGT`;
}

export function singaporeFilenameTimestamp(value = new Date()) {
  const { year, month, day, hour, minute, second } = dateTimeParts(value);
  return `${year}-${month}-${day}_${hour}-${minute}-${second}_SGT`;
}
