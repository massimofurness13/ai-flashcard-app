import { shiftDateKey, startOfDateInTz, toLocalDateKey } from "./timezone";

type Review = { cardId: string; reviewedAt: Date; quality: number };
export type LearningSnapshot = {
  zone: string;
  // Empty dates mean this card was already graded before the 30-day window.
  // Recent attempts allow an offline undo to reveal the next earliest rating.
  attempts: Record<string, number[]>;
};
export type LearningPace = { today: number; weekAverage: number; monthAverage: number };

export function learningSnapshot(reviews: Review[], zone: string, now: Date): LearningSnapshot {
  const start = startOfDateInTz(shiftDateKey(toLocalDateKey(now, zone), -29), zone);
  const attempts = new Map<string, number[]>();
  for (const { cardId, reviewedAt, quality } of reviews) {
    if (!cardId || quality <= 0 || reviewedAt > now) continue;
    const dates = attempts.get(cardId);
    if (dates?.length === 0) continue;
    if (reviewedAt < start) attempts.set(cardId, []);
    else if (dates) dates.push(+reviewedAt);
    else attempts.set(cardId, [+reviewedAt]);
  }
  return { zone, attempts: Object.fromEntries(attempts) };
}

export function learningPace(
  snapshot: LearningSnapshot,
  now: Date,
  pending: (Review & { undo: boolean })[] = [],
): LearningPace {
  const { zone } = snapshot;
  const today = toLocalDateKey(now, zone);
  const weekStart = shiftDateKey(today, -6);
  const monthStart = shiftDateKey(today, -29);
  const attempts = new Map(Object.entries(snapshot.attempts));
  // Undo and original may arrive in either order. Never mutate a cached baseline.
  for (const r of pending) {
    if (r.undo || r.quality <= 0 || !Number.isFinite(+r.reviewedAt) || r.reviewedAt > now) continue;
    const dates = attempts.get(r.cardId);
    if (!dates) attempts.set(r.cardId, [+r.reviewedAt]);
    else if (dates.length && !dates.includes(+r.reviewedAt)) attempts.set(r.cardId, [...dates, +r.reviewedAt]);
  }
  for (const r of pending) {
    if (!r.undo) continue;
    const dates = attempts.get(r.cardId);
    if (!dates?.length) continue;
    const remaining = dates.filter(t => t !== +r.reviewedAt);
    if (remaining.length) attempts.set(r.cardId, remaining);
    else attempts.delete(r.cardId);
  }

  let todayCount = 0, week = 0, month = 0;
  for (const dates of attempts.values()) {
    if (!dates.length) continue;
    const first = dates.reduce((a, b) => Math.min(a, b));
    if (first > +now) continue;
    const day = toLocalDateKey(new Date(first), zone);
    if (day === today) todayCount++;
    if (day >= weekStart) week++;
    if (day >= monthStart) month++;
  }
  return { today: todayCount, weekAverage: week / 7, monthAverage: month / 30 };
}
