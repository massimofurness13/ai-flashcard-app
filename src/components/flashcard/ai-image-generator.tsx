"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { QuotaExceededDialog } from "@/components/subscription/quota-exceeded-dialog";
import {
  CreditBalance,
  emitCreditsChanged,
} from "@/components/subscription/credit-balance";
import type { QuotaState } from "@/lib/image-quota";

type Tier = "quick" | "premium";

interface AiImageGeneratorProps {
  front: string;
  back: string;
  /** Kept in the API for callers that already pass it (the
   *  flashcard-form's "Replace with AI" panel). Currently unused
   *  internally — the recommend-Premium copy reads the same on the
   *  empty + replace states. */
  currentImageUrl?: string;
  /** Fires when generation succeeds. Receives the new URL and the
   *  tier that produced it so the parent can persist both — the tier
   *  is what the feedback-for-regen flow reads to regenerate at the
   *  same quality level. */
  onImageGenerated: (url: string, tier: Tier) => void;
  onPendingChange: (pending: boolean) => void;
  /** Legacy prop — no longer used for gating */
  isPro?: boolean;
}

export function AiImageGenerator({
  front,
  back,
  onImageGenerated,
  onPendingChange,
}: AiImageGeneratorProps) {
  const [generatingTier, setGeneratingTier] = useState<Tier | null>(null);
  const [error, setError] = useState("");
  const [quotaDialogOpen, setQuotaDialogOpen] = useState(false);
  const [quotaState, setQuotaState] = useState<QuotaState | null>(null);

  async function handleGenerate(tier: Tier) {
    if (!front.trim()) {
      setError("Add card text first to generate a relevant image");
      return;
    }

    onPendingChange(true);
    setGeneratingTier(tier);
    setError("");

    try {
      const res = await fetch("/api/images/generate-ai", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ front: front.trim(), back: back.trim(), tier }),
      });

      const data = await res.json();

      if (res.status === 402 && data.error === "out_of_quota") {
        setQuotaState(data.quota);
        setQuotaDialogOpen(true);
        return;
      }

      if (!res.ok) {
        setError(data.error || "Generation failed");
        return;
      }

      if (typeof data.imageUrl === "string" && data.imageUrl) {
        onImageGenerated(data.imageUrl, tier);
        // Tell every mounted CreditBalance the user just spent some
        // credits, so the visible balance updates without a refresh.
        emitCreditsChanged();
      } else {
        setError("The image preview could not be opened.");
      }
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setGeneratingTier(null);
      onPendingChange(false);
    }
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => handleGenerate("quick")}
          disabled={generatingTier !== null || !front.trim()}
        >
          {generatingTier === "quick" ? (
            <span className="flex items-center gap-2">
              <Spinner />
              Generating Quick…
            </span>
          ) : (
            <span className="flex items-center gap-2">
              <span>✨</span>
              <span>Quick · 1 credit</span>
            </span>
          )}
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => handleGenerate("premium")}
          disabled={generatingTier !== null || !front.trim()}
        >
          {generatingTier === "premium" ? (
            <span className="flex items-center gap-2">
              <Spinner />
              Generating Premium…
            </span>
          ) : (
            <span className="flex items-center gap-2">
              <span>🎨</span>
              <span>Premium · 5 credits</span>
            </span>
          )}
        </Button>
      </div>
      <p className="text-[11px] text-muted-foreground leading-relaxed">
        Quick is clean and cheap (1 credit). Premium is what we&apos;d
        recommend — much higher quality and far more memorable. If
        you want a card that actually sticks, Premium is the pick.
      </p>
      <CreditBalance />

      {error && <p className="text-sm text-destructive">{error}</p>}

      <QuotaExceededDialog
        open={quotaDialogOpen}
        quota={quotaState}
        onClose={() => setQuotaDialogOpen(false)}
      />
    </div>
  );
}

function Spinner() {
  return (
    <svg className="animate-spin h-4 w-4" fill="none" viewBox="0 0 24 24">
      <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
      <path
        className="opacity-75"
        fill="currentColor"
        d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"
      />
    </svg>
  );
}
