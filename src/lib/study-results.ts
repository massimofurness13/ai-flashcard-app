import { isRetentionCard } from "./recall-history";
import { dailyProgress, type DailyPick } from "./daily-study";

type Grade = { quality: number; reviewedAt: Date };
export type ResultLog = Grade & { cardId: string; direction: string | null };
export interface DailyResults {
  completed: number;
  total: number;
  /** On confirmation plans this is the number of successful provisional checks. */
  promoted: number;
  confirmation?: { newCards: number; awaitingRecheck: number };
  returnedToLearning: number;
  retentionSecure: number;
  retentionReviewed: number;
}

/** Compare genuine history before the set with saved ratings in this set.
 * Historical binary ratings count; passive views and unreviewed cards don't.
 * Each card contributes once, even when a sync/retry supplies several logs. */
export function dailyResults(
  picks: DailyPick[],
  before: { id: string; reviews: Grade[]; recallStates?: {lastQuality:number;lastReviewedAt:Date}[] }[],
  logs: ResultLog[],
): DailyResults {
  const ordered = logs.slice().sort((a,b) => b.reviewedAt.getTime()-a.reviewedAt.getTime() || a.quality-b.quality);
  const progress = dailyProgress(picks, ordered);
  const unreviewed = new Set(progress.remaining.map(p => p.id));
  const byId = new Map(before.map(c => [c.id, c]));
  const result: DailyResults = { completed: progress.completed, total: progress.total, promoted: 0, returnedToLearning: 0, retentionSecure: 0, retentionReviewed: 0 };
  if (picks.some(p => p.checkState)) {
    result.confirmation = { newCards: 0, awaitingRecheck: 0 };
  }
  for (const pick of picks) {
    if (unreviewed.has(pick.id)) continue;
    if (pick.checkState && result.confirmation) {
      const grade = ordered.find(l => l.cardId === pick.id && l.direction === pick.studyDirection && l.quality > 0)!.quality;
      if (pick.checkState === "learning") {
        if (pick.group === "new") result.confirmation.newCards++;
        if (grade >= 3) result.confirmation.awaitingRecheck++;
      } else {
        result.retentionReviewed++;
        if (grade >= 3) {
          result.retentionSecure++;
          if (pick.checkState === "provisional") result.promoted++;
        } else if (grade === 1 || pick.checkState !== "confirmed") result.returnedToLearning++;
      }
      continue;
    }
    const baseline = byId.get(pick.id);
    const recallStates = baseline?.recallStates ?? [];
    const prior = baseline?.reviews.length ? baseline.reviews : recallStates.map(r=>({quality:r.lastQuality,reviewedAt:r.lastReviewedAt}));
    const attempts = ordered.filter(l => l.cardId === pick.id && l.quality > 0);
    const wasRetained = isRetentionCard({ reviews: prior, recallStates });
    const nowRetained = isRetentionCard({ reviews: [...attempts, ...prior], recallStates });
    if (!wasRetained && nowRetained) result.promoted++;
    if (wasRetained && !nowRetained) result.returnedToLearning++;
    if (wasRetained) {
      result.retentionReviewed++;
      if (attempts.find(l => l.direction === pick.studyDirection)!.quality >= 3) result.retentionSecure++;
    }
  }
  return result;
}
