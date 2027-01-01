import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const mock = vi.hoisted(() => ({ reviews: vi.fn(), user: vi.fn() }));
vi.mock("@/lib/auth", () => ({ requireAuth: async () => ({ userId: "test_user" }) }));
vi.mock("@/lib/db", () => ({ prisma: {
  card: { count: async () => 0 }, deck: { findMany: async () => [] },
  user: { findUnique: mock.user }, reviewLog: { findMany: mock.reviews },
} }));
import { GET } from "@/app/api/stats/route";
let reviews: { cardId?: string; reviewedAt: Date; quality: number }[];
const get = (query = "period=7") => GET(new NextRequest(`https://huella.test/api/stats?${query}`));
beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers(); vi.setSystemTime(new Date("2026-10-06T18:00:00Z"));
  reviews = ["2026-09-29T12:00:00Z", "2026-09-30T12:00:00Z", "2026-10-05T12:00:00Z"].map(date => ({ reviewedAt: new Date(date), quality: 4 }));
  mock.user.mockResolvedValue({ reminderTimezone: "America/El_Salvador", dailyGoal: 100 });
  mock.reviews.mockImplementation(async ({ where }) => reviews.filter(review => !where.reviewedAt || review.reviewedAt >= where.reviewedAt.gte));
});
afterEach(() => vi.useRealTimers());
describe("statistics calendar boundaries", () => {
  it("counts exactly the same seven local days in the total and chart", async () => {
    const result = await (await get()).json();
    expect(result.dailyCounts).toHaveLength(7);
    expect(result.dailyCounts[0].date).toBe("2026-09-30");
    expect(result.cardsReviewedInPeriod).toBe(2);
    expect(result.dailyCounts.reduce((sum: number, day: { count: number }) => sum + day.count, 0)).toBe(result.cardsReviewedInPeriod);
    expect(result.cardsReviewedToday).toBe(0);
  });
  it("does not include yesterday in today's goal for El Salvador", async () => {
    reviews = ["2026-10-06T05:59:59Z", "2026-10-06T06:00:00Z"].map(date => ({ reviewedAt: new Date(date), quality: 4 }));
    const result = await (await get()).json();
    expect(result.cardsReviewedToday).toBe(1);
    expect(result.dailyCounts.at(-1).count).toBe(1);
  });
  it("does not cap a current streak at the selected chart period", async () => {
    reviews = Array.from({ length: 12 }, (_, index) => ({ reviewedAt: new Date(Date.parse("2026-10-06T12:00:00Z") - index * 86400000), quality: 4 }));
    const result = await (await get()).json();
    expect(result.streak).toBe(12);
    expect(result.cardsReviewedInPeriod).toBe(7);
  });
  it("uses the user's month even when the server has crossed into November", async () => {
    vi.setSystemTime(new Date("2026-11-01T03:00:00Z"));
    const result = await (await get()).json();
    expect(result.calendarMonth).toHaveLength(31);
    expect(result.calendarMonth[0].date).toBe("2026-10-01");
    expect(result.calendarMonth.at(-1).date).toBe("2026-10-31");
  });
  it("handles a large review history without allocating a formatter per review or re-querying history", async () => {
    reviews = Array.from({length: 6000}, (_, i) => ({reviewedAt: new Date(Date.parse("2026-10-06T12:00:00Z") - i * 3600000), quality: 4}));
    const formatter = vi.spyOn(Intl, "DateTimeFormat");
    try {
      const result = await (await get()).json();
      expect(result.totalReviews).toBe(6000);
      expect(result.successRate).toBe(100);
      expect(result.cardsReviewedToday).toBe(7);
      expect(mock.reviews).toHaveBeenCalledTimes(1);
      expect(formatter.mock.calls.length).toBeLessThan(10);
    } finally { formatter.mockRestore(); }
  });
  it.each(["period=0", "period=366", "period=NaN", "period=-1", "period=7.5", "period=7&tz=invalid"])("rejects invalid calendar query %s", async query => {
    expect((await get(query)).status).toBe(400);
  });
});

it("returns the same first-study rates across all three chart periods", async () => {
  reviews = [
    { cardId: "old", reviewedAt: new Date("2025-04-01T12:00Z"), quality: 4 },
    { cardId: "old", reviewedAt: new Date("2026-10-06T08:00Z"), quality: 4 },
    { cardId: "lastMonth", reviewedAt: new Date("2026-09-20T08:00Z"), quality: 3 },
    { cardId: "yesterday", reviewedAt: new Date("2026-10-06T05:59Z"), quality: 3 },
    { cardId: "today", reviewedAt: new Date("2026-10-06T06:00Z"), quality: 1 },
  ];
  for (const days of [7, 30, 365]) {
    const result = await (await get(`period=${days}`)).json();
    expect(result.pace).toEqual({ today: 1, weekAverage: 2/7, monthAverage: 3/30, sinceSeptemberAverage: 3/36 });
  }
  expect(mock.reviews).toHaveBeenCalledWith(expect.objectContaining({
    where: { card: { deck: { userId: "test_user" } } },
    select: { cardId: true, quality: true, reviewedAt: true },
  }));
});

it("ships one account-scoped offline history and keeps other responses light", async () => {
  reviews = [
    { cardId: "a", reviewedAt: new Date("2026-10-05T08:00Z"), quality: 4 },
    { cardId: "b", reviewedAt: new Date("2026-10-05T12:00Z"), quality: 0 },
  ];
  expect((await (await get()).json()).history).toEqual({
    zone: "America/El_Salvador", ratings: { a: [[Date.parse("2026-10-05T08:00Z"), 4]] },
  });
  expect((await (await get("period=30")).json()).history).toBeUndefined();
});
