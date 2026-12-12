import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  user: { findUnique: vi.fn() },
  subscription: { findUnique: vi.fn() },
}));
vi.mock("@/lib/db", () => ({ prisma: db }));
vi.mock("@/lib/credit-ledger", () => ({ recordLedger: vi.fn() }));

import { canViewAiImages } from "../../src/lib/subscription";
import { getQuotaState } from "../../src/lib/image-quota";

beforeEach(() => {
  vi.clearAllMocks();
  db.user.findUnique.mockResolvedValue({
    id: "user-1", email: "test@example.com",
    createdAt: new Date("2020-01-01"), imageCredits: 37,
    monthlyImagesUsed: 0, monthlyImagesResetAt: null,
    lifetimeFreeImagesUsed: 25,
  });
  db.subscription.findUnique.mockResolvedValue(null);
});

describe("retained image access", () => {
  it("keeps images visible for an old free account in pack and study responses", async () => {
    expect(await canViewAiImages("user-1")).toBe(true);
    const quota = await getQuotaState("user-1");
    expect(quota.canViewAiImages).toBe(true);
    expect(quota.freeViewTrialEndsAt).toBeNull();
    expect(quota.credits).toBe(37);
    expect(quota.monthlyLimit).toBe(0);
  });

  it("cancellation keeps images and purchased credits without renewing the allowance", async () => {
    db.subscription.findUnique.mockResolvedValue({
      status: "canceled", plan: "yearly",
      currentPeriodEnd: new Date("2021-01-01"),
    });
    expect(await canViewAiImages("user-1")).toBe(true);
    const quota = await getQuotaState("user-1");
    expect(quota.isPro).toBe(false);
    expect(quota.canViewAiImages).toBe(true);
    expect(quota.totalRemaining).toBe(37);
  });

  it("preserves existing active subscribers' included credits", async () => {
    db.subscription.findUnique.mockResolvedValue({
      status: "active", plan: "yearly",
      currentPeriodEnd: new Date("2099-01-01"),
    });
    const quota = await getQuotaState("user-1");
    expect(quota.isPro).toBe(true);
    expect(quota.monthlyLimit).toBe(6000);
    expect(quota.canViewAiImages).toBe(true);
  });

  it.each([
    ["2026-11-01", "2026-12-20", 500, 315],
    ["2026-11-01", "2027-01-20", 100, 0],
    ["2026-12-13", "2027-01-10", 100, 0],
    ["2026-11-01", "2026-12-13", 100, 100],
  ] as const)("computes the monthly grant for subscription %s and reset %s", async (created, end, limit, remaining) => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2026-12-15T12:00:00Z"));
      db.subscription.findUnique.mockResolvedValue({
        status: "active", plan: "monthly", createdAt: new Date(created),
        currentPeriodEnd: new Date("2027-02-01"),
      });
      db.user.findUnique.mockResolvedValue({
        createdAt: new Date(created), monthlyImagesUsed: 185,
        monthlyImagesResetAt: new Date(end), imageCredits: 37, lifetimeFreeImagesUsed: 25,
      });
      expect(await getQuotaState("user-1")).toMatchObject({
        monthlyLimit: limit, monthlyRemaining: remaining, credits: 37,
        totalRemaining: remaining + 37,
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not grant viewing access for a missing account", async () => {
    db.user.findUnique.mockResolvedValue(null);
    expect(await canViewAiImages("missing")).toBe(false);
    expect((await getQuotaState("missing")).canViewAiImages).toBe(false);
  });
});
