import type { LearningPace } from "@/lib/learning-pace";

export function LearningRate({ pace }: { pace: LearningPace }) {
  return (
    <section aria-label="New cards studied" className="min-w-0 rounded-xl border border-border bg-card p-3">
      <h2 className="mb-2 text-sm font-medium">New cards studied</h2>
      <dl className="grid grid-cols-3 divide-x divide-border text-center">
        {[
          ["Today", pace.today],
          ["7-day avg", pace.weekAverage.toFixed(1)],
          ["30-day avg", pace.monthAverage.toFixed(1)],
        ].map(([label, value]) => (
          <div key={label} className="min-w-0">
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd className="mt-0.5 text-xl font-semibold tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
