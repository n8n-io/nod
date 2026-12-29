import { useSyncExternalStore } from 'react';
import {
  browserRegion,
  browserTimeZone,
  clock,
  currentDateFormat,
  date,
  formatter,
  sameYear,
  subscribe,
  useDateFormat,
  validTimeZone,
} from './day-format';
import type { DateFormat } from './day-format';

export {
  dateFormatFrom,
  dayKey,
  formatDayLabel,
  formatFullDateTime,
  formatTime,
  isSameDay,
  regions,
  resolveBrowserRegion,
  setDateFormat,
  useDateFormat,
} from './day-format';
export type { DateFormat } from './day-format';

export function regionLocale(region: string) {
  return `en-${region}`;
}

export function browserDateFormat(format: DateFormat, timeZone = browserTimeZone()): DateFormat {
  return { ...format, timeZone: validTimeZone(timeZone) ?? format.timeZone };
}

export function useBrowserDateFormat() {
  const format = useDateFormat();
  const timeZone = useSyncExternalStore(subscribe, browserTimeZone, browserTimeZone);
  return browserDateFormat(format, timeZone);
}

export function useBrowserRegion() {
  return useSyncExternalStore(subscribe, browserRegion, browserRegion);
}

export function formatNumber(
  value: number,
  options: Intl.NumberFormatOptions = {},
  format = currentDateFormat(),
) {
  const key = JSON.stringify([format.locale, options]);
  let formatter = numberFormatters.get(key);
  if (!formatter) {
    formatter = new Intl.NumberFormat(format.locale, options);
    numberFormatters.set(key, formatter);
  }
  return formatter.format(value);
}

const numberFormatters = new Map<string, Intl.NumberFormat>();

export function usesTwelveHourClock(format = currentDateFormat()) {
  return formatter(format, clock(format)).resolvedOptions().hour12 === true;
}

export function formatClockTime(value: string, format = currentDateFormat()) {
  const match = /^(\d{1,2}):(\d{2})$/.exec(value);
  if (!match) return value;
  return formatter(format, clock(format), 'UTC').format(
    Date.UTC(2000, 0, 1, Number(match[1]), Number(match[2])),
  );
}

export function formatCalendarDate(value: string, format = currentDateFormat()) {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  if (!match) return value;
  return formatter(format, { day: 'numeric', month: 'short', year: 'numeric' }, 'UTC').format(
    Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])),
  );
}

export function formatDateTime(
  value: string | number | Date,
  format = currentDateFormat(),
  options: { timeZone?: string; weekday?: boolean; now?: Date } = {},
) {
  const zoned = options.timeZone ? { ...format, timeZone: options.timeZone } : format;
  return formatter(
    zoned,
    {
      ...(options.weekday ? { weekday: 'short' } : {}),
      day: 'numeric',
      month: 'short',
      ...(sameYear(value, zoned, options.now ?? new Date()) ? {} : { year: 'numeric' }),
      ...clock(zoned),
    },
    options.timeZone,
  ).format(date(value));
}
