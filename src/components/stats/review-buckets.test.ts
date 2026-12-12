import { describe, expect, it } from "vitest";
import { reviewBuckets } from "./review-buckets";

function days(start: string, size: number) {
  return Array.from({ length: size }, (_, i) => ({
    date: new Date(Date.parse(start) + i * 86400000).toISOString().slice(0, 10),
    count: i % 4 === 0 ? 0 : 120,
  }));
}

describe("Stats activity chart", () => {
  it("keeps every weekday and zero day on the seven-day chart", () => {
    const week = days("2026-12-06", 7);
    expect(reviewBuckets(week, 7)).toEqual(week.map(({date, count}) => ({start: date, end: date, count})));
    expect(reviewBuckets([], 7)).toEqual([]);
  });

  it("retains both incomplete weeks and groups Monday to Sunday across a month boundary", () => {
    const rows = reviewBuckets(days("2026-11-13", 30), 30);
    expect(rows).toHaveLength(5);
    expect(rows[0]).toEqual({start: "2026-11-13", end: "2026-11-15", count: 240});
    expect(rows[3]).toEqual({start: "2026-11-30", end: "2026-12-06", count: 720});
    expect(rows[4].end).toBe("2026-12-12");
  });

  it("distinguishes December at each end of a rolling year", () => {
    const rows = reviewBuckets(days("2025-12-13", 365), 365);
    expect(rows).toHaveLength(13);
    expect(rows[0].end).toBe("2025-12-31");
    expect(rows[12].start).toBe("2026-12-01");
  });

  it("bounds chart size and preserves totals across leap days, DST and year boundaries", () => {
    for (const start of ["2023-03-02", "2024-02-29", "2026-10-25", "2026-12-31"]) {
      for (const [period, limit] of [[30, 6], [365, 13]]) {
        const source = days(start, period);
        const rows = reviewBuckets(source, period);
        expect(rows.length).toBeLessThanOrEqual(limit);
        expect(rows.reduce((sum, row) => sum + row.count, 0))
          .toBe(source.reduce((sum, row) => sum + row.count, 0));
      }
    }
  });
});
