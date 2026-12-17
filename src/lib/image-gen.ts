import { createClient as createServiceClient } from "@supabase/supabase-js";
import Anthropic from "@anthropic-ai/sdk";
import sharp from "sharp";
import { ApiError, fal, ValidationError } from "@fal-ai/client";
import { checkedGeneratedImage, InvalidGeneratedImageError, MAX_GENERATED_IMAGE_BYTES } from "./image-integrity";

const BUCKET = "card-images";

const accidentGuidance = "For minor accidents, show the safe aftermath and first aid. For example, show a cook examining a clean plaster on a finger beside half-chopped vegetables. Omit blood, exposed wounds and the moment of injury.";

export class ImageRequestRejected extends Error {
  constructor(filtered: boolean) {
    super(filtered
      ? "The image provider’s safety filter blocked this illustration."
      : "The image provider couldn’t process this illustration.");
  }
}

export type ImageTier = "quick" | "premium";

const reviewModel = () => process.env.IMAGE_REVIEW_MODEL || "claude-haiku-4-5-20251001";

function reviewUnavailable() {
  return new Error("Couldn’t verify the illustration. Please try again later.");
}

function imageReviewer() {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) throw reviewUnavailable();
  return new Anthropic({ apiKey, timeout: 15000, maxRetries: 0 });
}

async function describeScene(client: Anthropic, front: string, back: string) {
  try {
    const response = await client.messages.create({
      model: reviewModel(),
      max_tokens: 150,
      system: `Describe one simple scene a camera could capture to illustrate the meaning of this flashcard. For conversational expressions show the speakers, their gestures and the situation. Preserve concrete objects, actions and spatial relationships. ${accidentGuidance} Return only a visual description in English. No headings, dialogue, quotations or printed words.`,
      messages: [{role: "user", content: JSON.stringify({front, back})}],
    });
    const description = response.content.find(block => block.type === "text")?.text.trim();
    if (description && response.stop_reason !== "max_tokens") return description;
  } catch {
    // Provider errors can contain private request details.
  }
  throw reviewUnavailable();
}

async function validateImage(client: Anthropic, bytes: Buffer, meaning: string): Promise<string | null> {
  const preview = await sharp(bytes).resize(768, 768, { fit: "inside", withoutEnlargement: true }).jpeg().toBuffer();
  try {
    const response = await client.messages.create({
      model: reviewModel(),
      max_tokens: 240,
      tool_choice: { type: "tool", name: "inspect_illustration" },
      tools: [{
        name: "inspect_illustration",
        description: "Inspect the actual pixels. A quote, worksheet, speech bubble or caption is a failure even if the words exactly match the intended meaning. A physical depiction of a conversation can illustrate speech without literal words. For a minor accident, a clean dressing and the right surroundings can convey the meaning without showing the injury.",
        input_schema: {type: "object", properties: {
          visible_scene_matches: {type: "boolean", description: "Do objects, actions and gestures visibly depict the intended meaning?"},
          uses_caption: {type: "boolean", description: "Does the image give the answer in writing or primarily consist of printed text?"},
          correction: {type: "string", description: `For a failure, describe a replacement physical scene without quoting the card. ${accidentGuidance}`},
        }, required: ["visible_scene_matches", "uses_caption", "correction"]},
      }],
      messages: [{role: "user", content: [
        {type: "image", source: {type: "base64", media_type: "image/jpeg", data: preview.toString("base64")}},
        {type: "text", text: meaning},
      ]}],
    });
    const tool = response.content.find(block => block.type === "tool_use" && block.name === "inspect_illustration");
    if (tool?.type === "tool_use") {
      const verdict = tool.input as Record<string, unknown> | null;
      if (verdict && typeof verdict.visible_scene_matches === "boolean" && typeof verdict.uses_caption === "boolean" && typeof verdict.correction === "string") {
        if (verdict.visible_scene_matches && !verdict.uses_caption) return null;
        return verdict.correction.trim() || "Illustrate the meaning using physical objects or body language.";
      }
    }
  } catch {
    // A timeout or unavailable reviewer must never approve a paid image.
  }
  throw reviewUnavailable();
}

async function generateViaFal(
  prompt: string
): Promise<{ bytes: Buffer; ext: string }> {
  const apiKey = process.env.FAL_KEY;
  if (!apiKey) throw new Error("FAL_KEY is not set");

  fal.config({ credentials: apiKey });

  const endpoint = "fal-ai/flux-2";
  const size = 1024;
  const input = {
    prompt,
    image_size: { width: size, height: size },
    num_images: 1,
    output_format: "png" as const,
    enable_safety_checker: true,
  };
  // Never retry a moderation decision or expose the provider's echoed prompt.
  const result = await fal.subscribe(endpoint, { input }).catch((error: unknown) => {
    if (error instanceof ApiError && error.status === 422) {
      const details = error instanceof ValidationError ? error.body?.detail : undefined;
      throw new ImageRequestRejected(
        Array.isArray(details) && details.some(item => item?.type === "content_policy_violation")
      );
    }
    throw error;
  });
  const data = result.data as { images?: { url?: string }[]; has_nsfw_concepts?: boolean[] };
  if (data.has_nsfw_concepts?.[0]) throw new ImageRequestRejected(true);
  const imageUrl = data.images?.[0]?.url;
  if (!imageUrl) throw new Error(`No image URL from ${endpoint}`);

  const imgRes = await fetch(imageUrl, { signal: AbortSignal.timeout(20000) });
  if (!imgRes.ok) throw new Error(`Download failed: ${imgRes.status}`);
  if (Number(imgRes.headers.get("content-length")) > MAX_GENERATED_IMAGE_BYTES) throw new InvalidGeneratedImageError("invalid file size");
  const arrayBuffer = await imgRes.arrayBuffer();
  return checkedGeneratedImage(Buffer.from(arrayBuffer));
}

async function uploadBytes(
  userId: string,
  bytes: Buffer,
  ext: string
): Promise<string> {
  const fileName = `${userId}/ai-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supabaseUrl || !serviceKey) {
    throw new Error("Supabase environment variables not configured");
  }

  const supabase = createServiceClient(supabaseUrl, serviceKey);
  const contentType = ext === "png" ? "image/png" : ext === "webp" ? "image/webp" : "image/jpeg";

  const { error } = await supabase.storage
    .from(BUCKET)
    .upload(fileName, bytes, { contentType, cacheControl: "31536000", upsert: false });

  if (error) {
    throw new Error(`Storage upload failed: ${error.message}`);
  }

  return supabase.storage.from(BUCKET).getPublicUrl(fileName).data.publicUrl;
}

export async function generateAndUploadImage(
  userId: string,
  front: string,
  back: string
): Promise<string> {
  const client = imageReviewer();
  const scene = await describeScene(client, front, back);
  return generateCheckedScene(client, userId, scene, JSON.stringify({front, back}));
}

async function generateCheckedScene(client: Anthropic, userId: string, scene: string, meaning: string) {
  let description = scene;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const { bytes, ext } = await generateViaFal(`A single wordless illustration. ${description}`);
      const correction = await validateImage(client, bytes, meaning);
      if (correction !== null) {
        description = `${scene} ${correction}`;
        throw new InvalidGeneratedImageError("image does not match the card");
      }
      return await uploadBytes(userId, bytes, ext);
    } catch (error) {
      if (!(error instanceof InvalidGeneratedImageError) || attempt === 1) throw error;
    }
  }
  throw new Error("Image generation failed");
}

export async function generateAndUploadFromPrompt(
  userId: string,
  prompt: string,
  meaning: string = prompt,
): Promise<string> {
  return generateCheckedScene(imageReviewer(), userId, prompt, meaning);
}
