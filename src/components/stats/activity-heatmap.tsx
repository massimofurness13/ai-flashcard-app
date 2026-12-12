"use client";

interface HeatmapDay {
  date: string; // YYYY-MM-DD
  count: number;
}

interface ActivityHeatmapProps {
  data: HeatmapDay[];
}

/**
 * GitHub-style contribution graph. Squares colored by review count.
 * 7 rows (days of week, Sun-Sat top to bottom), columns = weeks.
 */
export function ActivityHeatmap({ data }: ActivityHeatmapProps) {
  if (data.length === 0) {
    return (
      <p className="text-muted-foreground text-sm text-center py-4">
        No activity yet — study a few cards to fill in this grid.
      </p>
    );
  }

  // Build a map for quick lookup
  const byDate = new Map(data.map((d) => [d.date, d.count]));

  // Align the grid so the rightmost column ends today.
  // Walk back 53 weeks (371 days) to guarantee we fill the grid.
  // The API's final day is "today" in the account's timezone. Treat
  // these date keys as UTC calendar coordinates, not local instants.
  const today = new Date(`${data[data.length - 1].date}T00:00:00Z`);
  const gridEnd = new Date(today);
  // We want columns to end on the current week. Use today as the last day.

  const weeks: { date: string; count: number | null }[][] = [];
  let column: { date: string; count: number | null }[] = [];

  const cursor = new Date(gridEnd);
  cursor.setUTCDate(cursor.getUTCDate() - 7 * 52); // ~1 year back
  // Rewind to the Sunday on or before cursor
  while (cursor.getUTCDay() !== 0) {
    cursor.setUTCDate(cursor.getUTCDate() - 1);
  }

  const iter = new Date(cursor);
  while (iter <= gridEnd) {
    const dateStr = iter.toISOString().split("T")[0];
    const count = byDate.has(dateStr) ? byDate.get(dateStr)! : null;
    column.push({ date: dateStr, count });

    if (iter.getUTCDay() === 6 /* Saturday */) {
      weeks.push(column);
      column = [];
    }
    iter.setUTCDate(iter.getUTCDate() + 1);
  }
  if (column.length > 0) weeks.push(column);

  function levelClass(count: number | null): string {
    if (count === null) return "bg-transparent";
    if (count === 0) return "bg-muted";
    if (count <= 5) return "bg-primary/30";
    if (count <= 15) return "bg-primary/60";
    if (count <= 30) return "bg-primary/80";
    return "bg-primary";
  }

  // Every column shares the available width. Only label whole month
  // boundaries with enough space before the next label or the right edge.
  const tracks = { gridTemplateColumns: `repeat(${weeks.length}, minmax(0, 1fr))` };
  return (
    <div className="mx-auto max-w-4xl space-y-2">
      <div className="grid gap-px sm:gap-0.5 text-[10px] text-muted-foreground" style={tracks}>
        {weeks.map(([first], index) => {
          const date = new Date(first.date);
          if (date.getUTCDate() > 7 || index > weeks.length - 4) return null;
          const quarter = date.getUTCMonth() % 3 === 0 && index <= weeks.length - 7;
          return (
            <span key={first.date} className={quarter ? "" : "hidden sm:block"}
              style={{ gridColumnStart: index + 1, gridRow: 1 }}>
              {date.toLocaleString("en", { month: "short", timeZone: "UTC" })}
            </span>
          );
        })}
      </div>
      <div className="grid gap-px sm:gap-0.5" style={tracks}>
        {weeks.map((week) => (
          <div key={week[0].date} className="flex min-w-0 flex-col gap-px sm:gap-0.5">
            {week.map(({ date, count }) => (
              <div
                key={date}
                className={`w-full aspect-square rounded-[1px] sm:rounded-sm ${levelClass(count)}`}
                title={count === null ? undefined : `${date}: ${count} reviews`}
              />
            ))}
          </div>
        ))}
      </div>

      {/* Legend */}
      <div className="flex items-center gap-1.5 text-[10px] text-muted-foreground justify-end mt-2">
        <span>Less</span>
        <div className="w-[11px] h-[11px] rounded-sm bg-muted" />
        <div className="w-[11px] h-[11px] rounded-sm bg-primary/30" />
        <div className="w-[11px] h-[11px] rounded-sm bg-primary/60" />
        <div className="w-[11px] h-[11px] rounded-sm bg-primary/80" />
        <div className="w-[11px] h-[11px] rounded-sm bg-primary" />
        <span>More</span>
      </div>
    </div>
  );
}
