"use client";
import { invalidateDeviceQueries } from "@/hooks/use-device-query";
import { DeviceImage } from "@/components/flashcard/device-image";

import { useState, useRef } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { AiImageGenerator } from "@/components/flashcard/ai-image-generator";
import { ImageFeedbackButton } from "@/components/flashcard/image-feedback-button";
import { TagChipInput } from "@/components/flashcard/tag-chip-input";
import {
  patchStudyResumeCard,
  removeStudyResumeCard,
} from "@/lib/study-resume";

interface FlashcardFormProps {
  deckId: string;
  mode: "create" | "edit";
  isPro?: boolean;
  initialData?: {
    id: string;
    front: string;
    back: string;
    hint: string | null;
    tags: string | null;
    imageUrl?: string | null;
    imageTier?: string | null;
  };
}

export function FlashcardForm({ deckId, mode, initialData }: FlashcardFormProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  // Where to go after save/delete. The study session passes its own URL
  // here so the round-trip lands the user back on the exact card they
  // were on. We only honour same-origin paths starting with "/" to
  // avoid an open-redirect via crafted URLs (e.g. ?returnTo=https://evil).
  const rawReturnTo = searchParams?.get("returnTo") ?? null;
  const returnTo =
    rawReturnTo &&
    rawReturnTo.startsWith("/") &&
    !rawReturnTo.startsWith("//")
      ? rawReturnTo
      : null;
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [front, setFront] = useState(initialData?.front || "");
  const [back, setBack] = useState(initialData?.back || "");
  const [hint, setHint] = useState(initialData?.hint || "");
  const [tags, setTags] = useState(initialData?.tags || "");
  // Follow the pack's background refresh until the learner actually changes the
  // photo. An explicit removal is a draft with a null URL, distinct from no edit.
  const [imageEdit, setImageEdit] = useState<{
    imageUrl: string | null;
    imageTier: string | null;
  } | null>(null);
  const { imageUrl, imageTier } = imageEdit ?? initialData ?? {};
  const [imageError, setImageError] = useState("");
  const [uploading, setUploading] = useState(false);
  const [generating, setGenerating] = useState(false);
  const imagePending = generating || uploading;
  const [saving, setSaving] = useState(false);
  // Visible save outcome — replaces the silent failure mode where a
  // non-OK API response would just turn the spinner off and leave the
  // user wondering whether anything happened.
  const [saveError, setSaveError] = useState("");
  const [savedConfirm, setSavedConfirm] = useState(false);

  async function handleImageUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file || imagePending || saving) return;
    setImageError("");

    setUploading(true);
    const formData = new FormData();
    formData.append("file", file);

    try {
      const res = await fetch("/api/images/upload", {
        method: "POST",
        body: formData,
      });
      const data = await res.json();
      if (res.ok && data.url) {
        setImageEdit({ imageUrl: data.url, imageTier: null });
      } else {
        setImageError(data.error || "Photo upload failed. Please try again.");
      }
    } catch {
      setImageError("Couldn’t upload this photo. Check your connection and try again.");
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (imagePending || saving) return;
    const field = document.activeElement;
    if (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) field.blur();
    setSaving(true);
    setSaveError("");
    setSavedConfirm(false);

    const url =
      mode === "edit"
        ? `/api/cards/${initialData?.id}`
        : `/api/decks/${deckId}/cards`;
    const method = mode === "edit" ? "PATCH" : "POST";

    try {
      const res = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          front: front.trim(),
          back: back.trim(),
          hint: hint.trim() || null,
          tags: tags.trim() || null,
          ...imageEdit,
        }),
      });

      if (!res.ok) {
        let msg = "Save failed. Please try again.";
        try {
          const data = await res.json();
          if (data?.error) msg = data.error;
        } catch {
          // body wasn't JSON — fall through to generic message
        }
        setSaveError(msg);
        setSaving(false);
        return;
      }

      // If we came from a study session, apply this edit to the live
      // session snapshot so the user lands back on the same card with
      // the correction already showing — and their progress intact.
      // No-op when there's no snapshot (normal deck-view edits).
      if (mode === "edit" && initialData?.id) {
        const saved = await res.json().catch(() => null);
        patchStudyResumeCard(initialData.id, {
          front: front.trim(),
          back: back.trim(),
          hint: hint.trim() || null,
          ...(saved && typeof saved === "object" && "imageUrl" in saved
            ? { imageUrl: saved.imageUrl, imageTier: saved.imageTier ?? null }
            : imageEdit),
        });
      }

      // Order matters: refresh the server cache for the deck view
      // FIRST so when we land there it shows the just-saved card,
      // then push the navigation. router.refresh is a no-op on the
      // current page; the actual reload happens on the destination.
      setSavedConfirm(true);
      invalidateDeviceQueries();
      router.refresh();
      router.push(returnTo ?? `/decks/${deckId}`);
    } catch {
      setSaveError("Network error. Please try again.");
      setSaving(false);
    }
  }

  async function handleDelete() {
    if (!confirm("Delete this card?")) return;
    setSaveError("");
    try {
      const res = await fetch(`/api/cards/${initialData?.id}`, {
        method: "DELETE",
      });
      if (!res.ok) {
        let msg = "Delete failed. Please try again.";
        try {
          const data = await res.json();
          if (data?.error) msg = data.error;
        } catch {
          // body wasn't JSON — keep the generic message
        }
        setSaveError(msg);
        return;
      }
      // Deleting mid-study-session: drop the card from the live session
      // snapshot and return to the session so it carries on with the
      // remaining cards, instead of bouncing the user out to the deck.
      if (returnTo && mode === "edit" && initialData?.id) {
        removeStudyResumeCard(initialData.id);
        invalidateDeviceQueries();
        router.refresh();
        router.push(returnTo);
        return;
      }
      invalidateDeviceQueries();
      router.refresh();
      router.push(`/decks/${deckId}`);
    } catch {
      setSaveError("Network error. Please try again.");
    }
  }

  return (
    <form onSubmit={handleSubmit} className="flashcard-editor space-y-6 max-w-lg">
      <Textarea
        id="front"
        label="Front (Question)"
        placeholder="What is the question?"
        value={front}
        onChange={(e) => setFront(e.target.value)}
        required
        rows={3}
      />

      <Textarea
        id="back"
        label="Back (Answer)"
        placeholder="What is the answer?"
        value={back}
        onChange={(e) => setBack(e.target.value)}
        required
        rows={3}
      />

      <Input
        id="hint"
        label="Hint (optional)"
        placeholder="A small hint to help recall"
        value={hint}
        onChange={(e) => setHint(e.target.value)}
      />

      <TagChipInput value={tags} onChange={setTags} />

      <fieldset className="min-w-0 space-y-3" disabled={saving || uploading}>
        <legend className="text-sm font-medium mb-2">Card image (optional)</legend>
        {imageUrl && (
          <div className="relative mx-auto w-32">
            <DeviceImage
              previewOnline={!!imageEdit}
              src={imageUrl}
              alt="Card image"
              className="w-32 h-32 object-contain rounded-lg border border-border"
            />
            <button
              type="button"
              disabled={imagePending || saving}
              onClick={() => {
                setImageEdit({ imageUrl: null, imageTier: null });
                setImageError("");
              }}
              className="absolute -top-2 -right-2 bg-destructive text-destructive-foreground rounded-full w-8 h-8 flex items-center justify-center text-lg hover:opacity-80"
              aria-label="Remove image"
            >
              ×
            </button>
            {mode === "edit" && initialData?.id && imageTier && !imagePending && !imageEdit && (
              <ImageFeedbackButton
                cardId={initialData.id}
                onImageRegenerated={(url, tier) => {
                  setImageEdit({ imageUrl: url, imageTier: tier });
                  setImageError("");
                }}
              />
            )}
          </div>
        )}
        <AiImageGenerator
          front={front}
          back={back}
          uploading={uploading}
          onChoosePhoto={() => fileInputRef.current?.click()}
          onPendingChange={setGenerating}
          onError={setImageError}
          onImageGenerated={(url, tier) => setImageEdit({ imageUrl: url, imageTier: tier })}
        />
        {imageError && <p role="alert" className="text-sm text-destructive">{imageError}</p>}
        <input
          ref={fileInputRef}
          type="file"
          accept="image/jpeg,image/png,image/webp,image/gif"
          onChange={handleImageUpload}
          className="hidden"
        />
      </fieldset>

      {imageEdit?.imageUrl && !imagePending && (
        <p role="status" className="text-sm text-muted-foreground">Image ready. {mode === "edit" ? "Save Changes" : "Add Card"} to keep it.</p>
      )}
      {saveError && (
        <p className="text-sm text-destructive">{saveError}</p>
      )}
      {savedConfirm && !saveError && (
        <p className="text-sm text-[color:var(--glow)]">
          Saved — taking you back to the pack…
        </p>
      )}

      <div className="flex flex-wrap gap-3">
        <Button type="submit" disabled={!front.trim() || !back.trim() || saving || imagePending}>
          {saving
            ? "Saving..."
            : mode === "edit"
              ? "Save Changes"
              : "Add Card"}
        </Button>
        {mode === "create" && (
          <Button
            type="button"
            variant="secondary"
            disabled={!front.trim() || !back.trim() || saving || imagePending}
            onClick={async () => {
              setSaving(true);
              setSaveError("");
              try {
                const res = await fetch(`/api/decks/${deckId}/cards`, {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({
                    front: front.trim(),
                    back: back.trim(),
                    hint: hint.trim() || null,
                    tags: tags.trim() || null,
                    ...imageEdit,
                  }),
                });
                if (res.ok) {
                  setFront("");
                  setBack("");
                  setHint("");
                  setTags("");
                  setImageEdit(null);
                  setImageError("");
                } else {
                  setSaveError("Save failed. Please try again.");
                }
              } catch {
                setSaveError("Network error. Please try again.");
              }
              setSaving(false);
            }}
          >
            Add & Create Another
          </Button>
        )}
        {mode === "edit" && (
          <Button type="button" variant="destructive" onClick={handleDelete}>
            Delete Card
          </Button>
        )}
        <Button type="button" variant="outline" onClick={() => router.back()}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
