import { NextResponse } from "next/server";
import { InvalidGeneratedImageError } from "@/lib/image-integrity";
import { requireAuth } from "@/lib/auth";
import {
  generateAndUploadImage,
  generateAndUploadFromPrompt,
  ImageRequestRejected,
  type ImageTier,
} from "@/lib/image-gen";
import { generateImageSchema, rateLimit } from "@/lib/validations";
import { consumeImageCredit, refundImageCredit } from "@/lib/image-quota";

export async function POST(request: Request) {
  const auth = await requireAuth();
  if (auth.error) return auth.error;

  if (!rateLimit(`image:${auth.userId}`, 20, 60_000)) {
    return NextResponse.json(
      { error: "Too many requests. Please wait a moment." },
      { status: 429 }
    );
  }

  const body = await request.json();
  const parsed = generateImageSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Invalid input" },
      { status: 400 }
    );
  }

  const tier: ImageTier = "premium";

  const { front, back, customPrompt, deckId, deckName } = parsed.data;

  // Ledger context — which pack this image was for, and a short label
  // (the card front, or the custom prompt) so /usage reads meaningfully.
  const ledgerContext = {
    deckId: deckId ?? null,
    deckName: deckName ?? null,
    note: (front || customPrompt || "Image generation").slice(0, 80),
  };

  const consumed = await consumeImageCredit(auth.userId, tier, ledgerContext);
  if (!consumed.ok) {
    return NextResponse.json(
      { error: "out_of_quota", quota: consumed.state },
      { status: 402 }
    );
  }

  try {
    const imageUrl = customPrompt
      ? await generateAndUploadFromPrompt(auth.userId, customPrompt, front || back ? JSON.stringify({front, back}) : customPrompt)
      : await generateAndUploadImage(auth.userId, front || "", back || "");
    return NextResponse.json({ imageUrl, tier });
  } catch (error) {
    await refundImageCredit(auth.userId, consumed.source, consumed.amountUsed, {
      tier,
      ...ledgerContext,
    });

    if (error instanceof ImageRequestRejected) {
      return NextResponse.json(
        { error: `${error.message} Your credit was returned.` },
        { status: 422 }
      );
    }

    const message = error instanceof InvalidGeneratedImageError
      ? "Neither picture passed the quality check."
      : "We couldn’t finish this picture.";
    return NextResponse.json(
      { error: `${message} Your credit was returned.` },
      { status: 500 }
    );
  }
}
