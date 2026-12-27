"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { QuotaExceededDialog } from "@/components/subscription/quota-exceeded-dialog";
import {
  CreditBalance,
  emitCreditsChanged,
} from "@/components/subscription/credit-balance";
import type { QuotaState } from "@/lib/image-quota";

type Tier = "premium";

interface AiImageGeneratorProps {
  front: string;
  back: string;
  onChoosePhoto: () => void;
  uploading: boolean;
  onError: (message: string) => void;
  onImageGenerated: (url: string, tier: Tier) => void;
  onPendingChange: (pending: boolean) => void;
}

export function AiImageGenerator({
  front,
  back,
  onChoosePhoto,
  uploading,
  onError: setError,
  onImageGenerated,
  onPendingChange,
}: AiImageGeneratorProps) {
  const [generatingTier, setGeneratingTier] = useState<Tier | null>(null);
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
      <div className="grid grid-cols-1 min-[350px]:grid-cols-2 gap-2">
        <Button
          type="button"
          variant="outline"
          className="h-11 px-2 text-sm"
          disabled={generatingTier !== null || uploading}
          onClick={onChoosePhoto}
        >
          <svg aria-hidden="true" className="h-4 w-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.7}>
            <rect x="3" y="3" width="18" height="18" rx="3" />
            <circle cx="9" cy="9" r="2" />
            <path d="m3 18 5-5 3 3 5-6 5 6" />
          </svg>
          {uploading ? "Uploading…" : "Choose photo"}
        </Button>
        <Button
          type="button"
          variant="outline"
          className="h-11 px-2 text-sm"
          onClick={() => handleGenerate("premium")}
          disabled={generatingTier !== null || uploading || !front.trim()}
        >
          {generatingTier === "premium" ? (
            <span className="flex items-center gap-2">
              <Spinner />
              Generating…
            </span>
          ) : (
            <span className="flex items-center gap-2">
              <span aria-hidden="true" className="hidden min-[390px]:inline">🎨</span>
              <span>Premium · 1 credit</span>
            </span>
          )}
        </Button>
      </div>
      <CreditBalance />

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
