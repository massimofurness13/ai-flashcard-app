import { withPending, type History } from "./study-progress";
import { learningPace, type LearningSnapshot } from "./learning-pace";
import { listRecords, readRecord } from "./device-db";
import type { DailyStudySummary } from "./daily-study";
import { dailyRevisionToLoad, readOfflineStudy } from "./offline-study";
import { toLocalDateKey, shiftDateKey } from "./timezone";
import type { LibraryManifest } from "./local-library";
import type { PendingReview } from "./review-outbox";
/** Display-only projection. Never manufactures logs or server completion evidence. */
export async function projectLocalProgress<T>(owner:string,url:string,value:T,savedAt:number,now=new Date()):Promise<T> {
  if(url!=="/api/library"&&!url.startsWith("/api/stats"))return value;
  const manifest=(await readRecord<LibraryManifest>(owner,"library:manifest"))?.value;
  const data=structuredClone(value) as Record<string,unknown>;
  const tz=manifest?.timeZone || (data.reviewTimeZone as string) || "UTC";
  let today:string;try{today=toLocalDateKey(now,tz);}catch{today=toLocalDateKey(now,"UTC");}
  const attempts: {cardId:string;reviewedAt:Date;quality:number;undo:boolean}[] = [];
  const recent: PendingReview[] = [];
  const changes=new Map<string,number>();
  for(const item of await listRecords(owner,"local-review:")) {
    if(item.savedAt<savedAt)continue;
    const r=item.value as PendingReview;
    if(r.quality<=0)continue;
    if(data.history) recent.push(r);
    let day:string;try{day=toLocalDateKey(new Date(r.reviewedAt),tz);}catch{continue;}
    if(data.learning) attempts.push({cardId:r.cardId,reviewedAt:new Date(r.reviewedAt),quality:r.quality,undo:r.operation==="undo"});
    changes.set(day,(changes.get(day)||0)+(r.operation==="undo"?-1:1));
  }
  const baseDay=typeof data.reviewDay==="string"?data.reviewDay:toLocalDateKey(new Date(savedAt),tz);
  data.cardsReviewedToday=Math.max(0,(baseDay===today?Number(data.cardsReviewedToday||0):0)+(changes.get(today)||0));
  if(baseDay===today||changes.has(today))data.reviewDay=today;
  if(url==="/api/library") {
    const saved=await readOfflineStudy(owner,"study:daily");
    if(saved?.data.daily?.day===today) {
      const advertised = data.dailyStudy as DailyStudySummary | null | undefined;
      if (await dailyRevisionToLoad(owner, today, advertised, saved.data.daily)) return data as T;
      const snapshot=saved.snapshot;
      data.dailyStudy={planRevision:saved.data.daily.picks?.[0]?.planRevision,day:today,timeZone:tz,total:saved.data.daily.total,completed:snapshot?Math.min(saved.data.daily.total,snapshot.currentIndex+(snapshot.progressOffset??0)):saved.data.daily.completed};
    }
  } else {
    if(data.history) {
      // An unacknowledged rating may predate an initial snapshot.
      for (const op of await listRecords(owner,"review:")) recent.push(op.value as PendingReview);
      data.history=withPending(data.history as History,recent);
    }
    if(data.learning) data.pace=learningPace(data.learning as LearningSnapshot,now,attempts);
    data.goalHitToday=Number(data.cardsReviewedToday)>=Number(data.dailyGoal);
    data.totalReviews=Math.max(0,Number(data.totalReviews||0)+[...changes.values()].reduce((a,b)=>a+b,0));
    for(const key of ["dailyCounts","heatmapData","calendarMonth"]) {
      if(!Array.isArray(data[key]))continue;
      const rows=data[key] as {date:string;count:number}[];
      const counts=new Map(rows.map(row=>[row.date,Math.max(0,row.count+(changes.get(row.date)||0))]));
      for(const [date,count] of changes)if(!counts.has(date))counts.set(date,Math.max(0,count));
      const dates:string[]=[];
      if(key==="calendarMonth") {let cursor=today.slice(0,7)+"-01";while(cursor.startsWith(today.slice(0,7))){dates.push(cursor);cursor=shiftDateKey(cursor,1);}}
      else {const length=key==="heatmapData"?365:Math.max(1,Number(new URL(url,"https://local.invalid").searchParams.get("period"))||rows.length||7);for(let i=length-1;i>=0;i--)dates.push(shiftDateKey(today,-i));}
      data[key]=dates.map(date=>({date,count:counts.get(date)||0}));
    }
  }
  return data as T;
}
