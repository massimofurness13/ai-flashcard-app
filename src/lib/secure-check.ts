import { toLocalDateKey } from "./timezone";
import type { StudyCandidate } from "./study-selection";

// A first success holds a review slot while it awaits independent confirmation.
// The stage is derived from grades, so undo and delayed sync need no new writes.
export const CHECK_HISTORY = 12;
const intervals = [0, 1, 3, 7, 14, 30, 60];
export type CheckState = "learning" | "provisional" | "confirmed" | "retry";
const DAY = 86_400_000;

export function secureCheck(card: StudyCandidate, timeZone: string) {
  const logs = card.reviews.filter(r => r.quality > 0);
  const grades = logs.length ? logs : card.recallStates.filter(s => s.lastQuality > 0)
    .map(s => ({ quality: s.lastQuality, reviewedAt: s.lastReviewedAt, direction: s.direction }));
  grades.sort((a,b) => b.reviewedAt.getTime()-a.reviewedAt.getTime() || a.quality-b.quality);
  const last = grades[0];
  const localDay = (date: Date) => Date.parse(toLocalDateKey(date,timeZone));
  // Repeating a successful card today cannot advance it through multiple stages.
  let stage = 0;
  let retry = false;
  let previousDay = -Infinity;
  for (let i = grades.length-1; i >= 0; i--) {
    const grade = grades[i];
    const day = localDay(grade.reviewedAt);
    if (grade.quality >= 3) {
      if (retry) stage = 2; // A successful retry keeps the card confirmed, on a short interval.
      else if (!stage || day !== previousDay) stage = Math.min(6,stage+1);
      retry = false;
    } else if (grade.quality === 2 && stage >= 2 && !retry) {
      retry = true;
    } else {
      stage = 0;
      retry = false;
    }
    previousDay = day;
  }
  const state: CheckState = retry ? "retry" : stage >= 2 ? "confirmed" : stage === 1 ? "provisional" : "learning";
  const interval = retry ? 1 : intervals[stage];
  const reviewedDay = last ? localDay(last.reviewedAt) : 0;
  return { state, reviewedDay, due: reviewedDay + interval * DAY, direction: last?.direction, single: grades.length === 1 };
}

export type SecureCheck = ReturnType<typeof secureCheck>;
