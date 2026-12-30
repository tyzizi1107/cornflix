import { NextResponse } from "next/server";
import { revalidatePath, revalidateTag } from "next/cache";
import { getSessionUser } from "@/lib/auth";
import { jsonError } from "@/lib/api";
import { serverEnv } from "@/lib/server-env";
import { getDb, COLLECTIONS, KINDS, scopedCollection } from "@/lib/mongodb";
import { refreshMangaWatch } from "@/lib/mangas";
import type { MangaSweepState } from "@/lib/mangas-types";
import { refreshCalendar } from "@/lib/calendar";
import { invalidateCataloguePlan, refreshCatalogue } from "@/lib/catalogue-plan";
import { CatalogueImportBusyError, catalogueImportLockRemaining } from "@/lib/catalogue-import";
import {
  beginSyncProgress,
  failSyncProgress,
  finishSyncProgress,
  getSyncProgress,
  syncEvent,
} from "@/lib/sync-progress";

export const dynamic = "force-dynamic";
export const maxDuration = 300;
// Persiste pendant le hot-reload Next.js, contrairement à un booléen de module.
const runtime=globalThis as typeof globalThis & {__cornflixVeilleRunning?:boolean};
function conflict(retryAfterMs=5000){
  return NextResponse.json({error:"Une synchronisation est déjà en cours.",retryAfterMs},{status:409,headers:{"Cache-Control":"no-store","Retry-After":String(Math.ceil(retryAfterMs/1000))}});
}

async function state() {
  const db = await getDb();
  return scopedCollection<{ _id: string; cursor: number; lastRun?: Date; result?: unknown; mangaSweep?: MangaSweepState | null }>(db, COLLECTIONS.accueil, KINDS.veille);
}

async function canSynchronize(request:Request){
  const token=serverEnv("VEILLE_TOKEN")?.trim();
  const bearer=request.headers.get("authorization")?.replace(/^Bearer\s+/i,"").trim();
  return Boolean(token&&bearer===token)||(await getSessionUser())?.role==="admin";
}

export async function GET(request:Request) {
  if (!await canSynchronize(request)) return jsonError(403, "Accès réservé à l'administration.");
  const journalOnly=new URL(request.url).searchParams.get("journal")==="1";
  const [previous, progress] = await Promise.all([
    journalOnly?Promise.resolve(null):(await state()).findOne({ _id: "catalogue-sync" }).catch(() => null),
    getSyncProgress(),
  ]);
  // Après arrêt/redémarrage, un ancien journal en mémoire ne peut pas
  // empêcher la reprise si le bail MongoDB est réellement expiré.
  const active=Boolean(runtime.__cornflixVeilleRunning);
  const interrupted=!active&&progress?.running&&progress.target==="catalogue"&&await catalogueImportLockRemaining().then(ms=>ms===0).catch(()=>false);
  const visibleProgress=interrupted?{...progress,running:false,step:"Import interrompu · reprise disponible",finishedAt:progress.updatedAt}:progress;
  return NextResponse.json(
    { running: active || Boolean(visibleProgress?.running), previous, progress:journalOnly&&visibleProgress?{running:visibleProgress.running,startedAt:visibleProgress.startedAt,events:visibleProgress.events}:visibleProgress },
    { headers: { "Cache-Control": "no-store" } },
  );
}

export async function POST(request: Request) {
  if (!await canSynchronize(request)) return jsonError(403, "Accès réservé à l'administration.");
  const body = await request.json().catch(() => ({}));
  const target = body.target ?? "all";
  if (!["all", "catalogue", "mangas", "calendar"].includes(target)) return jsonError(400, "Cible invalide.");
  if (body.sweep !== undefined && (target !== "mangas" || !["start", "continue"].includes(body.sweep))) return jsonError(400, "Mode de vérification invalide.");
  if (runtime.__cornflixVeilleRunning) return conflict();
  runtime.__cornflixVeilleRunning = true;
  let started=false;
  async function begin(){
    if(started)return;
    await beginSyncProgress(target);
    started=true;
  }
  try {
    // Ne jamais écraser le journal ni le dernier résultat d'un lot déjà actif.
    if (target==="catalogue"||target==="all"){
      const remaining=await catalogueImportLockRemaining();
      if(remaining>0)return conflict(remaining);
    }else await begin();
    const collection = await state();
    const previous = await collection.findOne({ _id: "catalogue-sync" });
    const errors: string[] = [];
    let catalogueSync: Awaited<ReturnType<typeof refreshCatalogue>> | null = null;
    let mangaWatch: Awaited<ReturnType<typeof refreshMangaWatch>> | null = null;
    let calendar: Awaited<ReturnType<typeof refreshCalendar>> | null = null;
    if (target === "all" || target === "catalogue") {
      try { catalogueSync = await refreshCatalogue(begin); errors.push(...catalogueSync.errors); }
      catch (error) {
        if(error instanceof CatalogueImportBusyError)return conflict(error.retryAfterMs);
        await begin();
        errors.push(`Catalogue : ${error instanceof Error && /TMDB_API_KEY/.test(error.message) ? error.message : "import interrompu, relancez pour reprendre."}`);
      }
    }
    if (target === "all" || target === "mangas") {
      try {
        // Seul le clic explicite sur le bouton mangas lance/reprend une file complète.
        // Les synchronisations classiques (dont le cron) conservent leur lot tournant.
        const existing = previous?.mangaSweep;
        const sweep = body.sweep === "start"
          ? (existing?.pending.length ? existing : null)
          : body.sweep === "continue" ? existing : undefined;
        if (body.sweep === "continue" && !existing) {
          throw new Error("Aucune vérification complète à reprendre.");
        }
        mangaWatch = await refreshMangaWatch(previous?.cursor ?? 0, 24, sweep);
        if (mangaWatch.error) errors.push("Mangas : synchronisation incomplète.");
      } catch {
        errors.push("Mangas Anime-Sama : synchronisation impossible.");
        syncEvent({ source: "mangas", action: "error", title: "Synchronisation interrompue", detail: "La mise à jour des mangas Anime-Sama a échoué." });
      }
    }
    if (target === "all" || target === "calendar") {
      try {
        calendar = await refreshCalendar();
        if (calendar.errors?.length) errors.push(...calendar.errors);
      } catch {
        errors.push("Calendrier : synchronisation impossible.");
        syncEvent({ source: "calendar", action: "error", title: "Synchronisation interrompue", detail: "La mise à jour du calendrier a échoué." });
      }
    }
    const result = { catalogueSync, mangaWatch, calendar, errors };
    await collection.updateOne({ _id: "catalogue-sync" }, { $set: { cursor: mangaWatch?.nextCursor ?? previous?.cursor ?? 0, mangaSweep: mangaWatch?.sweep ?? previous?.mangaSweep ?? null, lastRun: new Date(), result } }, { upsert: true });
    await finishSyncProgress(result);
    return NextResponse.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("[synchronisation]", error instanceof Error ? error.name : "erreur");
    if(started)await failSyncProgress().catch(()=>{});
    return jsonError(500, "Synchronisation impossible.");
  } finally {
    runtime.__cornflixVeilleRunning = false;
    if (started && ["all","catalogue"].includes(target)) {
      invalidateCataloguePlan();
      (await import("@/lib/animes")).clearAnimeCaches();
      revalidateTag("home-data");
      revalidateTag("calendar");
      revalidatePath("/");
      revalidatePath("/catalogue");
    }
  }
}
