"use client";

import { useEffect, useMemo, useState } from "react";
import { useDeviceQuery } from "@/hooks/use-device-query";
import { useDeviceAccount } from "@/components/layout/device-provider";
import { SavedDataState } from "@/components/layout/saved-data-state";
import {
  dailyProgress,
  progressUrl,
  type History,
  type Progress,
} from "@/lib/study-progress";
import { toLocalDateKey } from "@/lib/timezone";
import { ProgressView } from "./progress-view";

interface Stats {
  history?: History;
  dailyGoal: number;
  heatmapData: { date: string; count: number }[];
  learning?: { zone: string };
}

function useToday(zone: string) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const refresh = () => setNow(new Date());
    const timer = setInterval(refresh, 60000);
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("pageshow", refresh);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("pageshow", refresh);
    };
  }, []);
  return toLocalDateKey(now, zone);
}

export function StatsClient() {
  const { user } = useDeviceAccount();
  const [demo] = useState(
    () =>
      typeof window !== "undefined" &&
      new URLSearchParams(window.location.search).get("demo") === "1",
  );
  const [example, setExample] = useState<Stats>();
  const [error, setError] = useState<string>();
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (!demo) return;
    const controller = new AbortController();
    fetch(progressUrl + "&demo=1", { signal: controller.signal })
      .then((r) => {
        if (!r.ok) throw Error();
        return r.json();
      })
      .then(setExample)
      .catch(() => {
        if (!controller.signal.aborted) setError("Couldn’t open the example.");
      });
    return () => controller.abort();
  }, [demo, retry]);
  const saved = useDeviceQuery<Stats>(progressUrl, !demo);
  const stats = demo ? example : saved.data;
  const zone = stats?.history?.zone ?? stats?.learning?.zone ?? "UTC";
  const today = useToday(zone);
  const days = useMemo(() => {
    if (!stats) return;
    if (stats.history) return dailyProgress(stats.history);
    // An older installation may start offline with counts only. Keep those
    // days usable and leave unknown learning figures blank until refreshed.
    const fallback: Progress = {};
    for (const row of stats.heatmapData ?? [])
      if (row.count)
        fallback[row.date] = { reviews: row.count, new: 0, tests: 0, hits: 0 };
    return fallback;
  }, [stats]);
  if (!stats || !days)
    return (
      <SavedDataState
        error={demo ? error : saved.error}
        retry={
          demo
            ? () => {
                setError(undefined);
                setRetry((v) => v + 1);
              }
            : saved.refresh
        }
      />
    );
  return (
    <ProgressView
      key={demo ? "demo" : user?.id}
      days={days}
      today={today}
      zone={zone}
      goal={Math.max(1, stats.dailyGoal || 120)}
      legacy={!stats.history}
    />
  );
}
