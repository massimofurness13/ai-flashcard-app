"use client";

import { useEffect, useState } from "react";
import { deviceOwner } from "@/lib/device-media";
import { flushReviews } from "@/lib/review-outbox";
import { listRecords } from "@/lib/device-db";
import {localDailyResults} from "@/lib/local-results";
import type { DailyResults } from "@/lib/study-results";

export function DailyResultsPanel({ day }: { day: string }) {
  const [results, setResults] = useState<DailyResults | null>(null);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let cancelled = false;
    let refreshing = false;
    const refresh = async () => {
      if (cancelled || refreshing || document.visibilityState === "hidden") return;
      refreshing = true;
      try {
        const owner = await deviceOwner();
        if (!owner) throw new Error("Signed out");
        const saved = await localDailyResults(owner, day);
        if (cancelled) return;
        if (saved) setResults(saved);
        if (navigator.onLine) await flushReviews(owner);
        const queued = await listRecords(owner, "review:");
        if (cancelled) return;
        if (queued.length || !navigator.onLine) {
          setError(!saved);
          return;
        }
        const response = await fetch(`/api/study-results?day=${encodeURIComponent(day)}`, {
          cache: "no-store", signal: AbortSignal.timeout(15000),
        });
        if (!response.ok) throw new Error("Results unavailable");
        const data: DailyResults = await response.json();
        if (!cancelled) {
          setResults(data);
          setError(false);
        }
      } catch {
        if (!cancelled) setError(true);
      } finally {
        refreshing = false;
      }
    };
    void refresh();
    window.addEventListener("online", refresh);
    window.addEventListener("huella:data-changed", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      cancelled = true;
      window.removeEventListener("online", refresh);
      window.removeEventListener("huella:data-changed", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  },[day,attempt]);
  if (error && !results) return <div className="rounded-xl border border-border p-4 text-sm"><p>Results are temporarily unavailable.</p><button className="mt-2 underline underline-offset-4" onClick={()=>{setError(false);setAttempt(n=>n+1);}}>Retry results</button></div>;
  if (!results) return <p role="status" className="text-sm text-muted-foreground">Confirming saved progress…</p>;
  return <DailyBreakdown results={results} />;
}

export function DailyBreakdown({ results }: { results: DailyResults }) {
  const { confirmation } = results;
  const metrics = [
    ...(confirmation ? [
      { label: "New cards studied", value: confirmation.newCards },
      { label: "Awaiting recheck", value: confirmation.awaitingRecheck },
    ] : []),
    { label: confirmation ? "Confirmed Secure" : "Newly Secure", value: results.promoted, color: "text-green-600 dark:text-green-400" },
    { label: "Back to learning", value: results.returnedToLearning, color: "text-amber-600 dark:text-amber-400" },
  ];
  return <section aria-label="Daily progress" className="grid grid-cols-2 gap-2">
    {metrics.map(metric => (
      <div key={metric.label} className="min-w-0 rounded-xl border border-border bg-card px-3 py-2">
        <p className={`text-2xl font-semibold tabular-nums ${"color" in metric ? metric.color : ""}`}>{metric.value}</p>
        <p className="text-sm">{metric.label}</p>
      </div>
    ))}
    <div className="col-span-2 flex items-center justify-between gap-3 rounded-xl border border-border bg-card px-3 py-2">
      <p className="text-sm font-medium">Retention recall</p>
      <p className="text-xl font-semibold tabular-nums">{results.retentionReviewed ? `${results.retentionSecure}/${results.retentionReviewed}` : "—"}</p>
    </div>
    {results.completed<results.total && <p className="col-span-2 text-xs text-muted-foreground">{results.completed}/{results.total} cards rated. Unrated cards stay in your daily set.</p>}
  </section>;
}
