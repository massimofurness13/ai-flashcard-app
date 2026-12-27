import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { FlashcardForm } from "@/components/flashcard/flashcard-form";

vi.mock("next/navigation", () => ({ useRouter: () => ({}), useSearchParams: () => null }));
vi.mock("@/components/layout/device-provider", () => ({ useDeviceAccount: () => ({ user: null }) }));
vi.mock("@/hooks/use-device-query", () => ({ useDeviceQuery: () => ({ data: null }) }));
vi.mock("@/components/subscription/quota-exceeded-dialog", () => ({ QuotaExceededDialog: () => null }));

it.each(["new", "empty", "premium", "personal"])("offers a direct photo picker on %s cards", state => {
  const hasImage = state === "premium" || state === "personal";
  const form = renderToStaticMarkup(createElement(FlashcardForm, {
    deckId: "pack",
    mode: state === "new" ? "create" : "edit",
    initialData: state === "new" ? undefined : {
      id: "card", front: "Buenos días", back: "Good morning", hint: null,
      tags: state === "premium" ? "huella-slang" : null,
      imageUrl: hasImage ? "https://fixture.invalid/example.png" : null,
      imageTier: state === "premium" ? "premium" : null,
    },
  }));
  expect(form.match(/Choose photo/g)).toHaveLength(1);
  expect(form.match(/type="file"/g)).toHaveLength(1);
  expect(form).toContain("Premium · 1 credit");
  expect(form.includes("Remove image")).toBe(hasImage);
  expect(form.includes("give feedback")).toBe(state === "premium");
});
