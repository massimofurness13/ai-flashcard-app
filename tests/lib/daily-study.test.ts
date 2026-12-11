import {isRetentionCard} from "@/lib/recall-history";
import {describe,it,expect} from "vitest";
import {buildDailyPlan,dailyProgress,recallBand,currentReviewCount} from "@/lib/daily-study";
import {scheduleDirection,type StudyCandidate,type RecallState} from "@/lib/study-selection";
const now=new Date("2026-11-11T12:00:00Z"),future=new Date(now.getTime()+86400000);
function state(direction:string,lastQuality=4):RecallState{return {direction,lastQuality,lastReviewedAt:new Date(0),nextReviewAt:future,easeFactor:2.5,interval:6,repetitions:2};}
function card(id:string,kind:"weak"|"secure"|"new"):StudyCandidate {
 return {id,front:id,tags:null,createdAt:new Date(0),nextReviewAt:new Date(0),easeFactor:2.5,interval:0,repetitions:0,
  recallStates:kind==="secure"?[state("front"),state("back")]:kind==="weak"?[state("front",1)]:[],
  reviews:kind==="new"?[]:[{quality:kind==="weak"?1:4,reviewedAt:new Date(0)}]};
}
const pool=(weak:number,secure:number,fresh:number)=>[
 ...Array.from({length:weak},(_,i)=>card("w"+i,"weak")),...Array.from({length:secure},(_,i)=>card("s"+i,"secure")),...Array.from({length:fresh},(_,i)=>card("n"+i,"new"))];
const counts=(p:ReturnType<typeof buildDailyPlan>)=>["practice","retention","new"].map(g=>p.filter(x=>x.group===g).length);
describe("daily 120 with a 70:50 starting allocation",()=>{
 it("uses 70 practice and 50 retention without forcing new words",()=>{
  const picks=buildDailyPlan(pool(140,100,100),now);
  expect(counts(picks)).toEqual([70,50,0]);expect(new Set(picks.map(p=>p.id)).size).toBe(120);
 });
 it("fills the 70 learning slots with practice first and then new cards without a ten-card cap",()=>{
  expect(counts(buildDailyPlan(pool(70,100,100),now))).toEqual([70,50,0]);
  expect(counts(buildDailyPlan(pool(40,100,100),now))).toEqual([40,50,30]);
  expect(counts(buildDailyPlan(pool(0,100,200),now))).toEqual([0,50,70]);
 });
 it("keeps retention at 50 even when more secure cards are overdue",()=>{
  const cards=pool(40,100,100);for(const c of cards.filter(isRetentionCard)) for(const s of c.recallStates)s.nextReviewAt=new Date(0);
  expect(counts(buildDailyPlan(cards,now))).toEqual([40,50,30]);
 });
 it("never replaces missing retention with extra learning or duplicate cards",()=>{
  const picks=buildDailyPlan(pool(0,0,200),now);
  expect(picks).toHaveLength(70);expect(new Set(picks.map(p=>p.id)).size).toBe(70);
  expect(counts(buildDailyPlan(pool(70,10,100),now))).toEqual([70,10,0]);
  expect(buildDailyPlan([],now)).toEqual([]);
 });
 it("returns a shorter set when learning runs out rather than exceeding 50 retention",()=>{
  expect(counts(buildDailyPlan(pool(5,100,2),now))).toEqual([5,50,2]);
 });
 it("selects the 20 oldest plus 30 earliest-due retention cards within 120",()=>{
  const cards=pool(200,80,200);
  for(const [i,c] of cards.filter(isRetentionCard).entries()) {
   c.reviews=[{quality:4,reviewedAt:new Date(now.getTime()-(80-i)*3600000)}];
   for(const s of c.recallStates) { s.lastReviewedAt=c.reviews[0].reviewedAt; s.nextReviewAt=new Date(now.getTime()+i*3600000); }
  }
  const picks=buildDailyPlan(cards,now);
  expect(counts(picks)).toEqual([70,50,0]);
  expect(picks.filter(p=>p.group==="retention").map(p=>p.id).sort()).toEqual(Array.from({length:50},(_,i)=>"s"+i).sort());
 });
 it("introduces older Pack 3 cards before Pack 4 regardless of input order",()=>{
  const older=Array.from({length:12},(_,i)=>({...card(`pack3-${String(i).padStart(2,"0")}`,"new"),createdAt:new Date("2026-11-10")}));
  const newer=Array.from({length:20},(_,i)=>({...card(`pack4-${i}`,"new"),createdAt:new Date("2026-11-11")}));
  const first=buildDailyPlan([...pool(60,50,0),...newer,...older.slice().reverse()],now).filter(p=>p.group==="new");
  expect(first.map(p=>p.id).sort()).toEqual(older.slice(0,10).map(c=>c.id));
  // Once those ten have been introduced, the next batch drains the older remainder first.
  const next=buildDailyPlan([...pool(60,50,0),...newer,...older.slice(10)],now).filter(p=>p.group==="new");
  expect(next.map(p=>p.id)).toEqual(expect.arrayContaining(older.slice(10).map(c=>c.id)));
  expect(next.filter(p=>p.id.startsWith("pack4-")).length).toBe(8);
 });
 it("includes historical known cards in retention without inventing directional records",()=>{
  const c=card("old","new");c.reviews=[{quality:4,reviewedAt:new Date(0)}];
  expect(c.recallStates).toEqual([]);
  expect(counts(buildDailyPlan([c],now))).toEqual([0,1,0]);
  expect([0,1,2,3,4,5].map(recallBand)).toEqual(["unrated","dont-know","kind-of","secure","secure","secure"]);
 });
 it("shortens the Kind of retry to one day even after a long interval",()=>{
  const next=scheduleDirection(2,state("front"),now);
  expect(next).toMatchObject({interval:1,repetitions:0,nextReviewAt:future});
 });
 it("keeps unfinished learning cards ahead of other weak cards and replaces only promoted cards",()=>{
  const original=pool(70,80,30);
  const yesterday=buildDailyPlan(original,now,()=>0.5);
  const learning=yesterday.filter(p=>p.group!=="retention");
  const promoted=new Set(learning.slice(0,7).map(p=>p.id));
  const updated=original.map(c=>promoted.has(c.id)?{...c,reviews:[{quality:4,reviewedAt:now}]}:c);
  // Promotion frees exactly seven places; the other 63 stay in the cohort.
  const next=buildDailyPlan(updated,now,()=>0.2,yesterday);
  const nextLearning=next.filter(p=>p.group!=="retention");
  expect(nextLearning).toHaveLength(70);
  expect(nextLearning.map(p=>p.id)).toEqual(expect.arrayContaining(learning.slice(7).map(p=>p.id)));
  expect(nextLearning.filter(p=>promoted.has(p.id))).toHaveLength(0);
  expect(nextLearning.filter(p=>p.group==="new")).toHaveLength(7);
 });
 it("does not eject unfinished cohort members when other weak cards are waiting",()=>{
  const yesterday=buildDailyPlan(pool(70,50,0),now,()=>0.5);
  const next=buildDailyPlan([...pool(70,50,0),...Array.from({length:100},(_,i)=>card("aaa-waiting"+i,"weak"))],now,()=>0.2,yesterday);
  expect(next.filter(p=>p.group==="practice").map(p=>p.id).sort()).toEqual(yesterday.filter(p=>p.group==="practice").map(p=>p.id).sort());
 });
 it("keeps unreviewed new cards in the active cohort and drops archived/deleted cards",()=>{
  const previous=buildDailyPlan(pool(0,50,100),now,()=>0.5);
  const retained=previous.find(p=>p.group==="new")!;
  const cards=[card(retained.id,"new"),...pool(200,60,0)];
  const next=buildDailyPlan(cards,now,()=>0.5,previous);
  expect(next.some(p=>p.id===retained.id)).toBe(true);
  expect(next.some(p=>p.id.startsWith("n")&&p.id!==retained.id)).toBe(false);
  expect(new Set(next.map(p=>p.id)).size).toBe(next.length);
 });
 it("gives one partial retention recall a next-session retry; a second moves it to learning",()=>{
  const partial={...card("partial","secure"),reviews:[{quality:2,reviewedAt:now},{quality:4,reviewedAt:new Date(0)}]};
  const first=buildDailyPlan([...pool(150,100,0),partial],future);
  expect(first.find(p=>p.id==="partial")?.group).toBe("retention");
  partial.reviews=[{quality:2,reviewedAt:now},{quality:2,reviewedAt:new Date(0)}];
  expect(buildDailyPlan([partial],now)[0].group).toBe("practice");
  partial.reviews=[{quality:1,reviewedAt:now},{quality:4,reviewedAt:new Date(0)}];
  expect(buildDailyPlan([partial],now)[0].group).toBe("practice");
 });
 it("admits a failed retention card ahead of a full learning cohort without changing the split",()=>{
  const cards=pool(70,60,0);
  const yesterday=buildDailyPlan(cards,now,()=>0.5);
  const failed=yesterday.find(p=>p.group==="retention")!;
  const updated=cards.map(c=>c.id===failed.id?{...c,reviews:[{quality:1,reviewedAt:now},...c.reviews]}:c);
  const next=buildDailyPlan(updated,now,()=>0.5,yesterday);
  expect(counts(next)).toEqual([70,50,0]);
  expect(next.find(p=>p.id===failed.id)?.group).toBe("practice");
  const priorLearning=yesterday.filter(p=>p.group==="practice");
  expect(priorLearning.filter(p=>next.some(n=>n.id===p.id))).toHaveLength(69);
  expect(updated.filter(c=>!isRetentionCard(c))).toHaveLength(71);
 });
 it("prioritises a lapse outside yesterday's set, including two partial recalls",()=>{
  const original=pool(70,60,0),previous=buildDailyPlan(original,now,()=>0.5);
  for(const grades of [[1,4],[2,2,4],[1,2,4]]){
   const lapse={...card("manual-lapse","weak"),reviews:grades.map((quality,i)=>({quality,reviewedAt:new Date(now.getTime()-i*86400000)}))};
   const next=buildDailyPlan([...original,lapse],now,()=>0.5,previous);
   expect(next.find(p=>p.id===lapse.id)?.group).toBe("practice");
   expect(counts(next)).toEqual([70,50,0]);
  }
 });
 it("resumes the same set without counting retries, other faces or passive views",()=>{
  const picks=buildDailyPlan(pool(3,0,0),now,()=>0.5);
  const first=picks[0];
  const progress=dailyProgress(picks,[{cardId:first.id,direction:first.studyDirection,quality:2},{cardId:first.id,direction:first.studyDirection,quality:4},
   {cardId:picks[1].id,direction:picks[1].studyDirection,quality:0},
   {cardId:picks[2].id,direction:picks[2].studyDirection==="front"?"back":"front",quality:4}]);
  expect(progress.completed).toBe(1);expect(progress.remaining).toHaveLength(2);expect(progress.ratings).toEqual({1:0,2:1,4:0});
 });
});

describe("dated home progress", () => {
  it("never presents yesterday’s cached goal as achieved today", () => {
    expect(currentReviewCount(120, "2026-11-17", "Europe/London", new Date("2026-11-18T08:00:00Z"))).toBeNull();
  });
  it("does not invent zero when the snapshot has no date", () => {
    expect(currentReviewCount(120)).toBeNull();
  });
  it("uses the account timezone at a calendar boundary", () => {
    expect(currentReviewCount(23, "2026-11-17", "America/Bogota", new Date("2026-11-18T02:00:00Z"))).toBe(23);
  });
});

it("carries the four-general one-slang sequence through reviews, unfinished cards and the next day", () => {
  const regular = Array.from({length:12},(_,i)=>card("g"+String(i).padStart(2,"0"),"new"));
  const slang = Array.from({length:5},(_,i)=>({...card("slang"+i,"new"),tags:"huella-slang"}));
  const base = pool(64,50,0);
  const first = buildDailyPlan([...base,...regular,...slang],now,()=>0.2);
  const ids = (picks:ReturnType<typeof buildDailyPlan>)=>picks.filter(p=>p.group==="new").map(p=>p.id);
  expect(ids(first)).toEqual(["g00","g01","g02","g03","slang0","g04"]);
  expect(counts(first)).toEqual([64,50,6]);
  const finished = new Set(ids(first).slice(0,5));
  const tomorrow = [...base,...regular,...slang].map(c=>finished.has(c.id)?{...card(c.id,"secure"),tags:c.tags}:c);
  const second = buildDailyPlan(tomorrow,now,()=>0.6,first);
  expect(ids(second)).toEqual(["g04","g05","g06","g07","slang1","g08"]);
});

const newPicks = (plan:ReturnType<typeof buildDailyPlan>) => plan.filter(p => p.group === "new");
const tagged = (id:string) => ({...card(id,"new"),tags:"travel, HUELLA-SLANG"});
it("rebalances the old eight-and-eight plan even when every carried card is unseen",()=>{
  const general=Array.from({length:24},(_,i)=>card("b"+i,"new"));
  const slang=Array.from({length:20},(_,i)=>tagged("slang"+i));
  const old=[...slang.slice(0,8),...general.slice(0,8)].map(c=>({id:c.id,group:"new" as const,studyDirection:"front" as const,studyReason:"New vocabulary",generalSinceSlang:3}));
  const candidates=[...pool(54,50,0),...general,...slang];
  for(const random of [0,0.25,0.75,0.999]) {
    const plan=buildDailyPlan(candidates,now,()=>random,old);
    expect(counts(plan)).toEqual([54,50,16]);
    expect(newPicks(plan).map((p,i)=>p.id.startsWith("slang")?i+1:0).filter(Boolean)).toEqual([5,10,15]);
    expect(new Set(plan.map(p=>p.id)).size).toBe(120);
  }
});
it("counts introductions actually reviewed on an unfinished day and ignores repeat practice",()=>{
  const regular=Array.from({length:12},(_,i)=>card("g"+i,"new"));
  const slang=[tagged("slang1"),tagged("slang2")];
  const base=pool(64,50,0);
  base[0].tags="huella-slang";
  const first=buildDailyPlan([...base,...regular,...slang],now,()=>0.5);
  const seen=new Set(newPicks(first).slice(0,3).map(p=>p.id));
  const next=buildDailyPlan([...base,...regular.map(c=>seen.has(c.id)?card(c.id,"secure"):c),...slang],now,()=>0.1,first);
  expect(newPicks(next).map(p=>p.id.startsWith("slang"))).toEqual([false,true,false,false,false,false]);
  expect(next.find(p=>p.id===base[0].id)?.group).toBe("practice");
});
it("does not fill exhausted general slots with extra slang",()=>{
  const plan=buildDailyPlan([...pool(0,50,4),...Array.from({length:10},(_,i)=>tagged("slang"+i))],now);
  expect(newPicks(plan)).toHaveLength(5);
  expect(newPicks(plan)[4].id).toContain("slang");
});
