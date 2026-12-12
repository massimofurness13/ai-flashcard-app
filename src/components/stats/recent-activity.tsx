import { reviewBuckets } from "./review-buckets";

const shortDate = new Intl.DateTimeFormat("en-GB", {
  timeZone: "UTC", day: "numeric", month: "short",
});
const month = new Intl.DateTimeFormat("en-GB", {
  timeZone: "UTC", month: "short", year: "numeric",
});
const weekday = new Intl.DateTimeFormat("en-GB", {
  timeZone: "UTC", weekday: "short",
});

export function RecentActivity({ days, period }: {
  days: { date: string; count: number }[];
  period: number;
}) {
  const rows = reviewBuckets(days, period);
  const max = Math.max(1, ...rows.map(row => row.count));
  if (!rows.length) return <p className="text-sm text-muted-foreground">No review activity yet.</p>;

  if (period === 7) {
    return (
      <div className="grid grid-cols-7 gap-1 h-44 items-end">
        {rows.map(({ start, count }) => (
          <div key={start} title={shortDate.format(new Date(start))}
            className="flex min-w-0 flex-col items-center gap-1.5 text-[11px] tabular-nums">
            <span>{count}</span>
            <div className={`w-full rounded-t-md ${count ? "bg-gradient-to-t from-primary/80 to-primary" : "bg-muted"}`}
              style={{ height: count ? Math.max(8, count / max * 126) : 5 }} />
            <span className="text-muted-foreground">{weekday.format(new Date(start))}</span>
          </div>
        ))}
      </div>
    );
  }

  return (
    <div className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 text-xs tabular-nums">
      {rows.map(({ start, end, count }) => {
        const range = shortDate.formatRange(new Date(start), new Date(end));
        return (
          <div key={start} className="contents">
            <span title={range}>{period === 365 ? month.format(new Date(start)) : range}</span>
            <div className="h-2 rounded-full bg-muted">
              <div className="h-full rounded-full bg-primary" style={{ width: `${count / max * 100}%` }} />
            </div>
            <span className="text-right font-medium">{count.toLocaleString()}</span>
          </div>
        );
      })}
    </div>
  );
}
