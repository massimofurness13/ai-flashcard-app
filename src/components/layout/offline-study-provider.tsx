"use client";
import { useEffect, useRef } from "react";
import { usePathname } from "next/navigation";
import { prepareAppShell } from "./media-service-worker";
import { useDeviceAccount } from "./device-provider";
import { syncSavedArtwork } from "@/lib/artwork-sync";
import { startDailyAudioSync, syncDailyAudio } from "@/lib/daily-audio-sync";
import { syncLibrary } from "@/lib/library-sync";

/** All packs sync automatically. Navigation/study never waits for this worker. */
export function OfflineStudyProvider() {
  const {user,source} = useDeviceAccount();
  const ownerId=user?.id;
  const pathname = usePathname();
  const path = useRef(pathname);
  const dailyAudio = useRef<()=>void>(()=>{});
  useEffect(()=>{path.current=pathname;},[pathname]);
  useEffect(() => {
    if (!ownerId) return;
    const worker = startDailyAudioSync(ownerId, { canPrepare: () => source === "session" });
    dailyAudio.current = worker.kick;
    return () => { worker.stop(); dailyAudio.current = () => {}; };
  }, [ownerId, source]);
  // A delayed, coalesced check discovers a plan saved while opening Study.
  // Navigation never awaits or cancels the daily audio pass.
  useEffect(() => { dailyAudio.current(); }, [pathname]);
  useEffect(() => {
    if (!ownerId) return;
    const sync = () => { void syncSavedArtwork(ownerId); };
    sync();
    const visible = () => { if (document.visibilityState === "visible") sync(); };
    const timer = setInterval(visible, 60000);
    window.addEventListener("online", sync);
    window.addEventListener("huella:device-saved", sync);
    window.addEventListener("huella:artwork-sync", sync);
    document.addEventListener("visibilitychange", visible);
    return () => { clearInterval(timer); window.removeEventListener("online", sync); window.removeEventListener("huella:device-saved", sync); window.removeEventListener("huella:artwork-sync", sync); document.removeEventListener("visibilitychange", visible); };
  }, [ownerId]);

  useEffect(()=>{
    if (!ownerId) return;
    const owner=ownerId;
    let cancelled=false, running=false, lastSync=0;
    async function sync(force=false) {
      if(cancelled||running)return;
      if(navigator.onLine===false)return;
      if(source!=="session")return;
      if(path.current.startsWith("/study/session")||(!force && Date.now()-lastSync<300000))return;
      running=true;
      try {
        // Prepare the launch UI independently; one missing audio file must not block it.
        const shell=prepareAppShell();
        // Prioritise daily media transfers without holding up text/statistics sync.
        void syncDailyAudio(owner, { canPrepare: () => source === "session" });
        const result=await syncLibrary(owner,()=>{},()=>!cancelled&&!path.current.startsWith("/study/session"));
        const app=await shell;
        if(result.phase==="ready"&&app.ready)lastSync=Date.now();
      } catch {
        // Keep the last successful library and retry on the next automatic pass.
      } finally { running=false; }
    }
    const visible=()=>{if(document.visibilityState==="visible")void sync();};
    const online=()=>{void sync(true);};
    const timer=setTimeout(()=>void sync(),1000);
    const interval=setInterval(visible,60000);
    window.addEventListener("online",online);
    window.addEventListener("huella:library-sync",online);
    document.addEventListener("visibilitychange",visible);
    return()=>{cancelled=true;clearTimeout(timer);clearInterval(interval);window.removeEventListener("online",online);window.removeEventListener("huella:library-sync",online);document.removeEventListener("visibilitychange",visible);};
  },[ownerId,source]); // Identity object changes must not restart a long download.
  return null;
}
