import {
  displayTimeZone,
  formatDateFullTimeShort,
  formatDateLong,
  formatDateMediumTimeShort,
  formatDateShortTimeShort,
  formatDateTimeZoneShort,
  formatRangeShort,
  formatRelative,
  formatZoneGeneric,
  formatZoneShort,
  localTimeZone,
  parseIsoString,
  toInstant,
} from "@/wab/shared/utils/date-utils";
import { Temporal } from "temporal-polyfill";

const TEST_ZONED = Temporal.ZonedDateTime.from(
  "2026-12-31T23:34:45-08:00[America/Los_Angeles]",
);
const TEST_INSTANT = Temporal.Instant.from("2027-01-01T07:34:45Z");

// Pin the locale so the tests pass whatever the system locale is.
const locale = "en-US";

describe("default locale", () => {
  it("uses the system locale", () => {
    // eslint-disable-next-line no-restricted-properties
    const systemLocale = new Intl.DateTimeFormat().resolvedOptions().locale;
    expect(formatDateMediumTimeShort(TEST_ZONED)).toEqual(
      formatDateMediumTimeShort(TEST_ZONED, { locale: systemLocale }),
    );
    expect(formatRelative(TEST_INSTANT, { now: TEST_ZONED })).toEqual(
      formatRelative(TEST_INSTANT, { now: TEST_ZONED, locale: systemLocale }),
    );
  });
});

describe("toInstant", () => {
  it("converts every supported input to the same instant", () => {
    expect(toInstant(TEST_INSTANT).equals(TEST_INSTANT)).toBe(true);
    expect(toInstant(TEST_ZONED).equals(TEST_INSTANT)).toBe(true);
    expect(
      toInstant(new Date("2027-01-01T07:34:45Z")).equals(TEST_INSTANT),
    ).toBe(true);
    expect(toInstant("2027-01-01T07:34:45.000Z").equals(TEST_INSTANT)).toBe(
      true,
    );
    expect(toInstant("2026-12-31T23:34:45-08:00").equals(TEST_INSTANT)).toBe(
      true,
    );
  });

  it("throws on a string without an offset", () => {
    expect(() => toInstant("2026-12-31T23:34:45")).toThrow();
  });
});

describe("displayTimeZone", () => {
  it("uses a ZonedDateTime's own zone", () => {
    expect(displayTimeZone(TEST_ZONED)).toEqual("America/Los_Angeles");
  });

  it("uses the viewer's zone for an Instant", () => {
    expect(displayTimeZone(TEST_INSTANT)).toEqual(localTimeZone());
  });
});

describe("parseIsoString", () => {
  it("parses a string with an offset", () => {
    expect(
      parseIsoString("2027-01-01T07:34:45.000Z")?.equals(TEST_INSTANT),
    ).toBe(true);
  });

  it("parses a date-only string as midnight in the browser's zone", () => {
    const midnight = Temporal.PlainDate.from("2026-11-26")
      .toZonedDateTime(localTimeZone())
      .toInstant();
    expect(parseIsoString("2026-11-26")?.equals(midnight)).toBe(true);
  });

  it("returns null for an empty or invalid string", () => {
    expect(parseIsoString(undefined)).toBeNull();
    expect(parseIsoString("")).toBeNull();
    expect(parseIsoString("not a date")).toBeNull();
    expect(parseIsoString("2026-13-40")).toBeNull();
  });
});

describe("formatDateMediumTimeShort", () => {
  it("formats a ZonedDateTime in its own zone", () => {
    expect(formatDateMediumTimeShort(TEST_ZONED, { locale })).toEqual(
      "Dec 31, 2026, 11:34 PM",
    );
  });

  it("formats in the given zone", () => {
    expect(
      formatDateMediumTimeShort(TEST_ZONED, { locale, timeZone: "UTC" }),
    ).toEqual("Jan 1, 2027, 7:34 AM");
    expect(
      formatDateMediumTimeShort(TEST_INSTANT, {
        locale,
        timeZone: "Asia/Tokyo",
      }),
    ).toEqual("Jan 1, 2027, 4:34 PM");
  });

  it("formats an Instant in the viewer's zone", () => {
    expect(formatDateMediumTimeShort(TEST_INSTANT)).toEqual(
      formatDateMediumTimeShort(
        TEST_INSTANT.toZonedDateTimeISO(localTimeZone()),
      ),
    );
  });
});

describe("formatDateShortTimeShort", () => {
  it("formats date with short date and short time", () => {
    expect(formatDateShortTimeShort(TEST_ZONED, { locale })).toEqual(
      "12/31/26, 11:34 PM",
    );
  });
});

describe("formatDateFullTimeShort", () => {
  it("formats date with full date and short time", () => {
    expect(formatDateFullTimeShort(TEST_ZONED, { locale })).toEqual(
      "Thursday, December 31, 2026 at 11:34 PM",
    );
    expect(
      formatDateFullTimeShort(TEST_ZONED, { locale, timeZone: "UTC" }),
    ).toEqual("Friday, January 1, 2027 at 7:34 AM");
  });
});

describe("formatDateLong", () => {
  it("formats a calendar date with a long date", () => {
    const date = Temporal.PlainDate.from("2026-12-31");
    expect(formatDateLong(date, { locale })).toEqual("December 31, 2026");
    expect(formatDateLong(date, { locale: "fr-FR" })).toEqual(
      "31 décembre 2026",
    );
  });
});

describe("formatZoneShort", () => {
  it("formats only the short zone name", () => {
    expect(formatZoneShort(TEST_ZONED, { locale })).toEqual("PST");
    expect(formatZoneShort(TEST_ZONED.withTimeZone("UTC"), { locale })).toEqual(
      "UTC",
    );
    expect(
      formatZoneShort(TEST_ZONED.withTimeZone("Asia/Tokyo"), { locale }),
    ).toEqual("GMT+9");
  });

  it("reflects daylight saving time at the value's moment", () => {
    expect(
      formatZoneShort(
        Temporal.ZonedDateTime.from("2026-07-01T12:00[America/Los_Angeles]"),
        { locale },
      ),
    ).toEqual("PDT");
  });
});

describe("formatZoneGeneric", () => {
  it("formats the generic zone name, regardless of daylight saving time", () => {
    expect(formatZoneGeneric(TEST_ZONED, { locale })).toEqual("Pacific Time");
    expect(
      formatZoneGeneric(
        Temporal.ZonedDateTime.from("2026-07-01T12:00[America/Los_Angeles]"),
        { locale },
      ),
    ).toEqual("Pacific Time");
  });

  it("formats UTC as UTC", () => {
    expect(
      formatZoneGeneric(TEST_ZONED.withTimeZone("UTC"), { locale }),
    ).toEqual("UTC");
  });
});

describe("formatDateTimeZoneShort", () => {
  it("formats the date, time and zone", () => {
    expect(formatDateTimeZoneShort(TEST_ZONED, { locale })).toEqual(
      "12/31/26, 11:34 PM PST",
    );
  });
});

describe("formatRangeShort", () => {
  const start = Temporal.Instant.from("2026-11-26T17:00:00Z");
  const end = Temporal.Instant.from("2026-12-01T01:00:00Z");

  it("formats each end in the zone", () => {
    expect(
      formatRangeShort(start, end, "America/Los_Angeles", { locale }),
    ).toEqual("11/26/26, 9:00 AM PST – 11/30/26, 5:00 PM PST");
    expect(formatRangeShort(start, end, "UTC", { locale })).toEqual(
      "11/26/26, 5:00 PM UTC – 12/1/26, 1:00 AM UTC",
    );
  });

  it("names each end's zone when daylight saving time changes in between", () => {
    expect(
      formatRangeShort(
        Temporal.Instant.from("2026-10-31T17:00:00Z"),
        Temporal.Instant.from("2026-11-02T17:00:00Z"),
        "America/Los_Angeles",
        { locale },
      ),
    ).toEqual("10/31/26, 10:00 AM PDT – 11/2/26, 9:00 AM PST");
  });
});

describe("formatRelative", () => {
  const now = TEST_ZONED;
  const ago = (duration: Temporal.DurationLike) =>
    formatRelative(now.subtract(duration), { locale, now });
  const fromNow = (duration: Temporal.DurationLike) =>
    formatRelative(now.add(duration), { locale, now });

  it("formats past times in the largest whole unit", () => {
    expect(ago({ milliseconds: 0 })).toEqual("now");
    expect(ago({ milliseconds: 400 })).toEqual("now");
    expect(ago({ seconds: 30 })).toEqual("30 seconds ago");
    expect(ago({ minutes: 1 })).toEqual("1 minute ago");
    expect(ago({ minutes: 5 })).toEqual("5 minutes ago");
    expect(ago({ hours: 3 })).toEqual("3 hours ago");
    expect(ago({ hours: 24 })).toEqual("1 day ago");
    expect(ago({ days: 3 })).toEqual("3 days ago");
    expect(ago({ weeks: 1 })).toEqual("1 week ago");
    expect(ago({ months: 2 })).toEqual("2 months ago");
    expect(ago({ years: 2 })).toEqual("2 years ago");
  });

  it("truncates to whole units elapsed", () => {
    expect(ago({ seconds: 119 })).toEqual("1 minute ago");
    expect(ago({ hours: 47 })).toEqual("1 day ago");
    expect(fromNow({ seconds: 119 })).toEqual("in 1 minute");
  });

  it("counts calendar months", () => {
    // Dec 31 back to Nov 1 is 60 days, but not yet 2 months
    expect(ago({ days: 60 })).toEqual("1 month ago");
    expect(ago({ days: 61 })).toEqual("2 months ago");
  });

  it("counts elapsed time, not calendar dates, across midnight", () => {
    // Now is 11:34 PM, so 25 hours ahead is 2 dates later, not "tomorrow".
    expect(fromNow({ hours: 25 })).toEqual("in 1 day");
    // 33 days back is in the month before last, not "last month".
    expect(ago({ days: 33 })).toEqual("1 month ago");
  });

  it("formats future times", () => {
    expect(fromNow({ seconds: 30 })).toEqual("in 30 seconds");
    expect(fromNow({ minutes: 5 })).toEqual("in 5 minutes");
    expect(fromNow({ hours: 24 })).toEqual("in 1 day");
  });

  it("accepts a value with a different calendar", () => {
    const value = now.subtract({ hours: 2 }).withCalendar("gregory");
    expect(formatRelative(value, { locale, now })).toEqual("2 hours ago");
  });

  it("accepts an Instant", () => {
    expect(
      formatRelative(TEST_INSTANT.subtract({ hours: 2 }), { locale, now }),
    ).toEqual("2 hours ago");
  });
});
