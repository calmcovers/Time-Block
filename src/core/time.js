/**
 * Local-timezone-safe date and minute helpers.
 */

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Format a Date as local YYYY-MM-DD. */
export function toLocalDateString(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** Format a Date as local YYYY-MM. */
export function toLocalMonthString(date = new Date()) {
  return toLocalDateString(date).slice(0, 7);
}

/** Parse a YYYY-MM-DD string into a local Date at 00:00:00. */
export function parseLocalDate(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(y, m - 1, d, 0, 0, 0, 0);
}

/** Return a YYYY-MM-DD string offset by `offsetDays` from `baseDateStr`. */
export function addDays(baseDateStr, offsetDays) {
  const dt = parseLocalDate(baseDateStr);
  dt.setDate(dt.getDate() + offsetDays);
  return toLocalDateString(dt);
}

/** Return the next 7 calendar days starting from `startDateStr`. */
export function getComingWeekDates(startDateStr) {
  return Array.from({ length: 7 }, (_, i) => {
    const dateStr = addDays(startDateStr, i);
    const dt = parseLocalDate(dateStr);
    return {
      date: dateStr,
      dayShort: DAY_NAMES[dt.getDay()],
      monthShort: MONTH_NAMES[dt.getMonth()],
      dayNum: dt.getDate(),
      isToday: i === 0,
    };
  });
}

/** Convert minutes since midnight (0..1440) to HH:MM. */
export function minsToTimeStr(totalMins) {
  const clamped = Math.max(0, Math.min(1440, Math.round(totalMins)));
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

/** Convert HH:MM string to minutes since midnight. Returns null if invalid. */
export function timeStrToMins(timeStr) {
  if (typeof timeStr !== 'string') return null;
  const match = /^(\d{1,2}):(\d{2})$/.exec(timeStr.trim());
  if (!match) return null;
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (h < 0 || h > 24 || m < 0 || m > 59 || (h === 24 && m > 0)) return null;
  return h * 60 + m;
}

/** Format duration in minutes as compact readable text (e.g. "1h 15m", "45m"). */
export function formatDuration(mins) {
  const rounded = Math.max(0, Math.round(Number(mins) || 0));
  const h = Math.floor(rounded / 60);
  const m = rounded % 60;
  if (h > 0 && m > 0) return `${h}h ${m}m`;
  if (h > 0) return `${h}h`;
  return `${m}m`;
}

/** Return current local `{ date, mins, iso }` snapshot from a Date. */
export function getNowSnapshot(date = new Date()) {
  return {
    date: toLocalDateString(date),
    mins: date.getHours() * 60 + date.getMinutes(),
    iso: date.toISOString(),
  };
}
