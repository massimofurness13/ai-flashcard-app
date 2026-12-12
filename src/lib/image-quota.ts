import { prisma } from "@/lib/db";
import { isProUser } from "@/lib/subscription";
import type { ImageTier } from "@/lib/image-gen";
import { recordLedger } from "@/lib/credit-ledger";

/** Optional display context attached to a credit movement so the
 *  /usage page can show which pack a spend was for. */
export type CreditContext = {
  deckId?: string | null;
  deckName?: string | null;
  note?: string | null;
};

// Subscription credits expire at renewal. Purchased credits never expire.
export const FREE_LIFETIME_CREDITS = 25;
export const PRO_MONTHLY_CREDITS = 100;
export const PRO_YEARLY_CREDITS = 6000;

export const TIER_COSTS: Record<ImageTier, number> = {
  quick: 1,
  premium: 1,
};

export type SubscriptionPlan = "monthly" | "yearly";

// Preserve the grant for monthly periods already underway at rollout.
const monthlyPriceChange = new Date("2026-12-12T10:30:00Z");
const lastLegacyPeriodEnd = new Date("2027-01-12T10:30:00Z");

function eligibleForLegacyGrant(subscriptionCreatedAt?: Date) {
  return subscriptionCreatedAt != null && subscriptionCreatedAt < monthlyPriceChange;
}

export type QuotaState = {
  isPro: boolean;
  /** "monthly" | "yearly" — null when not Pro */
  plan: SubscriptionPlan | null;
  /** Credits consumed in the current billing window */
  monthlyUsed: number;
  /** Credits granted by the current subscription tier for the current billing period */
  monthlyLimit: number;
  monthlyRemaining: number;
  credits: number;
  lifetimeFreeUsed: number;
  lifetimeFreeRemaining: number;
  totalRemaining: number;
  resetAt: Date | null;
  canAffordQuick: boolean;
  canAffordPremium: boolean;
  /** Existing illustrations remain visible for all existing accounts. */
  canViewAiImages: boolean;
  /** Legacy response field; always null now that viewing does not expire. */
  freeViewTrialEndsAt: Date | null;
};

export async function getQuotaState(userId: string): Promise<QuotaState> {
  const [user, isPro, subscription] = await Promise.all([
    prisma.user.findUnique({
      where: { id: userId },
      select: {
        monthlyImagesUsed: true,
        monthlyImagesResetAt: true,
        imageCredits: true,
        lifetimeFreeImagesUsed: true,
        createdAt: true,
      },
    }),
    isProUser(userId),
    prisma.subscription.findUnique({
      where: { userId },
      select: { plan: true, createdAt: true },
    }),
  ]);

  // Plan only counts when the subscription is active. A canceled or
  // past-due yearly user falls back to "no allowance" — they keep
  // any purchased top-up credits but lose subscription credits.
  const plan: SubscriptionPlan | null =
    isPro && subscription?.plan === "yearly"
      ? "yearly"
      : isPro
        ? "monthly"
        : null;

  const now = new Date();
  const resetAt = user?.monthlyImagesResetAt;
  const existingMonthlyPeriod = plan === "monthly" &&
    eligibleForLegacyGrant(subscription?.createdAt ?? user?.createdAt) && resetAt &&
    resetAt > now && resetAt <= lastLegacyPeriodEnd;
  const allowance = plan === "yearly" ? PRO_YEARLY_CREDITS
    : existingMonthlyPeriod ? 500 : plan === "monthly" ? PRO_MONTHLY_CREDITS : 0;

  // Spending credits and viewing existing images are independent.
  const canViewAiImages = Boolean(user);
  const freeViewTrialEndsAt = null;

  if (!user) {
    return {
      isPro,
      plan,
      monthlyUsed: 0,
      monthlyLimit: allowance,
      monthlyRemaining: allowance,
      credits: 0,
      lifetimeFreeUsed: 0,
      lifetimeFreeRemaining: isPro ? 0 : FREE_LIFETIME_CREDITS,
      totalRemaining: isPro ? allowance : FREE_LIFETIME_CREDITS,
      resetAt: null,
      canAffordQuick: true,
      canAffordPremium: isPro
        ? allowance >= TIER_COSTS.premium
        : FREE_LIFETIME_CREDITS >= TIER_COSTS.premium,
      canViewAiImages,
      freeViewTrialEndsAt,
    };
  }

  const effectiveUsed =
    user.monthlyImagesResetAt && user.monthlyImagesResetAt <= now
      ? 0
      : user.monthlyImagesUsed;

  const monthlyLimit = allowance;
  const monthlyRemaining = Math.max(monthlyLimit - effectiveUsed, 0);
  const lifetimeFreeRemaining = isPro
    ? 0
    : Math.max(FREE_LIFETIME_CREDITS - user.lifetimeFreeImagesUsed, 0);
  const totalRemaining =
    monthlyRemaining + user.imageCredits + lifetimeFreeRemaining;

  return {
    isPro,
    plan,
    monthlyUsed: effectiveUsed,
    monthlyLimit,
    monthlyRemaining,
    credits: user.imageCredits,
    lifetimeFreeUsed: user.lifetimeFreeImagesUsed,
    lifetimeFreeRemaining,
    totalRemaining,
    resetAt: user.monthlyImagesResetAt,
    canAffordQuick: totalRemaining >= TIER_COSTS.quick,
    canAffordPremium: totalRemaining >= TIER_COSTS.premium,
    canViewAiImages,
    freeViewTrialEndsAt,
  };
}

export type ConsumeResult =
  | { ok: true; source: "monthly" | "credits" | "free"; amountUsed: number }
  | { ok: false; reason: "out_of_quota"; state: QuotaState };

/**
 * Atomically consume N credits for the requested tier.
 * Draws first from monthly allowance, then purchased credits, then
 * lifetime free trial. Must fit the whole tier cost in ONE source —
 * no cross-source splitting.
 *
 * Race-safe: each spend path is a single conditional `updateMany`
 * with the precondition baked into the WHERE clause. Two concurrent
 * requests with the same userId can NEVER both succeed on the same
 * source — Postgres serialises the writes and the loser sees
 * `count === 0`, falls through to the next source. Previous version
 * did read-then-write which let bursts overspend during cache windows.
 */
export async function consumeImageCredit(
  userId: string,
  tier: ImageTier = "premium",
  context?: CreditContext,
): Promise<ConsumeResult> {
  const cost = TIER_COSTS[tier];
  const now = new Date();
  const nextResetAt = new Date();
  nextResetAt.setMonth(nextResetAt.getMonth() + 1);

  const isPro = await isProUser(userId);
  const result = await prisma.$transaction(
    async (tx): Promise<ConsumeResult | null> => {
      // Balance and history commit together. If history cannot be written,
      // no credit is spent and the caller must not start a paid generation.
      const spent = async (
        source: "monthly" | "credits" | "free",
        amountUsed: number,
      ): Promise<ConsumeResult> => {
        await recordLedger(
          {
            userId,
            delta: -amountUsed,
            kind: "spend",
            source,
            tier,
            deckId: context?.deckId ?? null,
            deckName: context?.deckName ?? null,
            note: context?.note ?? null,
          },
          tx,
        );
        return { ok: true, source, amountUsed };
      };

      if (isPro) {
        const sub = await tx.subscription.findUnique({
          where: { userId },
          select: { plan: true, createdAt: true },
        });
        const allowance =
          sub?.plan === "yearly" ? PRO_YEARLY_CREDITS : PRO_MONTHLY_CREDITS;

        // First-time monthly use (no reset date set yet) — initialise.
        const initResult = await tx.user.updateMany({
          where: { id: userId, monthlyImagesResetAt: null },
          data: {
            monthlyImagesUsed: cost,
            monthlyImagesResetAt: nextResetAt,
          },
        });
        if (initResult.count === 1) {
          return spent("monthly", cost);
        }

        // Cycle expired — reset usage and charge in one atomic update.
        const resetResult = await tx.user.updateMany({
          where: { id: userId, monthlyImagesResetAt: { lte: now } },
          data: {
            monthlyImagesUsed: cost,
            monthlyImagesResetAt: nextResetAt,
          },
        });
        if (resetResult.count === 1) {
          return spent("monthly", cost);
        }

        // Normal in-cycle increment. The `monthlyImagesUsed: { lte: allowance - cost }`
        // precondition is what makes this race-safe — if N concurrent
        // requests all see "100 used, 500 limit", only some will pass
        // this WHERE clause depending on the order Postgres applies the
        // writes; the rest get count=0 and try the next source.
        const incResult = await tx.user.updateMany({
          where: {
            id: userId,
            monthlyImagesResetAt: { gt: now },
            OR: [
              { monthlyImagesUsed: { lte: allowance - cost } },
              ...(sub?.plan !== "yearly" && (!sub || eligibleForLegacyGrant(sub.createdAt))
                ? [{
                    createdAt: { lt: monthlyPriceChange },
                    monthlyImagesResetAt: { lte: lastLegacyPeriodEnd },
                    monthlyImagesUsed: { lte: 500 - cost },
                  }]
                : []),
            ],
          },
          data: { monthlyImagesUsed: { increment: cost } },
        });
        if (incResult.count === 1) {
          return spent("monthly", cost);
        }
      }

      // Purchased credits — never expire, available to everyone.
      const creditsResult = await tx.user.updateMany({
        where: { id: userId, imageCredits: { gte: cost } },
        data: { imageCredits: { decrement: cost } },
      });
      if (creditsResult.count === 1) {
        return spent("credits", cost);
      }

      // Lifetime free trial — non-Pro only.
      if (!isPro) {
        const freeResult = await tx.user.updateMany({
          where: {
            id: userId,
            lifetimeFreeImagesUsed: { lte: FREE_LIFETIME_CREDITS - cost },
          },
          data: { lifetimeFreeImagesUsed: { increment: cost } },
        });
        if (freeResult.count === 1) {
          return spent("free", cost);
        }
      }

      return null;
    },
  );
  if (result) return result;
  // Read the error response after releasing the transaction connection.
  const state = await getQuotaState(userId);
  return { ok: false, reason: "out_of_quota", state };
}

export async function refundImageCredit(
  userId: string,
  source: "monthly" | "credits" | "free",
  amount: number,
  context?: CreditContext & { tier?: ImageTier | null },
): Promise<void> {
  if (!Number.isSafeInteger(amount) || amount <= 0) {
    throw new Error("Refund amount must be a positive integer");
  }
  await prisma.$transaction(async (tx) => {
    if (source === "monthly") {
      await tx.user.update({
        where: { id: userId },
        data: { monthlyImagesUsed: { decrement: amount } },
      });
    } else if (source === "credits") {
      await tx.user.update({
        where: { id: userId },
        data: { imageCredits: { increment: amount } },
      });
    } else {
      await tx.user.update({
        where: { id: userId },
        data: { lifetimeFreeImagesUsed: { decrement: amount } },
      });
    }

    await recordLedger(
      {
        userId,
        delta: amount,
        kind: "refund",
        source,
        tier: context?.tier ?? null,
        deckId: context?.deckId ?? null,
        deckName: context?.deckName ?? null,
        note: context?.note ?? "Refund — image generation failed",
      },
      tx,
    );
  });
}

export async function addCredits(
  userId: string,
  amount: number,
  note?: string,
): Promise<void> {
  if (!Number.isSafeInteger(amount) || amount <= 0) {
    throw new Error("Credit grant must be a positive integer");
  }
  await prisma.$transaction(async (tx) => {
    await tx.user.update({
      where: { id: userId },
      data: { imageCredits: { increment: amount } },
    });
    await recordLedger(
      {
        userId,
        delta: amount,
        kind: "grant",
        source: "credits",
        note: note ?? "Credits added",
      },
      tx,
    );
  });
}

/**
 * Set the user's monthly reset date to match their Stripe billing cycle end.
 * Called from the Stripe webhook when subscription is created or renewed.
 */
export async function syncResetDateToBillingCycle(
  userId: string,
  billingCycleEnd: Date,
): Promise<void> {
  await prisma.user.update({
    where: { id: userId },
    data: { monthlyImagesResetAt: billingCycleEnd },
  });
}
