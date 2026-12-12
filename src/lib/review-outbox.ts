import { deleteRecord, listRecords, writeRecord, writeRecords } from "@/lib/device-db";
import type { OfflineMutation } from "./offline-mutation-schema";
import { flushLocalPlans } from "./offline-plans";
import { deviceOwner } from "@/lib/device-media";

export interface PendingReview { eventId: string; cardId: string; quality: number; direction?: "front" | "back"; reviewedAt: string; error?: string; operation?: "undo"; sequence?: number }
let enqueueChain: Promise<void> = Promise.resolve();
export type ReviewCheckpoint = (review: PendingReview) => { key: string; value: unknown };
function enqueue(owner: string, key: string, review: PendingReview, checkpoint?: ReviewCheckpoint) {
  const task = enqueueChain.then(async () => {
    const pending = await listRecords(owner, "review:");
    const sequence = Math.max(Date.now(), ...pending.map(r => (r.value as PendingReview).sequence ?? r.savedAt)) + 1;
    await writeRecords(owner, [{key, value: {...review,sequence}}, {key:`local-${key}`,value:{...review,sequence}}, ...(checkpoint ? [checkpoint(review)] : [])]);
  });
  enqueueChain = task.catch(() => {});
  return task;
}
const flushing = new Map<string, Promise<void>>();
const notify = () => { if (typeof window !== "undefined") window.dispatchEvent(new Event("huella:outbox")); };
export async function queueReview(cardId: string, quality: number, direction?: "front" | "back", checkpoint?: ReviewCheckpoint): Promise<PendingReview> {
  const owner = await deviceOwner();
  if (!owner) throw new Error("Sign in to save your review.");
  const review: PendingReview = { eventId: crypto.randomUUID(), cardId, quality, ...(direction ? {direction} : {}), reviewedAt: new Date().toISOString() };
  await enqueue(owner, `review:${review.eventId}`, review, checkpoint);
  notify();
  void flushReviews(owner);
  return review;
}

export async function queueUndo(review: PendingReview, checkpoint?: ReviewCheckpoint): Promise<void> {
  const owner = await deviceOwner();
  if (!owner) throw new Error("Sign in to undo your review.");
  await enqueue(owner, `review:undo:${review.eventId}`, {...review, operation:"undo"}, checkpoint);
  notify();
  void flushReviews(owner);
}
async function pendingCardCreations(owner: string) {
  // Only a card that has yet to be created remotely depends on an edit.
  // A conflicting text/image edit must never stall an entire daily set.
  const waitingForCreation = new Set<string>();
  for (const record of await listRecords(owner, "mutation:")) {
    const { operation } = record.value as OfflineMutation;
    if (operation.kind === "card:create") waitingForCreation.add(operation.id);
    if (operation.kind === "cards:create" || operation.kind === "deck:create") {
      for (const card of operation.cards ?? []) waitingForCreation.add(card.id);
    }
  }
  return waitingForCreation;
}

export async function flushReviews(owner: string): Promise<void> {
  if (typeof navigator !== "undefined" && navigator.onLine === false) return;
  const existing = flushing.get(owner);
  if (existing) return existing;
  const task = (async () => {
    let acknowledged = false;
    try {
      try {
        await flushLocalPlans(owner, await pendingCardCreations(owner));
      } catch {
        // A plan upload has its own durable retry. Independent grades can proceed.
      }
      while (await deviceOwner() === owner) {
        const pending = await listRecords(owner, "review:");
        if (!pending.length) break;
        const waitingForCreation = await pendingCardCreations(owner);
        const blockedCards = new Set(pending.filter(r => (r.value as PendingReview).operation === "undo" && (r.value as PendingReview).error).map(r => (r.value as PendingReview).cardId));
        const items = pending.filter(record => {
          const review = record.value as PendingReview;
          return !review.error && !blockedCards.has(review.cardId) && !waitingForCreation.has(review.cardId);
        });
        items.sort((a, b) => ((a.value as PendingReview).sequence ?? a.savedAt) - ((b.value as PendingReview).sequence ?? b.savedAt));
        // Drain a backlog in small batches, with one operation per card.
        // A rating, its undo and any correction must always arrive in order.
        const batch = [];
        const selected = new Set<string>();
        for (const item of items) {
          const review = item.value as PendingReview;
          if (selected.has(review.cardId)) continue;
          selected.add(review.cardId);
          batch.push({ key: item.key, review });
          if (batch.length === 3) break;
        }
        if (!batch.length || await deviceOwner() !== owner) break;
        const results = await Promise.allSettled(batch.map(async ({ key, review }) => {
          const response = await fetch("/api/review", {
            method: review.operation === "undo" ? "DELETE" : "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(review),
            redirect: "error",
            signal: AbortSignal.timeout(15000),
          });
          if (!response.ok) {
            if (![400, 404, 409].includes(response.status)) return false;
            const data = await response.json().catch(() => ({}));
            await writeRecord(owner, key, { ...review, error: data.error || "Review needs attention." });
            return true;
          }
          if (response.redirected || (await response.json())?.recorded !== true) return false;
          await deleteRecord(owner, key);
          acknowledged = true;
          return true;
        }));
        if (results.some(result => result.status === "rejected" || !result.value)) break;
      }
    } catch { /* Keep every unacknowledged event for a later retry. */ }
    finally {
      notify();
      // Refresh remote pages once after the batch, not once per uploaded card.
      // The outbox event already updates local progress during the upload.
      if (acknowledged) window.dispatchEvent(new Event("huella:data-changed"));
    }
  })().finally(() => flushing.delete(owner));
  flushing.set(owner, task);
  return task;
}
