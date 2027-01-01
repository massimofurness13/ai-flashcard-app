import { describe, it, expect } from "vitest";
import {
  dailyProgress,
  period,
  studyHistory,
  withPending,
  type Progress,
} from "@/lib/study-progress";

const rated = (iso: string, quality = 4, cardId = "a") => ({
  reviewedAt: new Date(iso),
  quality,
  cardId,
});
const now = new Date("2027-01-01T12:00Z");
const build = (...rows: ReturnType<typeof rated>[]) =>
  studyHistory(rows, "UTC", now);
const count = { new: 0, reviews: 1, hits: 0, tests: 0 };
describe("study history", () => {
  it("orders both directions by time, excludes passive and future reviews, and counts 168 hours precisely", () => {
    const days = dailyProgress(
      build(
        rated("2026-12-15T11:59Z", 3),
        rated("2026-12-10T11:59Z", 0),
        rated("2026-12-01T12:00Z"),
        rated("2026-12-08T11:59Z"),
        rated("2027-01-02"),
      ),
    );
    expect(days).toEqual({
      "2026-12-01": { ...count, new: 1 },
      "2026-12-08": count,
      "2026-12-15": { ...count, tests: 1, hits: 1 },
    });
  });
  it.each([0, 1, 2, 3, 4, 5])("interprets historical grade %i", (grade) => {
    const day = dailyProgress(
      build(rated("2026-12-01"), rated("2026-12-08", grade)),
    )["2026-12-08"];
    expect(day).toEqual(
      grade === 0
        ? undefined
        : { ...count, hits: grade >= 3 ? 1 : 0, tests: 1 },
    );
  });
  it("buckets ratings across a DST transition without rounding a 167 hour gap up", () => {
    const history = studyHistory(
      [rated("2026-03-02T04:30Z"), rated("2026-03-09T03:30Z")],
      "America/New_York",
      now,
    );
    expect(dailyProgress(history)).toEqual({
      "2026-03-01": { ...count, new: 1 },
      "2026-03-08": count,
    });
  });
  it("projects an acknowledged retry once and reverses an earlier rating without changing the cache", () => {
    const original = build(rated("2026-11-01"), rated("2026-11-09"));
    const first = {
      eventId: "one",
      reviewedAt: "2026-11-01T00:00:00.000Z",
      quality: 4,
      cardId: "a",
    };
    expect(withPending(original, [first, first])).toEqual(original);
    const result = withPending(original, [
      { ...first, operation: "undo" },
      first,
    ]);
    expect(dailyProgress(result)).toEqual({
      "2026-11-09": { ...count, new: 1 },
    });
    expect(original.ratings.a).toHaveLength(2);
  });
  it("recomputes a gap after an out-of-order local grade", () => {
    const result = withPending(
      build(rated("2026-11-01"), rated("2026-11-09")),
      [{ eventId: "mid", reviewedAt: "2026-11-04", quality: 2, cardId: "a" }],
    );
    expect(dailyProgress(result)["2026-11-09"].tests).toBe(0);
  });
});
describe("progress comparisons", () => {
  const first = "2024-01-01";
  it("compares the same elapsed days, skipping the last November day", () => {
    const days: Progress = {
      "2026-11-29": count,
      "2026-11-30": count,
      "2026-12-01": count,
      "2026-12-29": count,
    };
    const p = period(days, "month", "2026-12-29", first, "2026-12-29");
    expect(p.previous).toMatchObject({ span: 29, days: 1 });
    expect(p.delta).toBe(1);
    expect(
      period(days, "month", "2026-11-30", first, "2026-12-29").current.days,
    ).toBe(2);
  });
  it("starts weeks on Monday and handles a week across New Year", () => {
    const p = period({}, "week", "2027-01-01", first, "2027-01-01");
    expect([p.a, p.end, p.until, p.current.span]).toEqual([
      "2026-12-28",
      "2027-01-03",
      "2026-12-25",
      5,
    ]);
  });
  it("excludes time before the first rating", () => {
    const p = period(
      { "2026-04-16": count },
      "month",
      "2026-04-16",
      "2026-04-16",
      "2026-12-15",
    );
    expect(p.current.span).toBe(15);
    expect(p.previous).toBeNull();
  });
  it("compares months of different lengths by share of days", () => {
    const days: Progress = {};
    for (const m of ["01", "02"])
      for (let i = 1; i <= (m === "01" ? 31 : 28); i++)
        days["2026-" + m + "-" + String(i).padStart(2, "0")] = count;
    const p = period(days, "month", "2026-02-02", first, "2026-03-02");
    expect(p.points).toBe(true);
    expect(p.delta).toBe(0);
  });
  it("compares leap days to the last available February day", () => {
    expect(period({}, "year", "2028-02-29", first, "2028-02-29").until).toBe(
      "2027-02-28",
    );
    expect(period({}, "year", "2028-03-01", first, "2028-03-01").until).toBe(
      "2027-03-01",
    );
  });
});
