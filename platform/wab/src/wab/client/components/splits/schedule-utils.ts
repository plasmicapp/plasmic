import { SplitStatus } from "@/wab/shared/core/splits";
import {
  formatDateTimeZoneShort,
  formatRangeShort,
  toIsoString,
} from "@/wab/shared/utils/date-utils";
import { Temporal } from "temporal-polyfill";

/**
 * A schedule slice stores its range as a jsonLogic condition that matches the
 * time between FROM and TO:
 *
 *   { "<=": [FROM, { "var": "time" }, TO] }
 */
export interface ScheduleRange {
  from: Temporal.Instant | null;
  to: Temporal.Instant | null;
}

export function parseScheduleCond(
  cond: string | null | undefined,
): ScheduleRange {
  const parts = cond ? JSON.parse(cond)?.["<="] : undefined;
  return {
    from: parseScheduleTime(parts?.[0]),
    to: parseScheduleTime(parts?.[2]),
  };
}

function parseScheduleTime(value: unknown): Temporal.Instant | null {
  return typeof value === "string" ? Temporal.Instant.from(value) : null;
}

export function makeScheduleCond(range: ScheduleRange): string {
  return JSON.stringify({
    "<=": [
      range.from && toIsoString(range.from),
      { var: "time" },
      range.to && toIsoString(range.to),
    ],
  });
}

export type ScheduleState =
  "off" | "scheduled" | "live" | "ended" | "missingDates";

export function getScheduleState(
  status: string,
  range: ScheduleRange,
  now: Temporal.Instant,
): ScheduleState {
  if (status !== SplitStatus.Running) {
    return "off";
  }
  // The condition never matches when either end is missing.
  if (!range.from || !range.to) {
    return "missingDates";
  }
  if (Temporal.Instant.compare(now, range.from) < 0) {
    return "scheduled";
  }
  if (Temporal.Instant.compare(now, range.to) > 0) {
    return "ended";
  }
  return "live";
}

export const SCHEDULE_STATE_LABELS: Record<ScheduleState, string> = {
  off: "Off",
  scheduled: "Scheduled",
  live: "Live",
  ended: "Ended",
  missingDates: "Missing dates",
};

/**
 * Describes a schedule's range in a zone, e.g.
 * "11/26/26, 9:00 AM PST – 11/30/26, 5:00 PM PST".
 */
export function formatScheduleRange(
  range: ScheduleRange,
  timeZone: string,
): string {
  const { from, to } = range;
  if (from && to) {
    return formatRangeShort(from, to, timeZone);
  }
  const formatOne = (value: Temporal.Instant) =>
    formatDateTimeZoneShort(value.toZonedDateTimeISO(timeZone));
  if (from) {
    return `From ${formatOne(from)}`;
  }
  if (to) {
    return `Until ${formatOne(to)}`;
  }
  return "No dates set";
}
