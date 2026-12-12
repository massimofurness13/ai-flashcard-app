import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";
const mock = vi.hoisted(() => ({ owner: vi.fn() }));
vi.mock("@/lib/device-media", () => ({ deviceOwner: mock.owner }));
import { queueReview, queueUndo, flushReviews } from "@/lib/review-outbox";
import { listRecords, writeRecord, deleteRecord } from "@/lib/device-db";
let owner: string;
beforeEach(() => {
  owner = crypto.randomUUID(); mock.owner.mockResolvedValue(owner);
  vi.stubGlobal("window", { dispatchEvent: vi.fn() });
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
});
describe("durable reviews", () => {
  it("survives failed requests and retries the exact same identifier", async () => {
    await queueReview("card", 4, "back"); await flushReviews(owner);
    const first = (await listRecords(owner, "review:"))[0];
    expect(first.value).toMatchObject({ cardId: "card", quality: 4, direction: "back" });
    const sent = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ recorded: true }) }); vi.stubGlobal("fetch", sent);
    await flushReviews(owner);
    expect(JSON.parse(sent.mock.calls[0][1].body)).toEqual(first.value);
    expect(await listRecords(owner, "review:")).toEqual([]);
  });
  it("does not send account A's reviews after switching to B", async () => {
    await queueReview("card", 1); await flushReviews(owner);
    mock.owner.mockResolvedValue("other");
    const sent = vi.fn(); vi.stubGlobal("fetch", sent);
    await flushReviews(owner);
    expect(sent).not.toHaveBeenCalled();
    expect(await listRecords(owner, "review:")).toHaveLength(1);
  });
  it("retains a deleted-card review with an actionable error", async () => {
    await queueReview("deleted", 4); await flushReviews(owner);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 404, json: async () => ({ error: "Card not found" }) }));
    await flushReviews(owner);
    expect((await listRecords(owner, "review:"))[0].value).toMatchObject({ error: "Card not found" });
  });
  it("deduplicates overlapping flush attempts", async () => {
    await queueReview("card", 4); await flushReviews(owner);
    const sent = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ recorded: true }) }); vi.stubGlobal("fetch", sent);
    await Promise.all([flushReviews(owner), flushReviews(owner), flushReviews(owner)]);
    expect(sent).toHaveBeenCalledTimes(1);
  });
  it("continues syncing other cards after a deleted-card error", async () => {
    await queueReview("deleted", 4); await flushReviews(owner);
    await queueReview("valid", 4); await flushReviews(owner);
    const sent = vi.fn().mockImplementation((_url, options) => Promise.resolve(
      JSON.parse(options.body).cardId === "deleted"
        ? { ok: false, status: 404, json: async () => ({ error: "Card not found" }) }
        : { ok: true, json: async () => ({ recorded: true }) }
    ));
    vi.stubGlobal("fetch", sent);
    await flushReviews(owner);
    expect(sent).toHaveBeenCalledTimes(2);
    expect(await listRecords(owner, "review:")).toHaveLength(1);
    expect((await listRecords(owner, "review:"))[0].value).toMatchObject({ cardId: "deleted", error: "Card not found" });
  });
  it.each([
    ["a sign-in HTML page", { ok: true, redirected: true, json: async () => { throw new Error("not JSON"); } }],
    ["an empty success response", { ok: true, json: async () => ({}) }],
    ["an explicit failed acknowledgement", { ok: true, json: async () => ({ recorded: false }) }],
  ])("retains the review when the server returns %s", async (_label, response) => {
    await queueReview("keep-me", 4); await flushReviews(owner);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response));
    await flushReviews(owner);
    expect(await listRecords(owner, "review:")).toHaveLength(1);
  });
});

describe("offline undo ordering",()=>{
 it("durably sends rate, undo, corrected rating in order even within one millisecond",async()=>{
  const first=await queueReview("card",4,"front");await flushReviews(owner);
  await queueUndo(first);await flushReviews(owner);
  await queueReview("card",1,"front");await flushReviews(owner);
  const sent=vi.fn().mockResolvedValue({ok:true,json:async()=>({recorded:true})});vi.stubGlobal("fetch",sent);
  await flushReviews(owner);
  expect(sent.mock.calls.map(c=>[c[1].method,JSON.parse(c[1].body).quality])).toEqual([["POST",4],["DELETE",4],["POST",1]]);
  expect(await listRecords(owner,"review:")).toHaveLength(0);
 });
 it("keeps a failed undo and blocks its dependent correction instead of double-counting",async()=>{
  const first=await queueReview("card",4,"back");await flushReviews(owner);
  await queueUndo(first);await flushReviews(owner);await queueReview("card",1,"back");await flushReviews(owner);
  const sent=vi.fn().mockImplementation((_url,options)=>Promise.resolve(options.method==="DELETE" ? {ok:false,status:409,json:async()=>({error:"Newer review"})} : {ok:true,json:async()=>({recorded:true})}));
  vi.stubGlobal("fetch",sent);await flushReviews(owner);
  expect(sent).toHaveBeenCalledTimes(2);expect(await listRecords(owner,"review:")).toHaveLength(2);
 });
});


it("refreshes remote pages once after an entire offline upload, not once per card", async () => {
  await queueReview("first", 4, "front"); await flushReviews(owner);
  await queueReview("second", 2, "back"); await flushReviews(owner);
  vi.mocked(window.dispatchEvent).mockClear();
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ok:true,json:async()=>({recorded:true})}));
  await flushReviews(owner);
  expect(await listRecords(owner,"review:")).toHaveLength(0);
  const events=vi.mocked(window.dispatchEvent).mock.calls.map(([event])=>event.type);
  expect(events.filter(type=>type==="huella:data-changed")).toHaveLength(1);
  expect(events.filter(type=>type==="huella:outbox")).toHaveLength(1);
});

describe("review dependencies", () => {
  it("uploads grades even if an image edit conflicts and the plan request fails", async () => {
    await writeRecord(owner, "mutation:edit", {operation:{kind:"card:update",id:"first"},error:"Conflict"});
    await writeRecord(owner, "plan:today", {picks:[{id:"first"}]});
    await queueReview("first", 4, "front");
    await flushReviews(owner);
    const send = vi.fn(async (path: string) => {
      if (path === "/api/offline/plans") throw new Error("Timed out");
      return Response.json({recorded:true});
    });
    vi.stubGlobal("fetch", send);
    await flushReviews(owner);
    expect(await listRecords(owner, "review:")).toHaveLength(0);
    expect(await listRecords(owner, "mutation:")).toHaveLength(1);
    expect(await listRecords(owner, "plan:")).toHaveLength(1);
  });

  it.each(["card:create", "cards:create", "deck:create"])("defers only dependent grades and plans for %s", async kind => {
    const operation = kind === "card:create" ? {kind,id:"new"} : {kind,cards:[{id:"new"}]};
    await writeRecord(owner, "mutation:create", {operation});
    await writeRecord(owner, "plan:today", {picks:[{id:"new"}]});
    await queueReview("new", 4, "front");
    await flushReviews(owner);
    await queueReview("existing", 1, "back");
    await flushReviews(owner);
    const send = vi.fn(async () => Response.json({recorded:true}));
    vi.stubGlobal("fetch", send);
    await flushReviews(owner);
    expect(send).toHaveBeenCalledTimes(1);
    expect((await listRecords(owner, "review:"))[0].value).toMatchObject({cardId:"new"});
    expect(await listRecords(owner, "plan:")).toHaveLength(1);
    await deleteRecord(owner, "mutation:create");
    await flushReviews(owner);
    expect(send).toHaveBeenCalledTimes(3);
    expect(await listRecords(owner, "review:")).toHaveLength(0);
    expect(await listRecords(owner, "plan:")).toHaveLength(0);
  });
});

it("keeps unacknowledged ratings and finishes independent requests in a batch", async () => {
  for (const id of ["first", "second", "third"]) {
    await queueReview(id, 4, "front");
    await flushReviews(owner);
  }
  let active = 0;
  let peak = 0;
  vi.stubGlobal("fetch", vi.fn(async (_path, options) => {
    active++;
    peak = Math.max(peak, active);
    await Promise.resolve();
    active--;
    if (JSON.parse(options.body).cardId === "second") throw Error("offline");
    return Response.json({recorded:true});
  }));
  await flushReviews(owner);
  expect(peak).toBe(3);
  const remaining = await listRecords(owner, "review:");
  expect(remaining).toHaveLength(1);
  expect(remaining[0].value).toMatchObject({cardId:"second"});
});
