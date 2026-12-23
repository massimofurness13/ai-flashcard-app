"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { ActivityHeatmap } from "@/components/stats/activity-heatmap";
import { RecentActivity } from "@/components/stats/recent-activity";
import { GradeHistogram } from "@/components/stats/grade-histogram";
import { CalendarMonth } from "@/components/stats/calendar-month";
import { LearningRate } from "@/components/stats/learning-rate";
import type { LearningPace } from "@/lib/learning-pace";
import { MetricTile } from "@/components/stats/metric-tile";
import { TodayRing } from "@/components/stats/today-ring";
import { StreakHero } from "@/components/stats/streak-hero";
import type { LetterGrade } from "@/lib/sm2";
import { useDeviceQuery } from "@/hooks/use-device-query";
import { useDeviceAccount } from "@/components/layout/device-provider";
import { SavedDataState } from "@/components/layout/saved-data-state";

interface DeckStat {
  id: string;
  name: string;
  emoji: string | null;
  totalCards: number;
  masteryPercent: number;
}

interface DailyCount {
  date: string;
  count: number;
}

interface Stats {
  pace?: LearningPace;
  totalCards: number;
  cardsDueToday: number;
  cardsReviewedInPeriod: number;
  cardsReviewedToday: number;
  dailyGoal: number;
  goalHitToday: boolean;
  averageQuality: number;
  streak: number;
  longestStreak: number;
  dailyCounts: DailyCount[];
  heatmapData: DailyCount[];
  deckStats: DeckStat[];
  totalReviews: number;
  successRate: number;
  activeDays: number;
  bestDay: string | null;
  bestDayCount: number;
  goalDaysLast30: number;
  gradeHistogram: Record<LetterGrade, number>;
  calendarMonth: DailyCount[];
}

function formatBestDate(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  return d.toLocaleDateString("en", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
}

export function StatsClient() {
  const [demoStats, setDemoStats] = useState<Stats | null>(null);
  const [period, setPeriod] = useState(7);
  const [demo] = useState(() => {
    if (typeof window === "undefined") return false;
    return new URLSearchParams(window.location.search).get("demo") === "1";
  });

  const saved = useDeviceQuery<Stats>(`/api/stats?period=${period}`, !demo);
  const { user } = useDeviceAccount();
  const [previous, setPrevious] = useState<{ owner: string; period: number; data: Stats } | null>(null);
  const fallback = previous?.owner === user?.id ? previous : null;
  const stats = demo ? demoStats : saved.data ?? fallback?.data;
  const displayedPeriod = demo || saved.data ? period : fallback?.period ?? period;

  const periodControls = (
        <div className="flex max-w-full flex-wrap gap-1">
          {[
            { label: "7 days", value: 7 },
            { label: "30 days", value: 30 },
            { label: "365 days", value: 365 },
          ].map((opt) => (
            <Button
              key={opt.value}
              variant={displayedPeriod === opt.value ? "default" : "outline"}
              size="sm"
              aria-pressed={displayedPeriod === opt.value}
              onClick={() => {
                if (stats && user) setPrevious({ owner: user.id, period: displayedPeriod, data: stats });
                setPeriod(opt.value);
              }}
            >
              {opt.label}
            </Button>
          ))}
        </div>
  );

  useEffect(() => {
    if (!demo) return;
    let active = true;
    fetch(`/api/stats?period=${period}${demo ? "&demo=1" : ""}`)
      .then((res) => res.json())
      .then(data => { if (active) setDemoStats(data); }).catch(() => {});
    return () => { active = false; };
  }, [period, demo]);

  if (!stats) {
    return (
      <div className="space-y-4">
        <h1 className="font-editorial text-3xl font-medium sm:text-4xl">
          Statistics
        </h1>
        {periodControls}
        <SavedDataState error={saved.error} retry={saved.refresh} />
      </div>
    );
  }

  const successRateTone =
    stats.totalReviews === 0
      ? "default"
      : stats.successRate >= 70
        ? "success"
        : stats.successRate >= 50
          ? "default"
          : "danger";

  return (
    <div className="space-y-3">
      {!demo && saved.error && displayedPeriod !== period && <p role="status" className="text-xs text-muted-foreground">Couldn’t load this period. <button className="underline" onClick={saved.refresh}>Try again</button></p>}
      {!demo && !saved.error && displayedPeriod !== period && <p role="status" className="text-xs text-muted-foreground">Updating…</p>}
      {/* ── Header + period filter ─────────────────────────────── */}
      <div className="flex flex-wrap gap-2 items-center justify-between">
        <h1 className="font-editorial text-3xl font-medium sm:text-4xl">
          Statistics
        </h1>
        {periodControls}
      </div>

      {/* ── Hero row: streak + today ring ──────────────────────── */}
      <div className="grid grid-cols-2 gap-2">
        <div className="min-w-0 rounded-xl border border-border bg-card p-3">
          <StreakHero
            streak={stats.streak}
            longestStreak={stats.longestStreak}
          />
        </div>
        <div className="min-w-0 rounded-xl border border-border bg-card p-3">
          <TodayRing
            done={stats.cardsReviewedToday}
            goal={stats.dailyGoal}
            goalHit={stats.goalHitToday}
          />
        </div>
      </div>

      {stats.pace && <LearningRate pace={stats.pace} />}

      {/* ── Six metric tiles ───────────────────────────────────── */}
      <div className="grid grid-cols-2 min-[360px]:grid-cols-3 gap-2 lg:grid-cols-6">
        <MetricTile
          label="Goal days · 30d"
          value={
            <>
              {stats.goalDaysLast30}
              <span className="text-base text-muted-foreground font-normal ml-1">
                / 30
              </span>
            </>
          }
        />
        <MetricTile label="Active days" value={stats.activeDays} />
        <MetricTile
          label="Success rate"
          value={stats.totalReviews > 0 ? `${stats.successRate}%` : "—"}
          hint={`${stats.totalReviews.toLocaleString()} reviews`}
          tone={successRateTone as "default" | "success" | "danger"}
        />
        <MetricTile
          label="Best day"
          value={stats.bestDayCount}
          hint="cards in one day"
          kicker={stats.bestDay ? formatBestDate(stats.bestDay) : undefined}
        />
        <MetricTile
          label="Cards due"
          value={stats.cardsDueToday}
          hint="ready to study"
          tone={stats.cardsDueToday > 0 ? "primary" : "default"}
        />
        <MetricTile
          label={`Reviews · ${displayedPeriod}d`}
          value={stats.cardsReviewedInPeriod}
          hint={`${stats.totalCards.toLocaleString()} total cards`}
        />
      </div>

      {/* ── Calendar (this month) + recent activity bar chart ──── */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <div className="min-w-0 rounded-2xl border border-border bg-card p-3 sm:p-5">
          <p className="text-[10px] uppercase tracking-wide text-muted-foreground mb-3">
            This month
          </p>
          <CalendarMonth data={stats.calendarMonth} today={stats.dailyCounts.at(-1)?.date} />
        </div>

        <div className="min-w-0 rounded-2xl border border-border bg-card p-3 sm:p-5">
          <div className="flex flex-wrap items-baseline justify-between gap-1 mb-3">
            <p className="text-[10px] uppercase tracking-wide text-muted-foreground">
              {displayedPeriod === 365 ? "Monthly" : displayedPeriod === 30 ? "Weekly" : "Daily"} reviews · {displayedPeriod} days
            </p>
            <p className="text-[10px] text-muted-foreground/70">
              {stats.cardsReviewedInPeriod.toLocaleString()} reviews
            </p>
          </div>
          <RecentActivity days={stats.dailyCounts} period={displayedPeriod} />
        </div>
      </div>

      {/* ── 365-day heatmap (full width) ───────────────────────── */}
      <div className="min-w-0 rounded-2xl border border-border bg-card p-3 sm:p-5">
        <div className="flex flex-wrap items-baseline justify-between gap-1 mb-3">
          <p className="text-[10px] uppercase tracking-wide text-muted-foreground">
            Last 365 days
          </p>
          <p className="text-[10px] text-muted-foreground/70">
            {stats.heatmapData.filter(day => day.count > 0).length} active days
          </p>
        </div>
        <ActivityHeatmap data={stats.heatmapData} />
      </div>

      {/* ── Grade distribution + Pack mastery side by side ─────── */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="min-w-0 rounded-2xl border border-border bg-card p-3 sm:p-5">
          <p className="text-[10px] uppercase tracking-wide text-muted-foreground mb-4">
            Grade distribution
          </p>
          <GradeHistogram histogram={stats.gradeHistogram} />
        </div>

        <div className="min-w-0 rounded-2xl border border-border bg-card p-3 sm:p-5">
          <p className="text-[10px] uppercase tracking-wide text-muted-foreground mb-4">
            Pack mastery
          </p>
          {stats.deckStats.length > 0 ? (
            <div className="space-y-3">
              {stats.deckStats.map((deck) => (
                <div
                  key={deck.id}
                  className="grid grid-cols-[1fr_auto] items-center gap-3"
                >
                  <div className="min-w-0">
                    <div className="flex items-center justify-between gap-2 text-sm">
                      <span className="truncate">
                        {deck.emoji || "📚"} {deck.name}
                      </span>
                      <span className="text-muted-foreground tabular-nums shrink-0">
                        {deck.masteryPercent}%
                      </span>
                    </div>
                    <div className="mt-1.5 h-1.5 w-full rounded-full bg-muted/60 overflow-hidden">
                      <div
                        className="h-full rounded-full bg-gradient-to-r from-primary/70 to-primary transition-all duration-700"
                        style={{ width: `${deck.masteryPercent}%` }}
                      />
                    </div>
                  </div>
                  <span className="text-[11px] text-muted-foreground tabular-nums shrink-0 self-start">
                    {deck.totalCards}
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-muted-foreground text-sm text-center py-6">
              No packs created yet.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
