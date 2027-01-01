import "fake-indexeddb/auto";
import {beforeEach,describe,expect,it,vi} from "vitest";
const m=vi.hoisted(()=>({owner:vi.fn(),download:vi.fn(),ready:vi.fn(),flush:vi.fn()}));
vi.mock("@/lib/device-media",()=>({deviceOwner:m.owner}));
vi.mock("@/lib/offline-cache",()=>({downloadPack:m.download,isPackDownloaded:m.ready}));
vi.mock("@/lib/review-outbox",()=>({flushReviews:m.flush}));
import {syncLibrary} from "@/lib/library-sync";
import {readRecord,writeRecord} from "@/lib/device-db";
let owner:string;
beforeEach(()=>{
 vi.clearAllMocks();owner=crypto.randomUUID();m.owner.mockResolvedValue(owner);m.ready.mockResolvedValue(false);m.download.mockResolvedValue({mediaCount:1});m.flush.mockResolvedValue(undefined);
 vi.stubGlobal("navigator",{onLine:true});vi.stubGlobal("window",{dispatchEvent:vi.fn()});
 vi.stubGlobal("fetch",vi.fn(async(url:string)=>({ok:true,json:async()=>url==="/api/study-config"?{decks:[{id:"one"},{id:"two"}]}:url==="/api/library/extras"?{archivedDecks:[],creditUsage:[]}:url==="/api/library"?{reviewTimeZone:"America/Bogota"}:url.includes("/view")?{deck:{id:url.split("/")[3],cards:[{front:"hola",back:"hello",imageUrl:null}],frontLanguageCode:"es-MX",backLanguageCode:"en-GB"},learningLanguage:"es"}:url.startsWith("/api/review")?{cards:[],learningLanguage:"es",daily:{day:"2026-11-19",total:0,completed:0}}:{}})));
});
describe("automatic whole-library sync",()=>{
 it("saves every pack and statistics before downloading media, not just daily cards",async()=>{
  m.download.mockImplementation(async()=>{expect((await readRecord(owner,"query:/api/decks/two/view"))?.value).toBeTruthy();return {mediaCount:1};});
  expect(await syncLibrary(owner,vi.fn())).toMatchObject({phase:"ready",packs:2,total:2});
  expect(m.download.mock.calls.map(c=>c[0].deckId)).toEqual(["one","two"]);
  expect((await readRecord(owner,"library:manifest"))?.value).toMatchObject({deckIds:["one","two"],timeZone:"America/Bogota"});
  expect(await readRecord(owner,"query:/api/stats?period=7")).toBeTruthy();
  expect(vi.mocked(fetch).mock.calls.filter(([url]) => String(url).startsWith("/api/stats"))).toHaveLength(1);
 });
 it("a failed pack does not prevent other packs being saved or falsely report readiness",async()=>{
  m.download.mockRejectedValueOnce(new Error("file unavailable"));
  expect(await syncLibrary(owner,vi.fn())).toMatchObject({phase:"paused",packs:1,total:2,failures:1});
  expect(m.download).toHaveBeenCalledTimes(2);
 });
 it("does not redownload already-complete media",async()=>{
  m.ready.mockResolvedValue(true);await syncLibrary(owner,vi.fn());expect(m.download).not.toHaveBeenCalled();
 });
 it("stops on sign-out instead of downloading into the wrong account",async()=>{
  m.owner.mockResolvedValue("other");await expect(syncLibrary(owner,vi.fn())).rejects.toThrow("paused");expect(fetch).not.toHaveBeenCalled();expect(await readRecord(owner,"library:manifest")).toBeUndefined();
 });
});

it("continues preparing the daily set after a previous day's plan conflict", async () => {
  await writeRecord(owner, "plan:2025-01-01", {error: "Different set"});
  await syncLibrary(owner, vi.fn());
  expect(await readRecord(owner, "study:daily")).toBeTruthy();
  expect(await readRecord(owner, "plan:2025-01-01")).toBeTruthy();
});

it.each(["unstarted","checkpoint","pending","wrong-version"])(
 "syncs a revised set for offline study without losing progress (%s)",async scenario=>{
  const day=new Date().toISOString().slice(0,10);
  const old={daily:{day,total:97,timingKey:"old"},cards:[]};
  await writeRecord(owner,"study:daily",old);
  await writeRecord(owner,`plan:${day}`,{error:"Previous selection"});
  if(scenario==="checkpoint")await writeRecord(owner,"checkpoint:study:daily",{timingKey:"old",dailyDay:day,currentIndex:7});
  const home={reviewTimeZone:"UTC",dailyStudy:{day,total:120,planRevision:"new"}};
  await writeRecord(owner,"query:/api/library",home);
  if(scenario==="pending")await writeRecord(owner,"review:1",{quality:4});
  const revised={daily:{day,total:120,picks:[{planRevision:scenario==="wrong-version"?"different":"new"}]},cards:Array.from({length:120},(_,id)=>({id}))};
  vi.stubGlobal("fetch",vi.fn(async(url:string)=>Response.json(
   url==="/api/library"?home:url==="/api/study-config"?{decks:[]}:
   url==="/api/library/extras"?{archivedDecks:[]}:url.startsWith("/api/review")?revised:{}
  )));
  await syncLibrary(owner,vi.fn());
  expect((await readRecord(owner,"study:daily"))?.value).toEqual(scenario==="unstarted"?revised:old);
  if(scenario==="pending")expect(await readRecord(owner,"review:1")).toBeTruthy();
 });
