import type { LearningPace } from "@/lib/learning-pace";

export function LearningRate({ pace }: { pace: LearningPace }) {
  return (
    <section aria-label="New cards studied" className="min-w-0 rounded-xl border border-border bg-card p-3">
      <h2 className="mb-2 text-sm font-medium">New cards studied</h2>
      <dl className="grid grid-cols-4 divide-x divide-border text-center">
        {[
          ["Today", String(pace.today)],
          ["7-day avg", pace.weekAverage.toFixed(1)],
          ["30-day avg", pace.monthAverage.toFixed(1)],
          ["Since Sep", pace.sinceSeptemberAverage?.toFixed(1) ?? "—", "Daily average since 1 September 2026"],
        ].map(([label, value, description]) => (
          <div key={label} className="min-w-0">
            <dt title={description} aria-label={description} className="text-[11px] min-[360px]:text-xs text-muted-foreground leading-4">{label}</dt>
            <dd className="mt-0.5 text-xl font-semibold tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
