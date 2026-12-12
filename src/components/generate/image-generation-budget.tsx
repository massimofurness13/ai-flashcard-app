"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { CREDIT_BUNDLES } from "@/components/subscription/quota-exceeded-dialog";
import {
  openStripeCheckout,
  dismissPreparedCheckout,
  prepareStripeCheckout,
} from "@/lib/stripe-checkout";
import {
  CreditBalance,
  useCreditBalance,
} from "@/components/subscription/credit-balance";
import { estimateImageGenTime } from "@/lib/utils";

interface ImageGenerationBudgetProps {
  total: number;
  onGenerate: (cap: number) => void;
}

export function ImageGenerationBudget({ total, onGenerate }: ImageGenerationBudgetProps) {
  const { quota } = useCreditBalance();
  const [purchasing, setPurchasing] = useState<string | null>(null);
  const [showTopUp, setShowTopUp] = useState(false);

  const imaged = Math.min(total, quota?.totalRemaining ?? 0);
  const skipped = total - imaged;

  async function handleBuy(bundle: string) {
    const prepared = prepareStripeCheckout();
    setPurchasing(bundle);
    try {
      const res = await fetch("/api/stripe/credits", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ bundle }),
      });
      const data = await res.json();
      if (data.url) {
        openStripeCheckout(data.url, prepared);
      } else {
        dismissPreparedCheckout(prepared, `${window.location.origin}/pricing`);
        alert(data.error || "Could not start checkout. Please try again.");
      }
    } catch {
      dismissPreparedCheckout(prepared, `${window.location.origin}/pricing`);
      alert("Network error. Please try again.");
    } finally {
      setPurchasing(null);
    }
  }

  return (
    <Card>
      <CardContent className="pt-6 space-y-5">
        {/* Header. Live credit balance sits inline with the eyebrow
         * so users always know what they're spending against. */}
        <div className="space-y-1">
          <div className="flex items-baseline justify-between gap-3 flex-wrap">
            <p className="font-editorial text-xl font-medium">
              Add AI illustrations
            </p>
            <CreditBalance />
          </div>
          <p className="text-sm text-muted-foreground">Premium illustrations cost 1 credit each.</p>
        </div>

        {/* Estimated time */}
        {imaged > 0 && (
          <p className="text-xs text-muted-foreground">
            Estimated time: {estimateImageGenTime(imaged)}. Cards generate
            in the background — keep editing while images roll in.
          </p>
        )}

        {/* Top-up offer when there are skipped cards. Soft CTA, not
         * a blocker — user can always just generate the affordable
         * mix and live with skipped cards. */}
        {skipped > 0 && quota !== null && !showTopUp && (
          <div className="rounded-lg border border-border bg-card p-3 text-sm">
            <p className="leading-relaxed text-muted-foreground">
              <span className="text-foreground font-medium">
                {skipped} card{skipped === 1 ? "" : "s"}
              </span>{" "}
              would save without illustrations. Want all{" "}
              {total} illustrated?
            </p>
            <div className="mt-2 flex flex-wrap items-center gap-3">
              <Button size="sm" variant="outline" onClick={() => setShowTopUp(true)}>
                Top up credits
              </Button>
              <span className="text-xs text-muted-foreground">
                or illustrate the cards covered by your balance
              </span>
            </div>
          </div>
        )}

        {/* Inline bundle picker */}
        {showTopUp && (
          <div className="space-y-3 rounded-lg border border-border bg-card p-4">
            <div className="flex items-baseline justify-between gap-3">
              <p className="font-medium text-sm">Buy more credits</p>
              <button
                type="button"
                onClick={() => setShowTopUp(false)}
                className="text-xs text-muted-foreground transition-colors hover:text-foreground"
              >
                Cancel
              </button>
            </div>
            <p className="text-xs leading-relaxed text-muted-foreground">
              Purchased credits never expire and stack on top of your monthly
              allowance.
            </p>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              {CREDIT_BUNDLES.map((bundle) => (
                <button
                  key={bundle.id}
                  type="button"
                  onClick={() => handleBuy(bundle.id)}
                  disabled={purchasing !== null}
                  className={`group rounded-lg border p-3 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-60 ${
                    bundle.popular
                      ? "border-[color:var(--primary)] bg-[color-mix(in_oklch,var(--primary)_8%,transparent)]"
                      : "border-border hover:border-[color:var(--primary)]"
                  }`}
                >
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="font-editorial text-lg font-medium">
                      {bundle.amount.toLocaleString()}
                    </span>
                    {bundle.popular && (
                      <span className="label-caps text-[color:var(--primary)]">
                        Popular
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-muted-foreground">credits</p>
                  <p className="mt-2 text-sm font-medium">
                    {bundle.label}
                    <span className="ml-1 text-xs font-normal text-muted-foreground">
                      · {bundle.perCredit}/credit
                    </span>
                  </p>
                  {purchasing === bundle.id && (
                    <p className="mt-2 text-xs text-muted-foreground">
                      Opening checkout…
                    </p>
                  )}
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-3">
          <Button onClick={() => onGenerate(imaged)} disabled={imaged === 0}>
            {imaged === 0
              ? quota ? "No credits to spend" : "Checking balance…"
              : `Generate ${imaged} image${imaged === 1 ? "" : "s"} · ${imaged} credit${imaged === 1 ? "" : "s"}`}
          </Button>
          {imaged > 0 && (
            <span className="text-sm text-muted-foreground">
              or skip to save the pack without illustrations.
            </span>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
