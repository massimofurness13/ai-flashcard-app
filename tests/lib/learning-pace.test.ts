import { it, expect } from "vitest";
import { learningPace, learningSnapshot } from "@/lib/learning-pace";

const now = new Date("2026-10-26T12:00:00Z");
const review = (cardId: string, time: string, quality = 4) => ({
  cardId, reviewedAt: new Date(time), quality,
});

it("counts only a card's first rating, including low ratings and excluding passive views", () => {
  const snapshot = learningSnapshot([
    review("old", now.toISOString()),
    review("new", now.toISOString()),
    review("new", "2026-10-26T10:00Z", 1),
    review("old", "2026-05-01T00:00Z"),
    review("passive", now.toISOString(), 0),
    review("new", "2026-08-01T00:00Z", 0),
    review("future", "2026-10-27T00:00Z"),
  ], "UTC", now);
  expect(learningPace(snapshot, now)).toEqual({ today: 1, weekAverage: 1/7, monthAverage: 1/30 });
});

it("uses inclusive local calendar days over the clocks changing and slides the cached window", () => {
  const snapshot = learningSnapshot([
    review("today", "2026-10-26T00:00Z"),
    review("week", "2026-10-19T23:00Z"),
    review("outsideWeek", "2026-10-19T22:59Z"),
    review("month", "2026-09-26T23:00Z"),
    review("outsideMonth", "2026-09-26T22:59Z"),
  ], "Europe/London", now);
  expect(learningPace(snapshot, now)).toEqual({ today: 1, weekAverage: 2/7, monthAverage: 4/30 });
  expect(learningPace(snapshot, new Date("2026-10-27T00:00Z")))
    .toEqual({ today: 0, weekAverage: 1/7, monthAverage: 3/30 });
});

it("applies offline undo in either order, handles replay and leaves the cached response intact", () => {
  const first = review("a", "2026-10-25T08:00Z");
  const next = review("a", "2026-10-26T10:00Z");
  const pending = review("b", "2026-10-26T10:00Z");
  const snapshot = learningSnapshot([next, first], "UTC", now);
  const events = [
    { ...first, undo: true }, { ...next, undo: false },
    { ...pending, undo: true }, { ...pending, undo: false },
  ];
  for (const order of [events, [...events].reverse()]) {
    expect(learningPace(snapshot, now, order)).toEqual({ today: 1, weekAverage: 1/7, monthAverage: 1/30 });
  }
  expect(learningPace(snapshot, now).today).toBe(0);
});
