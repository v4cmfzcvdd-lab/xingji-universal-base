// All business reporting and daily activity limits use Asia/Shanghai (UTC+8, no DST).
const TZ_OFFSET_MS = 8 * 60 * 60 * 1000;

export function nowIso(date = new Date()) {
  return new Date(date).toISOString();
}

/** Date key (YYYY-MM-DD) in Asia/Shanghai. */
export function dayKey(date = new Date()) {
  return new Date(new Date(date).getTime() + TZ_OFFSET_MS).toISOString().slice(0, 10);
}

/** UTC ISO boundaries for the Asia/Shanghai calendar day containing `date`. */
export function dayRange(date = new Date()) {
  const shifted = new Date(new Date(date).getTime() + TZ_OFFSET_MS);
  const y = shifted.getUTCFullYear();
  const m = shifted.getUTCMonth();
  const d = shifted.getUTCDate();
  const start = new Date(Date.UTC(y, m, d) - TZ_OFFSET_MS);
  const end = new Date(start.getTime() + 24 * 60 * 60 * 1000);
  return { start: start.toISOString(), end: end.toISOString(), dayKey: dayKey(date) };
}

export function previousDays(count, anchor = new Date()) {
  const days = [];
  for (let i = count - 1; i >= 0; i -= 1) {
    const date = new Date(new Date(anchor).getTime() - i * 24 * 60 * 60 * 1000);
    days.push({ ...dayRange(date), date });
  }
  return days;
}

/**
 * Next occurrence (UTC Date) of a Shanghai-local wall-clock time.
 * @param {{hour:number, minute:number}} time
 */
export function nextDailyRun(time, from = new Date()) {
  const hour = Math.min(23, Math.max(0, Number(time.hour) || 0));
  const minute = Math.min(59, Math.max(0, Number(time.minute) || 0));
  const shifted = new Date(from.getTime() + TZ_OFFSET_MS);
  let candidate = new Date(Date.UTC(
    shifted.getUTCFullYear(),
    shifted.getUTCMonth(),
    shifted.getUTCDate(),
    hour,
    minute,
    0,
    0,
  ) - TZ_OFFSET_MS);
  if (candidate.getTime() <= from.getTime()) {
    candidate = new Date(candidate.getTime() + 24 * 60 * 60 * 1000);
  }
  return candidate;
}

export function formatShanghai(date = new Date()) {
  const parts = new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(new Date(date));
  const get = (type) => parts.find((p) => p.type === type)?.value || '';
  return `${get('year')}-${get('month')}-${get('day')} ${get('hour')}:${get('minute')}`;
}

export function hoursAgoIso(hours) {
  return new Date(Date.now() - hours * 60 * 60 * 1000).toISOString();
}
