interface DailyCount {
  date: string;
  count: number;
}

// The API supplies consecutive account-local date keys, including zero days.
// Use UTC only for calendar arithmetic so travelling never shifts a review.
export function reviewBuckets(days: DailyCount[], period: number) {
  const buckets: { start: string; end: string; count: number }[] = [];
  for (const day of days) {
    const previous = buckets.at(-1);
    const startsPeriod = period === 365
      ? day.date.endsWith("-01")
      : period !== 30 || new Date(day.date + "T00:00:00Z").getUTCDay() === 1;
    if (!previous || startsPeriod) {
      buckets.push({ start: day.date, end: day.date, count: day.count });
    } else {
      previous.end = day.date;
      previous.count += day.count;
    }
  }
  return buckets;
}
