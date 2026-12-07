import {
  formatScheduleRange,
  getScheduleState,
  makeScheduleCond,
  parseScheduleCond,
} from "@/wab/client/components/splits/schedule-utils";
import { SplitStatus } from "@/wab/shared/core/splits";
import { Temporal } from "temporal-polyfill";

const START = Temporal.Instant.from("2026-11-26T17:00:00Z");
const END = Temporal.Instant.from("2026-12-01T01:00:00Z");

describe("parseScheduleCond and makeScheduleCond", () => {
  it("stores times in Date.toISOString() format, which the loader compares as strings", () => {
    expect(makeScheduleCond({ from: START, to: END })).toEqual(
      '{"<=":["2026-11-26T17:00:00.000Z",{"var":"time"},"2026-12-01T01:00:00.000Z"]}',
    );
  });

  it("round trips", () => {
    const range = parseScheduleCond(makeScheduleCond({ from: START, to: END }));
    expect(range.from?.equals(START)).toBe(true);
    expect(range.to?.equals(END)).toBe(true);
  });

  it("reads conditions saved by the previous controls", () => {
    const range = parseScheduleCond(
      '{"<=":["2026-11-26T17:00:00.000Z",{"var":"time"},null]}',
    );
    expect(range.from?.equals(START)).toBe(true);
    expect(range.to).toBeNull();
  });

  it("reads a new schedule's empty condition", () => {
    expect(parseScheduleCond("{}")).toEqual({ from: null, to: null });
    expect(parseScheduleCond(undefined)).toEqual({ from: null, to: null });
  });
});

describe("getScheduleState", () => {
  const range = { from: START, to: END };
  const at = (iso: string) => Temporal.Instant.from(iso);

  it("is off unless running", () => {
    expect(
      getScheduleState(SplitStatus.New, range, at("2026-11-28T00:00:00Z")),
    ).toEqual("off");
    expect(
      getScheduleState(SplitStatus.Stopped, range, at("2026-11-28T00:00:00Z")),
    ).toEqual("off");
  });

  it("follows the range while running", () => {
    expect(
      getScheduleState(SplitStatus.Running, range, at("2026-11-26T16:59:59Z")),
    ).toEqual("scheduled");
    expect(
      getScheduleState(SplitStatus.Running, range, at("2026-11-26T17:00:00Z")),
    ).toEqual("live");
    expect(
      getScheduleState(SplitStatus.Running, range, at("2026-12-01T01:00:01Z")),
    ).toEqual("ended");
  });

  it("flags a missing end, since the condition then never matches", () => {
    expect(
      getScheduleState(
        SplitStatus.Running,
        { from: START, to: null },
        at("2026-11-28T00:00:00Z"),
      ),
    ).toEqual("missingDates");
  });
});

describe("formatScheduleRange", () => {
  it("formats both ends", () => {
    expect(
      formatScheduleRange({ from: START, to: END }, "America/Los_Angeles"),
    ).toEqual("11/26/26, 9:00 AM PST – 11/30/26, 5:00 PM PST");
  });

  it("formats one end", () => {
    expect(
      formatScheduleRange({ from: START, to: null }, "America/Los_Angeles"),
    ).toEqual("From 11/26/26, 9:00 AM PST");
    expect(
      formatScheduleRange({ from: null, to: END }, "America/Los_Angeles"),
    ).toEqual("Until 11/30/26, 5:00 PM PST");
  });

  it("formats no ends", () => {
    expect(
      formatScheduleRange({ from: null, to: null }, "America/Los_Angeles"),
    ).toEqual("No dates set");
  });
});
