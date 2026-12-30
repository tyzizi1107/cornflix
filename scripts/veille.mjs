/** Synchronisation manuelle ou cron : catalogue, mangas et calendrier. */
import { readFileSync } from "node:fs";
import { createLiveJournal } from "./veille-live.mjs";

function loadEnvFiles() {
  for (const file of [".env.local", ".env"]) {
    try {
      for (const line of readFileSync(new URL(`../${file}`, import.meta.url), "utf8").split("\n")) {
        const match = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
        if (!match) continue;
        const value = match[2].replace(/^["']|["']$/g, "");
        if (!process.env[match[1]]) process.env[match[1]] = value;
      }
    } catch {
      // fichier absent
    }
  }
}
loadEnvFiles();

const args = new Map(
  process.argv.slice(2).map((arg) => {
    const [key, value] = arg.replace(/^--/, "").split("=");
    return [key, value ?? "1"];
  }),
);
const MINUTES = Number.parseInt(args.get("minutes") ?? "0", 10);
const TARGET = args.get("target") ?? "all";
const COMPLETE = args.has("complete");
if (COMPLETE && TARGET !== "catalogue") { console.error("--complete est réservé au catalogue."); process.exit(1); }
if (!Number.isFinite(MINUTES) || MINUTES < 0 || !["all","catalogue","mangas","calendar"].includes(TARGET)) {console.error("Arguments de veille invalides.");process.exit(1); }
const BASE = process.env.SITE_URL || `http://127.0.0.1:${process.env.PORT || 3000}`;
const TOKEN = process.env.VEILLE_TOKEN || "";
const API = `${BASE.replace(/\/+$/, "")}/api/administration/veille`;
const LIVE = !args.has("quiet")&&(TARGET==="catalogue"||args.has("live"));

if (!TOKEN) {
  console.error("VEILLE_TOKEN absent de .env.local : ajoute une chaîne secrète, identique à celle du serveur.");
  process.exit(1);
}
const journal=LIVE?createLiveJournal({url:API,token:TOKEN}):null;
if(journal)console.log("[catalogue] Journal en direct activé · étapes, fiches et résultats. Ctrl+C pour arrêter.");

async function runOnce() {
  const startedAt = Date.now();
  try {
    await journal?.start();
    const response = await fetch(API, {
      method: "POST",
      headers: { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json" },
      body: JSON.stringify({target:TARGET}),
      signal: AbortSignal.timeout(290_000),
    });
    const result = await response.json().catch(() => ({}));
    await journal?.flush();
    if(response.status===409&&COMPLETE){
      const delay=Math.max(2000,Math.min(10_000,result.retryAfterMs??5000));
      console.log("[catalogue] Un lot est déjà actif, reprise automatique dès sa fin.");
      return {busy:true,retryAfterMs:delay};
    }
    if (!response.ok) {
      console.error(`[veille] ${response.status} : ${result.error || "échec"}`);
      return false;
    }
    console.log(
      `[veille] ${new Date().toLocaleTimeString("fr-FR")} — `
      + `${result.catalogueSync?.totalVisible ?? 0} fiche(s) du catalogue vérifiée(s), `
      + `${result.mangaWatch?.catalogueAdded ?? 0} manga(s) ajouté(s), ${result.mangaWatch?.newChapters ?? 0} chapitre(s) supplémentaire(s), `
      + `${result.calendar?.total ?? 0} sortie(s) au calendrier, `
      + `${Math.round((Date.now() - startedAt) / 1000)} s`
      + (result.errors?.length ? ` · ${result.errors.join(" · ")}` : ""),
    );
    if(result.catalogueSync){
      const info=result.catalogueSync,coverage=info.coverage;
      console.log(`[catalogue] Lot : +${info.imported??0} fiches · ${info.enriched??0} enrichies · ${info.discovered??0} entrées recensées`);
      if(coverage)console.log(`[catalogue] Miaw : ${coverage.miawImported}/${coverage.miawReference} locales · ${coverage.miawDiscovered} recensées | Anime-Sama : ${coverage.animeSamaImported} locales · ${coverage.animeSamaDiscovered} recensées | ${coverage.overlap} commun(es)`);
    }
    return result;
  } catch (error) {
    console.error(`[veille] serveur injoignable (${BASE}) :`, error instanceof Error ? error.message : error);
    return false;
  } finally {if(!COMPLETE)await journal?.stop();}
}

let initial = await runOnce();
if (COMPLETE) {
  while (initial?.busy || (initial?.catalogueSync && !initial.catalogueSync.complete && !initial.catalogueSync.waiting)) {
    if(initial.busy){
      await new Promise(resolve=>setTimeout(resolve,initial.retryAfterMs));
      initial=await runOnce();
      continue;
    }
    const info=initial.catalogueSync;
    console.log(`[catalogue] ${info.pagesDone}/${info.pagesTotal} parcours complets, ${info.pending} fiches en attente, ${info.unmatched} sans correspondance TMDB.`);
    await new Promise(resolve=>setTimeout(resolve,1500));
    initial=await runOnce();
  }
  if(initial?.catalogueSync?.complete)console.log(`[catalogue] Parcours terminé : ${initial.catalogueSync.totalVisible} fiches locales, ${initial.catalogueSync.unmatched} correspondances TMDB à vérifier.`);
  else {console.log("[catalogue] Import interrompu ou en attente. Relancez la commande pour reprendre sans recommencer.");process.exitCode=1;}
  await journal?.stop();
}
if (!MINUTES && !initial) process.exitCode = 1;
if (MINUTES > 0) {
  console.log(`[veille] nouvelle passe toutes les ${MINUTES} min. Ctrl+C pour arrêter.`);
  while (true) {
    await new Promise(resolve=>setTimeout(resolve,MINUTES*60_000));
    await runOnce();
  }
}
