import { shiftDateKey, toLocalDateKey } from "./timezone";
import type { PendingReview } from "./review-outbox";

const DAY = 86_400_000;
export const progressUrl = "/api/stats?period=7";
export type Mode = "week" | "month" | "year";
export type Counts = {
  reviews: number;
  new: number;
  tests: number;
  hits: number;
};
export type Progress = Record<string, Counts>;
type Rating = [time: number, grade: number];
export type History = { zone: string; ratings: Record<string, Rating[]> };
type Review = { cardId: string; reviewedAt: Date; quality: number };

// Store no card text or account details. A single ordered timeline per card
// lets a delayed upload or undo change both the first rating and the next gap.
export function studyHistory(rows: Review[], zone: string, now: Date): History {
  const ratings: History["ratings"] = Object.create(null);
  for (const row of rows) {
    if (!row.cardId || row.quality <= 0 || !(row.reviewedAt <= now)) continue;
    (ratings[row.cardId] ??= []).push([+row.reviewedAt, row.quality]);
  }
  for (const list of Object.values(ratings)) list.sort(([a], [b]) => a - b);
  return { zone, ratings };
}

export function withPending(
  history: History,
  changes: PendingReview[],
): History {
  if (!changes.length) return history;
  const cards = new Map(Object.entries(history.ratings));
  const pending = new Map<string, PendingReview>();
  // An undo wins even when IndexedDB returns it before the original.
  for (const r of changes) {
    if (pending.get(r.eventId)?.operation !== "undo") pending.set(r.eventId, r);
  }
  for (const r of pending.values()) {
    const time = Date.parse(r.reviewedAt);
    if (r.quality <= 0 || !Number.isFinite(time)) continue;
    const old = cards.get(r.cardId) ?? [];
    // Review POST stores the exact client timestamp, including milliseconds.
    // An acknowledgement can race the local journal and the cached snapshot.
    const index = old.findIndex(([t, q]) => t === time && q === r.quality);
    if (r.operation === "undo") {
      if (index !== -1)
        cards.set(
          r.cardId,
          old.filter((_, i) => i !== index),
        );
    } else if (index === -1) {
      const next: Rating[] = [...old, [time, r.quality]];
      cards.set(
        r.cardId,
        next.sort(([a], [b]) => a - b),
      );
    }
  }
  return { zone: history.zone, ratings: Object.fromEntries(cards) };
}

export function dailyProgress(history: History): Progress {
  const days: Progress = {};
  for (const ratings of Object.values(history.ratings)) {
    let last: number | undefined;
    for (const [time, grade] of ratings) {
      const key = toLocalDateKey(new Date(time), history.zone);
      const day = (days[key] ??= { reviews: 0, new: 0, tests: 0, hits: 0 });
      day.reviews++;
      if (last === undefined) day.new++;
      else if (time - last >= 7 * DAY) {
        day.tests++;
        if (grade >= 3) day.hits++;
      }
      last = time;
    }
  }
  return days;
}

export const lengthInDays = (a: string, b: string) =>
  (Date.parse(b) - Date.parse(a)) / DAY + 1;
export const weekday = (key: string) => (new Date(key).getUTCDay() + 6) % 7;
export function start(key: string, mode: Mode) {
  if (mode === "week") return shiftDateKey(key, -weekday(key));
  return mode === "month"
    ? key.slice(0, 7) + "-01"
    : key.slice(0, 4) + "-01-01";
}
export function move(key: string, mode: Mode, by: number) {
  const a = start(key, mode);
  if (mode === "week") return shiftDateKey(a, by * 7);
  const date = new Date(a);
  date.setUTCMonth(date.getUTCMonth() + by * (mode === "year" ? 12 : 1));
  return date.toISOString().slice(0, 10);
}

export function totals(days: Progress, from: string, to: string) {
  const group = {
    days: 0,
    span: lengthInDays(from, to),
    reviews: 0,
    new: 0,
    tests: 0,
    hits: 0,
  };
  for (let key = from; key <= to; key = shiftDateKey(key, 1)) {
    const d = days[key];
    if (!d) continue;
    if (d.reviews) group.days++;
    group.reviews += d.reviews;
    group.new += d.new;
    group.tests += d.tests;
    group.hits += d.hits;
  }
  return group;
}

export function period(
  days: Progress,
  mode: Mode,
  focus: string,
  first: string,
  today: string,
) {
  const a = start(focus, mode);
  const end = shiftDateKey(move(a, mode, 1), -1);
  const from = a < first ? first : a;
  const to = today < end ? today : end;
  const prev = move(a, mode, -1);
  const prevEnd = shiftDateKey(a, -1);
  // Align the same calendar date across leap years.
  const elapsed =
    mode === "year"
      ? prev.slice(0, 4) + to.slice(4)
      : shiftDateKey(prev, lengthInDays(a, to) - 1);
  const until =
    to === end || elapsed > prevEnd
      ? prevEnd
      : new Date(elapsed).toISOString().slice(0, 10) === elapsed
        ? elapsed
        : prev.slice(0, 4) + "-02-28";
  const current = totals(days, from, to);
  const previous = prev >= first ? totals(days, prev, until) : null;
  const points = previous && previous.span !== current.span;
  const delta = !previous
    ? null
    : points
      ? Math.round((current.days * 100) / current.span) -
        Math.round((previous.days * 100) / previous.span)
      : current.days - previous.days;
  return { a, end, from, to, current, prev, until, previous, points, delta };
}
