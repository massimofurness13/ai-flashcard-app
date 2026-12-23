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
  expect(learningPace(snapshot, now)).toEqual({ today: 1, weekAverage: 1/7, monthAverage: 1/30, sinceSeptemberAverage: 1/56 });
});

it("uses inclusive local calendar days over the clocks changing and slides the cached window", () => {
  const snapshot = learningSnapshot([
    review("today", "2026-10-26T00:00Z"),
    review("week", "2026-10-19T23:00Z"),
    review("outsideWeek", "2026-10-19T22:59Z"),
    review("month", "2026-09-26T23:00Z"),
    review("outsideMonth", "2026-09-26T22:59Z"),
  ], "Europe/London", now);
  expect(learningPace(snapshot, now)).toEqual({ today: 1, weekAverage: 2/7, monthAverage: 4/30, sinceSeptemberAverage: 5/56 });
  expect(learningPace(snapshot, new Date("2026-10-27T00:00Z")))
    .toEqual({ today: 0, weekAverage: 1/7, monthAverage: 3/30, sinceSeptemberAverage: 5/57 });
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
    expect(learningPace(snapshot, now, order)).toEqual({ today: 1, weekAverage: 1/7, monthAverage: 1/30, sinceSeptemberAverage: 1/56 });
  }
  expect(learningPace(snapshot, now).today).toBe(0);
});

it("anchors at local midnight on 1 September 2026 and never resets in subsequent years", () => {
  const reviews = [
    review("repeat", "2026-09-07T12:00Z"),
    review("first", "2026-08-31T23:00Z"),
    review("repeat", "2026-08-31T22:59Z"),
    review("first", "2026-10-26T10:00Z"),
  ];
  const london = "Europe/London";
  const start = new Date("2026-08-31T23:00Z");
  expect(learningPace(learningSnapshot(reviews, london, start), start).sinceSeptemberAverage).toBe(1);
  const snapshot = learningSnapshot(reviews, london, now);
  expect(snapshot.earlierNewCards).toBe(1);
  expect(learningPace(snapshot, now).sinceSeptemberAverage).toBe(1/56);
  const later = new Date("2027-09-01T12:00Z");
  expect(learningPace(snapshot, later).sinceSeptemberAverage).toBe(1/366);
  expect(learningPace(learningSnapshot(reviews, london, later), later).sinceSeptemberAverage).toBe(1/366);
});

it("counts offline first ratings and undos alongside historical cards", () => {
  const snapshot = learningSnapshot([review("old", "2026-09-10T10:00Z")], "UTC", now);
  const pending = { ...review("first", now.toISOString()), undo: false };
  expect(learningPace(snapshot, now, [pending]).sinceSeptemberAverage).toBe(2/56);
  expect(learningPace(snapshot, now, [pending, { ...pending, undo: true }]).sinceSeptemberAverage).toBe(1/56);
  expect(learningPace({ zone: "UTC", attempts: { old: [] } }, now).sinceSeptemberAverage).toBeUndefined();
});
