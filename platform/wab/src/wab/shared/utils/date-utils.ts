import { Temporal } from "temporal-polyfill";

export type ExactTime = Temporal.Instant | Temporal.ZonedDateTime;

export function toInstant(value: ExactTime | Date | string): Temporal.Instant {
  if (value instanceof Temporal.Instant) {
    return value;
  } else if (value instanceof Temporal.ZonedDateTime) {
    return value.toInstant();
  } else if (value instanceof Date) {
    return Temporal.Instant.fromEpochMilliseconds(value.getTime());
  } else {
    return Temporal.Instant.from(value);
  }
}

export function localTimeZone(): string {
  return Temporal.Now.timeZoneId();
}

/** The zone if zoned, otherwise the local time zone. */
export function displayTimeZone(value: ExactTime): string {
  return value instanceof Temporal.ZonedDateTime
    ? value.timeZoneId
    : localTimeZone();
}

type LocaleOption = { locale?: string };
type TimeZoneOption = { timeZone?: string };

/** Make a formatter. Cached per locale and time zone for performance. */
function mkDateTimeFormat(options: Intl.DateTimeFormatOptions) {
  const formats = new Map<string, Intl.DateTimeFormat>();
  return (
    locale: string | undefined,
    timeZone: string,
  ): Intl.DateTimeFormat => {
    const key = `${locale ?? ""}|${timeZone}`;
    let format = formats.get(key);
    if (!format) {
      // eslint-disable-next-line no-restricted-properties
      format = new Intl.DateTimeFormat(locale, { ...options, timeZone });
      formats.set(key, format);
    }
    return format;
  };
}

const dateMediumTimeShortFormat = mkDateTimeFormat({
  dateStyle: "medium",
  timeStyle: "short",
});

/**
 * Formats an exact time with a medium date and short time (no seconds).
 *
 * Example output for 2026-12-31 23:34 by locale:
 * - en-US: "Dec 31, 2026, 11:34 PM"
 * - fr-FR: "31 déc. 2026, 23:34"
 * - ja-JP: "2026/12/31 23:34"
 * - ko-KR: "2026. 12. 31. 오후 11:34"
 * - pt-BR: "31 de dez. de 2026, 23:34"
 * - zh-CN: "2026年12月31日 23:34"
 */
export function formatDateMediumTimeShort(
  value: ExactTime,
  {
    locale,
    timeZone = displayTimeZone(value),
  }: LocaleOption & TimeZoneOption = {},
): string {
  return dateMediumTimeShortFormat(locale, timeZone).format(
    value.epochMilliseconds,
  );
}

const dateFullTimeShortFormat = mkDateTimeFormat({
  dateStyle: "full",
  timeStyle: "short",
});

/**
 * Formats an exact time with a full date (including weekday) and short time
 * (no seconds).
 *
 * Example output for 2026-12-31 23:34 by locale:
 * - en-US: "Thursday, December 31, 2026 at 11:34 PM"
 * - fr-FR: "jeudi 31 décembre 2026 à 23:34"
 * - ja-JP: "2026年12月31日木曜日 23:34"
 * - ko-KR: "2026년 12월 31일 목요일 오후 11:34"
 * - pt-BR: "quinta-feira, 31 de dezembro de 2026 às 23:34"
 * - zh-CN: "2026年12月31日星期四 23:34"
 */
export function formatDateFullTimeShort(
  value: ExactTime,
  {
    locale,
    timeZone = displayTimeZone(value),
  }: LocaleOption & TimeZoneOption = {},
): string {
  return dateFullTimeShortFormat(locale, timeZone).format(
    value.epochMilliseconds,
  );
}

const dateShortTimeShortFormat = mkDateTimeFormat({
  dateStyle: "short",
  timeStyle: "short",
});

/**
 * Formats an exact time with a short date and short time (no seconds).
 *
 * Example output for 2026-12-31 23:34 by locale:
 * - en-US: "12/31/26, 11:34 PM"
 * - fr-FR: "31/12/2026 23:34"
 * - ja-JP: "2026/12/31 23:34"
 * - ko-KR: "26. 12. 31. 오후 11:34"
 * - pt-BR: "31/12/2026, 23:34"
 * - zh-CN: "2026/12/31 23:34"
 */
export function formatDateShortTimeShort(
  value: ExactTime,
  {
    locale,
    timeZone = displayTimeZone(value),
  }: LocaleOption & TimeZoneOption = {},
): string {
  return dateShortTimeShortFormat(locale, timeZone).format(
    value.epochMilliseconds,
  );
}

const dateLongFormat = mkDateTimeFormat({ dateStyle: "long" });

/**
 * Formats a calendar date with a long date (no weekday).
 *
 * Example output for 2026-12-31 by locale:
 * - en-US: "December 31, 2026"
 * - fr-FR: "31 décembre 2026"
 * - ja-JP: "2026年12月31日"
 */
export function formatDateLong(
  date: Temporal.PlainDate,
  { locale }: LocaleOption = {},
): string {
  return dateLongFormat(locale, "UTC").format(
    date.toZonedDateTime("UTC").epochMilliseconds,
  );
}

const zoneShortFormat = mkDateTimeFormat({ timeZoneName: "short" });

/**
 * Formats the zoned time's zone, in the browser's locale unless given one.
 * Note the date matters!
 *
 * Example output for 2026-12-31 23:34 in America/Los_Angeles by locale:
 * - en-US: "PST"
 * - fr-FR: "UTC−8"
 * - ja-JP: "GMT-8"
 */
export function formatZoneShort(
  value: Temporal.ZonedDateTime,
  { locale }: LocaleOption = {},
): string {
  const parts = zoneShortFormat(locale, value.timeZoneId).formatToParts(
    value.epochMilliseconds,
  );
  return (
    parts.find((part) => part.type === "timeZoneName")?.value ??
    value.timeZoneId
  );
}

const zoneGenericFormat = mkDateTimeFormat({ timeZoneName: "longGeneric" });

/**
 * Formats the zoned time's zone as a long generic name, which doesn't change
 * with daylight saving time, in the browser's locale unless given one. UTC is
 * shown as "UTC".
 *
 * Example output for America/Los_Angeles, Asia/Tokyo and UTC by locale:
 * - en-US: "Pacific Time", "Japan Standard Time", "UTC"
 * - de-DE: "Nordamerikanische Westküstenzeit", "Japanische Normalzeit", "UTC"
 */
export function formatZoneGeneric(
  value: Temporal.ZonedDateTime,
  { locale }: LocaleOption = {},
): string {
  if (value.timeZoneId === "UTC") {
    return "UTC";
  }
  const parts = zoneGenericFormat(locale, value.timeZoneId).formatToParts(
    value.epochMilliseconds,
  );
  return (
    parts.find((part) => part.type === "timeZoneName")?.value ??
    value.timeZoneId
  );
}

/**
 * Formats the zoned time with a short date, short time and short zone name.
 *
 * Example output in en-US: "11/26/26, 9:00 AM PST".
 */
export function formatDateTimeZoneShort(
  value: Temporal.ZonedDateTime,
  { locale }: LocaleOption = {},
): string {
  return `${formatDateShortTimeShort(value, { locale })} ${formatZoneShort(
    value,
    { locale },
  )}`;
}

/**
 * Formats a range of exact times in a time zone, each end with
 * {@link formatDateTimeZoneShort}.
 *
 * Example output in en-US: "11/26/26, 9:00 AM PST – 11/30/26, 5:00 PM PST".
 */
export function formatRangeShort(
  start: Temporal.Instant,
  end: Temporal.Instant,
  timeZone: string,
  { locale }: LocaleOption = {},
): string {
  const formatEnd = (value: Temporal.Instant) =>
    formatDateTimeZoneShort(value.toZonedDateTimeISO(timeZone), { locale });
  return `${formatEnd(start)} – ${formatEnd(end)}`;
}

/**
 * Cached per locale and numeric option for performance.
 *
 * Use numeric "always" for counts of elapsed time, not calendar dates. The
 * "auto" words would be wrong across date boundaries: 25 hours before 1 AM is
 * 2 dates back, not "yesterday".
 */
const relativeTimeFormats = new Map<string, Intl.RelativeTimeFormat>();
function relativeTimeFormat(
  locale: string | undefined,
  numeric: Intl.RelativeTimeFormatNumeric,
) {
  const key = `${locale ?? ""}|${numeric}`;
  let format = relativeTimeFormats.get(key);
  if (!format) {
    // eslint-disable-next-line no-restricted-properties
    format = new Intl.RelativeTimeFormat(locale, { numeric });
    relativeTimeFormats.set(key, format);
  }
  return format;
}

/** Largest first. Valid as both Temporal and Intl.RelativeTimeFormat units. */
const RELATIVE_TIME_UNITS = [
  "year",
  "month",
  "week",
  "day",
  "hour",
  "minute",
  "second",
] as const;

/**
 * Formats an exact time relative to the current time.
 *
 * Example output in en-US: "now", "5 minutes ago", "1 day ago", "in 3 days".
 */
export function formatRelative(
  value: ExactTime,
  {
    locale,
    now = Temporal.Now.zonedDateTimeISO(),
  }: LocaleOption & { now?: Temporal.ZonedDateTime } = {},
): string {
  const duration = toInstant(value).since(now.toInstant());

  // Find first significant time unit.
  const unit =
    RELATIVE_TIME_UNITS.find(
      (u) => Math.abs(duration.total({ unit: u, relativeTo: now })) >= 1,
    ) ?? "second";
  const count = Math.trunc(duration.total({ unit, relativeTo: now }));
  // "auto" only for a count of 0, to say "now".
  return count === 0
    ? relativeTimeFormat(locale, "auto").format(0, "second")
    : relativeTimeFormat(locale, "always").format(count, unit);
}

const timeShortFormat = mkDateTimeFormat({ timeStyle: "short" });

/**
 * Formats an exact time as a time of day with no date and no seconds.
 *
 * Example output for 2026-12-31 23:34 by locale:
 * - en-US: "11:34 PM"
 * - fr-FR: "23:34"
 * - ja-JP: "23:34"
 * - ko-KR: "오후 11:34"
 * - pt-BR: "23:34"
 * - zh-CN: "23:34"
 */
export function formatTimeShort(
  value: ExactTime,
  {
    locale,
    timeZone = displayTimeZone(value),
  }: LocaleOption & TimeZoneOption = {},
): string {
  return timeShortFormat(locale, timeZone).format(value.epochMilliseconds);
}

const monthDayFormat = mkDateTimeFormat({ month: "short", day: "numeric" });

/**
 * Formats an exact time as a short month and day, with no year.
 *
 * Example output for 2026-12-31 23:34 by locale:
 * - en-US: "Dec 31"
 * - fr-FR: "31 déc."
 * - ja-JP: "12月31日"
 * - ko-KR: "12월 31일"
 * - pt-BR: "31 de dez."
 * - zh-CN: "12月31日"
 */
export function formatMonthDay(
  value: ExactTime,
  {
    locale,
    timeZone = displayTimeZone(value),
  }: LocaleOption & TimeZoneOption = {},
): string {
  return monthDayFormat(locale, timeZone).format(value.epochMilliseconds);
}

/**
 * Parses an ISO string to an instant. A date-only string, e.g. "2026-11-26",
 * is midnight in the browser's zone, as Day.js parses it, not in UTC as
 * `new Date` does.
 */
export function parseIsoString(
  value: string | null | undefined,
): Temporal.Instant | null {
  if (!value) {
    return null;
  }
  const ms = new Date(
    /^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T00:00` : value,
  ).getTime();
  return Number.isNaN(ms) ? null : Temporal.Instant.fromEpochMilliseconds(ms);
}

export function toIsoString(value: ExactTime): string {
  return new Date(value.epochMilliseconds).toISOString();
}
