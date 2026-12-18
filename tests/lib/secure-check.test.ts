import { expect, it } from "vitest";
import { secureCheck } from "@/lib/secure-check";
import { fixedDailyAllocation } from "@/lib/daily-allocation";
import { buildDailyPlan } from "@/lib/daily-study";
import { dailyResults } from "@/lib/study-results";
import type { StudyCandidate } from "@/lib/study-selection";

const now = new Date("2026-12-19T09:00:00Z");
const day = 86_400_000;
const allocation = fixedDailyAllocation(80,true)!;
function card(id:string, grades:number[], age=1): StudyCandidate {
  return { id, front:id, tags:null, createdAt:new Date(0), nextReviewAt:now, easeFactor:2.5,
    deck:{frontLanguageCode:"es-US",backLanguageCode:"en-GB-m"},
    interval:0,repetitions:0,recallStates:[],
    reviews:grades.map((quality,i)=>({quality,direction:"front",reviewedAt:new Date(+now-(age+i)*day)})) };
}
const pool = (prefix:string, count:number, grades:number[], age=1) =>
  Array.from({length:count},(_,i)=>card(prefix+i,grades,age));

it("progresses on separate days and caps intervals at 60 days",()=>{
  for(const [i,interval] of [1,3,7,14,30,60,60].entries()){
    const check=secureCheck(card("x",Array(i+1).fill(4)),"UTC");
    expect(check.due-check.reviewedDay).toBe(interval*day);
  }
  const c=card("x",[4,4]);
  c.reviews[0].reviewedAt=new Date("2026-12-18T01:00Z");
  c.reviews[1].reviewedAt=new Date("2026-12-17T22:00Z");
  expect(secureCheck(c,"America/Bogota").state).toBe("provisional");
  expect(secureCheck(c,"UTC").state).toBe("confirmed");
});

it("gives established cards one retry and demotes failed confirmations",()=>{
  const check=(...grades:number[])=>secureCheck(card("x",grades),"UTC").state;
  expect(check(2,4)).toBe("learning");
  expect(check(2,4,4)).toBe("retry");
  expect(check(4,2,4,4)).toBe("confirmed");
  expect(check(2,2,4,4)).toBe("learning");
  expect(check(1,4,4)).toBe("learning");
  expect(check(0,4)).toBe("provisional");
});

it("protects today's first successes and older cards even with hundreds overdue",()=>{
  const cards=[...pool("old",30,[4,4],35),...pool("missed",100,[4],25),
    ...pool("overdue",200,[4],5),...pool("first",22,[4]),...pool("weak",49,[2,4]),...pool("new",70,[])];
  const picks=buildDailyPlan(cards,now,Math.random,[],allocation);
  expect(new Set(picks.map(p=>p.id)).size).toBe(120);
  expect(picks.filter(p=>p.group==="retention")).toHaveLength(80);
  expect(picks.filter(p=>p.group==="practice")).toHaveLength(40);
  expect(picks.filter(p=>p.id.startsWith("old"))).toHaveLength(20);
  expect(picks.filter(p=>p.id.startsWith("missed"))).toHaveLength(5);
  expect(picks.filter(p=>p.id.startsWith("first")&&p.studyDirection==="back")).toHaveLength(22);
});

it("keeps practice ahead of unfinished introductions and preserves the fifth slang slot",()=>{
  const cards=[...pool("old",80,[4,4],9),...pool("weak",35,[2]),...pool("new",70,[]),
    {...card("slang",[]),tags:"huella-slang"}];
  const picks=buildDailyPlan(cards,now,Math.random,[{id:"new7",group:"new",studyDirection:"front",studyReason:""}],allocation);
  expect(picks.filter(p=>p.group==="practice")).toHaveLength(35);
  const fresh=picks.filter(p=>p.group==="new");
  expect(fresh).toHaveLength(5);
  expect(fresh[4].id).toBe("slang");
});

it("counts only true confirmations and returns provisional partials to learning",()=>{
  const cards=[card("first",[]),card("confirm",[4]),card("miss",[4]),card("partial",[4,4]),card("same",[4],0)];
  const picks=buildDailyPlan(cards,now,Math.random,[],allocation);
  const logs=picks.map(p=>({cardId:p.id,direction:p.studyDirection,quality:["miss","partial"].includes(p.id)?2:4,reviewedAt:now}));
  expect(dailyResults(picks,cards,logs)).toMatchObject({completed:5,promoted:1,returnedToLearning:1,retentionReviewed:4});
});
