import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { scheduleSnapshot, recallSnapshot, restoreSchedule, restoreRecall, sameSnapshot, type UndoSnapshot } from "@/lib/review-undo";
import { sm2 } from "@/lib/sm2";
import { requireAuth } from "@/lib/auth";
import type { Prisma } from "@/generated/prisma/client";
import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import { fillRandomSession, scheduleDirection, selectStudyCards, type Orientation, type StudyCandidate } from "@/lib/study-selection";
import { CHECK_HISTORY, secureCheck } from "@/lib/secure-check";
import { isRetentionCard } from "@/lib/recall-history";
import { buildDailyPlan, type DailyPick } from "@/lib/daily-study";
import { readDailyPlanProgress } from "@/lib/daily-plan-progress";
import { toLocalDateKey } from "@/lib/timezone";
import { fixedDailyAllocation } from "@/lib/daily-allocation";
import { readDailyAllocation } from "@/lib/daily-allocation-reader";

const ReviewInput = z.object({ cardId: z.string().min(1).max(128), quality: z.number().int().min(0).max(5), direction: z.enum(["front", "back"]).optional(), eventId: z.string().uuid().optional(), reviewedAt: z.string().datetime().optional() });
const filters = ["due", "random", "mastery", "created", "recent", "alpha", "daily"];
const integer = (value: string | null, fallback: number, max: number) => {
  const n = Number(value ?? fallback);
  return Number.isSafeInteger(n) && n >= 0 ? Math.min(n,max) : fallback;
};

export async function GET(request: NextRequest) {
  const auth = await requireAuth();
  if (auth.error) return auth.error;
  const params = request.nextUrl.searchParams;
  const filter = filters.includes(params.get("filter") || "") ? params.get("filter")! : "due";
  const orientation = (["front","back","mixed","auto"].includes(params.get("orientation") || "") ? params.get("orientation") : "auto") as Orientation;
  const limit = Math.max(1,integer(params.get("limit"),20,500));
  const offset = integer(params.get("offset"),0,1_000_000);
  const cutoff = integer(params.get("recencyCutoff"),0,3650);
  const now = new Date();
  const where: Prisma.CardWhereInput = { deck: { userId: auth.userId, archivedAt: null } };
  const deckIds = params.get("deckIds")?.split(",").filter(Boolean);
  if (deckIds?.length && filter !== "daily") where.deckId = { in: deckIds };
  // Only explicit user exclusions: the old 6-hour blanket also hid failed cards.
  if (cutoff && filter !== "daily") where.reviews = { none: { reviewedAt: { gte: new Date(now.getTime()-cutoff*86400000) } } };
  const tags = (filter === "daily" ? "" : params.get("tags") || "").split(",").map(t=>t.trim().toLowerCase()).filter(Boolean);
  const candidates: StudyCandidate[] = [];
  let cursor: string | undefined;
  // Scan lightweight metadata across ALL selected packs, not an oldest-first subset.
  while (true) {
    const batch = await prisma.card.findMany({ where, orderBy: { id: "asc" }, take: 1000,
      ...(cursor ? { cursor: {id:cursor}, skip:1 } : {}),
      select: { id:true, front:true, tags:true, createdAt:true, easeFactor:true, interval:true,
        repetitions:true, nextReviewAt:true, recallStates:true,
        deck:{select:{frontLanguageCode:true,backLanguageCode:true}},
        reviews:{where:{quality:{gt:0}},orderBy:{reviewedAt:"desc"},take:auth.confirmSecure ? CHECK_HISTORY : 4,select:{quality:true,reviewedAt:true,direction:true}} }
    });
    candidates.push(...batch.filter(c=>tags.every(t=>(c.tags||"").split(",").map(s=>s.trim().toLowerCase()).includes(t))));
    if(batch.length<1000)break;
    cursor=batch.at(-1)!.id;
  }
  const user = await prisma.user.findUnique({where:{id:auth.userId},select:{learningLanguage:true,reminderTimezone:true}});
  let timeZone=user?.reminderTimezone || "UTC";
  let day: string;
  try { day=toLocalDateKey(now,timeZone); }
  catch { timeZone="UTC"; day=toLocalDateKey(now,timeZone); }
  const retained = auth.confirmSecure
    ? (card: StudyCandidate) => secureCheck(card,timeZone).state !== "learning"
    : isRetentionCard;
  let eligible = selectStudyCards(candidates,filter,orientation,now,Math.random,retained);
  let selected = filter === "random" ? fillRandomSession(eligible,limit) : eligible.slice(offset,offset+limit);
  let daily = null;
  if (filter === "daily") {
    const key={userId_day:{userId:auth.userId,day}};
    let plan=await prisma.dailyStudyPlan.findUnique({where:key});
    if (!plan && candidates.length) {
      const previous = await prisma.dailyStudyPlan.findFirst({
        where: { userId: auth.userId, day: { lt: day } }, orderBy: { day: "desc" }, select: { picks: true },
      });
      const previousPicks = (previous?.picks ?? []) as unknown as DailyPick[];
      const allocation = fixedDailyAllocation(auth.dailyRetentionTarget, auth.confirmSecure) ?? await readDailyAllocation(auth.userId,day,previousPicks,new Set(candidates.map(c => c.id)),now);
      plan=await prisma.dailyStudyPlan.upsert({where:key,update:{},create:{
        userId:auth.userId,day,picks:buildDailyPlan(candidates,now,Math.random,previousPicks,allocation,timeZone) as unknown as Prisma.InputJsonValue,
      }});
    }
    const activeIds=new Set(candidates.map(c=>c.id));
    const progress=await readDailyPlanProgress(auth.userId,plan,activeIds);
    const { picks }=progress;
    selected=progress.remaining;
    eligible=selected;
    const retentionCount = candidates.filter(retained).length;
    daily={startedAt:plan?.createdAt.toISOString(),day,picks,pool:{retention:retentionCount,learning:candidates.filter(c=>c.reviews.length>0||c.recallStates.length>0).length-retentionCount,new:candidates.filter(c=>!c.reviews.length&&!c.recallStates.length).length},timingKey:plan ? createHash("sha256").update(`${auth.userId}:${day}:${plan.createdAt.toISOString()}${picks[0]?.planRevision ?? ""}`).digest("hex").slice(0,32) : undefined,completed:progress.completed,total:progress.total,ratings:progress.ratings,
      mix:{practice:picks.filter(p=>p.group==="practice").length,retention:picks.filter(p=>p.group==="retention").length,new:picks.filter(p=>p.group==="new").length}};
  }
  const cards = selected.length ? await prisma.card.findMany({where:{...where,id:{in:[...new Set(selected.map(c=>c.id))]}},include:{deck:{select:{id:true,name:true,emoji:true,frontVoice:true,backVoice:true,frontLanguageCode:true,backLanguageCode:true}}}}) : [];
  const byId = new Map(cards.map(c=>[c.id,c]));
  const resultContext=daily?.startedAt?{
    startedAt:daily.startedAt,
    before:await prisma.card.findMany({where:{id:{in:daily.picks.map(p=>p.id)},deck:{userId:auth.userId,archivedAt:null}},select:{id:true,reviews:{where:{quality:{gt:0},reviewedAt:{lt:new Date(daily.startedAt)}},orderBy:{reviewedAt:"desc"},take:2,select:{quality:true,reviewedAt:true}}}}),
    logs:await prisma.reviewLog.findMany({where:{cardId:{in:daily.picks.map(p=>p.id)},card:{deck:{userId:auth.userId}},quality:{gt:0},reviewedAt:{gte:new Date(daily.startedAt)}},select:{id:true,cardId:true,direction:true,quality:true,reviewedAt:true}}),
  }:undefined;
  return NextResponse.json({cards:selected.flatMap(p=>{const c=byId.get(p.id);return c?[{...c,...p}]:[];}),totalDue:eligible.length,total:eligible.length,
    daily:daily?{...daily,resultContext}:null,nextOffset: filter!=="daily" && offset+limit<eligible.length ? offset+limit : null, learningLanguage:user?.learningLanguage??null},
    {headers:{"Cache-Control":"private, no-store"}});
}

// Ratings are idempotent and atomic: retries cannot spend a second review.
export async function POST(request: Request) {
  const auth = await requireAuth();
  if (auth.error) return auth.error;
  const parsed = ReviewInput.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid review" }, { status: 400 });
  const { cardId, quality, eventId, reviewedAt, direction } = parsed.data;
  const when = reviewedAt ? new Date(reviewedAt) : new Date();
  if (when.getTime() > Date.now() + 300_000 || when.getTime() < Date.now() - 90 * 86400_000) {
    return NextResponse.json({ error: "Review date is outside the sync window." }, { status: 400 });
  }
  const id = createHash("sha256").update(auth.userId + ":" + (eventId ?? randomUUID())).digest("hex");
  const result = await prisma.$transaction(async tx => {
    // Serialize updates to a card across devices and simultaneous retries.
    const locked = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT c.id FROM "Card" c JOIN "Deck" d ON d.id = c."deckId"
      WHERE c.id = ${cardId} AND d."userId" = ${auth.userId} FOR UPDATE OF c
    `;
    if (!locked.length) return { error: "Card not found", status: 404 };
    const undone = await tx.reviewUndo.findUnique({where:{id}});
    if (undone?.undoneAt) return undone.cardId === cardId ? {recorded:true,undone:true} : {error:"Review identifier already used",status:409};
    const existing = await tx.reviewLog.findUnique({ where: { id } });
    if (existing) return existing.cardId === cardId && existing.quality === quality && (existing.direction ?? null) === (direction ?? null)
      ? { recorded: true, duplicate: true }
      : { error: "Review identifier already used", status: 409 };
    const card = await tx.card.findUniqueOrThrow({ where: { id: cardId } });
    const latest = await tx.reviewLog.findFirst({ where: { cardId, quality: {gt:0} }, orderBy: { reviewedAt: "desc" } });
    // Keep delayed offline history, but don't rewind a newer device's schedule.
    const updateSchedule = quality !== 0 && (!latest || latest.reviewedAt <= when);
    const snapshot: UndoSnapshot = {card:null,recall:null};
    const next = updateSchedule ? sm2(quality, card) : null;
    if (next) {
      next.nextReviewAt = new Date(when.getTime()+next.interval*86400000);
      snapshot.card = {before:scheduleSnapshot(card),after:scheduleSnapshot(next)};
      await tx.card.update({ where: { id: cardId }, data: next });
    }
    // Independent clocks: a newer opposite-side rating cannot discard this side.
    let directionalNext = null;
    if (direction && quality !== 0) {
      const key = {cardId_direction:{cardId,direction}};
      const previous = await tx.cardRecall.findUnique({where:key});
      if (!previous || previous.lastReviewedAt <= when) {
        directionalNext = scheduleDirection(quality,previous,when);
        const data = {...directionalNext,lastQuality:quality,lastReviewedAt:when};
        snapshot.recall = {direction,before:recallSnapshot(previous),after:recallSnapshot({...data,direction})};
        await tx.cardRecall.upsert({where:key,create:{cardId,direction,...data},update:data});
      }
    }
    await tx.reviewLog.create({ data: {
      id, cardId, quality, reviewedAt: when, direction: direction ?? null,
      easeFactor: directionalNext?.easeFactor ?? next?.easeFactor ?? card.easeFactor,
      interval: directionalNext?.interval ?? next?.interval ?? card.interval,
    } });
    await tx.reviewUndo.create({data:{id,cardId,snapshot: snapshot as unknown as Prisma.InputJsonValue}});
    return { recorded: true, passive: quality === 0, interval: directionalNext?.interval ?? next?.interval ?? card.interval };
  });
  if ("error" in result) return NextResponse.json({ error: result.error }, { status: result.status });
  return NextResponse.json(result);
}


/** Reverse only this event's effects; never overwrite later work from another device. */
export async function DELETE(request: Request) {
  const auth = await requireAuth();
  if (auth.error) return auth.error;
  const parsed = z.object({cardId:z.string().min(1).max(128),eventId:z.string().uuid()}).safeParse(await request.json().catch(()=>null));
  if (!parsed.success) return NextResponse.json({error:"Invalid undo"},{status:400});
  const {cardId,eventId}=parsed.data;
  const id=createHash("sha256").update(auth.userId+":"+eventId).digest("hex");
  const result=await prisma.$transaction(async tx=>{
    const locked=await tx.$queryRaw<Array<{id:string}>>`
      SELECT c.id FROM "Card" c JOIN "Deck" d ON d.id=c."deckId"
      WHERE c.id=${cardId} AND d."userId"=${auth.userId} FOR UPDATE OF c
    `;
    if (!locked.length) return {error:"Card not found",status:404};
    const undo=await tx.reviewUndo.findUnique({where:{id}});
    if (!undo || undo.cardId!==cardId) return {error:"This review cannot be undone. Sync the original review first.",status:409};
    if (undo.undoneAt) return {recorded:true,undone:true};
    const snapshot=undo.snapshot as unknown as UndoSnapshot;
    if (snapshot.card) {
      const card=await tx.card.findUniqueOrThrow({where:{id:cardId}});
      if (!sameSnapshot(scheduleSnapshot(card),snapshot.card.after)) return {error:"This card has a newer review. Undo the newer review first.",status:409};
    }
    if (snapshot.recall) {
      const current=await tx.cardRecall.findUnique({where:{cardId_direction:{cardId,direction:snapshot.recall.direction}}});
      if (!sameSnapshot(recallSnapshot(current),snapshot.recall.after)) return {error:"This card has a newer review. Undo the newer review first.",status:409};
    }
    if (snapshot.card) await tx.card.update({where:{id:cardId},data:restoreSchedule(snapshot.card.before)});
    if (snapshot.recall) {
      const key={cardId_direction:{cardId,direction:snapshot.recall.direction}};
      if (snapshot.recall.before) await tx.cardRecall.update({where:key,data:restoreRecall(snapshot.recall.before)});
      else await tx.cardRecall.delete({where:key});
    }
    await tx.reviewLog.delete({where:{id}});
    await tx.reviewUndo.update({where:{id},data:{undoneAt:new Date()}});
    return {recorded:true,undone:true};
  });
  if ("error" in result) return NextResponse.json({error:result.error},{status:result.status});
  return NextResponse.json(result);
}
