import { firstImdbId } from "./introdb-client.mjs";
import { createHash, randomUUID } from "node:crypto";
import type { Db, AnyBulkWriteOperation } from "mongodb";
import { getDb, COLLECTIONS, KINDS, scopedCollection } from "./mongodb";
import { tmdbGet, getTmdbApiKey, imageUrl } from "./tmdb";
import { syncEvent, syncStep } from "./sync-progress";
import { readMiawCataloguePage, readMiawDetailId, readAnimeSamaCards, readCatalogueSitemap, pickTmdbMatch, type SourceEntry, type ImportSource } from "./catalogue-import-parsers.mjs";
import { loadCatalogueExclusions, withCatalogueVisibility, type CatalogueDocument, type CatalogueExclusionSet } from "./catalogue-db";
import { peekDessinAnimeCookies, refreshDessinAnimeClearance } from "./dessinanime-session";

const ROOTS = { miaw: "https://miaw.tv", "anime-sama": "https://anime-sama.tv", dessinanime: "https://dessinanime.cc" } as const;
const DESSINANIME_UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36";
const sourceLabel = (source: ImportSource) => source === "miaw" ? "Miaw" : source === "anime-sama" ? "Anime-Sama" : "DessinAnime";
const sourceSlugField = (source: ImportSource) => source === "miaw" ? "miawSlug" : source === "anime-sama" ? "animeSamaSlug" : "dessinAnimeSlug";
const STATE_ID = "catalogue-import-v1";
const DAY = 86_400_000;
// Compteur communiqué par l'administrateur, pas un nombre de fiches à fabriquer.
const MIAW_REFERENCE = 28_906;
const SITEMAP_REVISION = 2;
const LOCK_MS=90_000;
const SITEMAP_BATCH=1000;
type Job = { key: string; source: ImportSource; kind: "list" | "sitemap" | "fragment"; url: string; page: number; pages?: number; previous?: string; repeats?: number; signatures?: string[]; done?: boolean; warnings?: string; retryAt?: number; sitemapOffset?: number; sitemapSignature?: string; sitemapTotal?: number };
type State = { _id: string; jobs: Job[]; cursor: number; holds: Partial<Record<ImportSource, number>>; finishedAt?: number; lock?: string; lockUntil?: Date; sitemapRevision?: number };
type Inventory = SourceEntry & { _id: string; seenAt: Date; status?: "pending" | "matched" | "unmatched" | "excluded"; retryAt?: Date; catalogueId?: string; attempts?: number };
export type CatalogueCoverage = { miawReference:number; miawDiscovered:number; miawImported:number; miawUnmatched:number; animeSamaDiscovered:number; animeSamaImported:number; animeSamaUnmatched:number; dessinAnimeDiscovered:number; dessinAnimeImported:number; dessinAnimeUnmatched:number; overlap:number };
export type CatalogueImportResult = { totalVisible:number; discovered:number; enriched:number; imported:number; pending:number; unmatched:number; pagesDone:number; pagesTotal:number; complete:boolean; waiting:boolean; errors:string[]; coverage:CatalogueCoverage };
export class CatalogueImportBusyError extends Error {
  constructor(public retryAfterMs:number){super("Un lot du catalogue est déjà en cours. Reprise automatique dès sa fin.");}
}
export async function catalogueImportLockRemaining(){
  const db=await getDb();
  const current=await scopedCollection<State>(db, COLLECTIONS.accueil, KINDS.veille).findOne({_id:STATE_ID},{projection:{lockUntil:1}});
  return Math.max(0,(current?.lockUntil?.getTime()??0)-Date.now());
}

function initialJobs(): Job[] {
  const jobs:Job[]=[];
  for(const source of Object.keys(ROOTS) as ImportSource[]) jobs.push({ key:`${source}:sitemap`,source,kind:"sitemap",url:`${ROOTS[source]}/sitemap.xml`,page:1 });
  // Les pages /catalogue de Miaw sont protégées par un captcha Cloudflare : le sitemap
  // couvre tout le catalogue (mêmes fiches, avec leur dernier slug).
  jobs.push({key:"anime-sama:catalogue",source:"anime-sama",kind:"fragment",url:`${ROOTS["anime-sama"]}/catalogue/fragment.php`,page:1});
  return jobs;
}
function mediaId(mediaType:string,id:number){return `${mediaType}-${id}`;}
function entryKey(entry:SourceEntry){return `${entry.source}:${entry.mediaType}:${entry.slug}`;}

function excludedByAdmin(set: CatalogueExclusionSet, values: { id?: string | null; tmdbId?: number | null; slug?: string | null }): boolean {
  if (values.id && set.ids.includes(values.id)) return true;
  if (values.tmdbId && set.tmdbIds.includes(values.tmdbId)) return true;
  if (values.slug && set.slugs.includes(values.slug)) return true;
  return false;
}

async function inventoryUpsert(db:Db,entries:SourceEntry[]) {
  const collection=scopedCollection<Inventory>(db, COLLECTIONS.catalogue, KINDS.catalogueImport), catalogue=scopedCollection<CatalogueDocument>(db, COLLECTIONS.catalogue, KINDS.anime);
  const exclusions=await loadCatalogueExclusions();
  const accepted=entries.filter(entry=>!excludedByAdmin(exclusions,{id:entry.tmdbId?mediaId(entry.mediaType,entry.tmdbId):null,tmdbId:entry.tmdbId,slug:entry.slug}));
  const unique=new Map<string,SourceEntry>();
  for(const entry of accepted){const key=entryKey(entry),previous=unique.get(key); if(!previous)unique.set(key,entry);else if(entry.sourceActivityAt && (!previous.sourceActivityAt||entry.sourceActivityAt>previous.sourceActivityAt))unique.set(key,{...previous,sourceActivityAt:entry.sourceActivityAt});}
  const now=new Date();let discovered=0,imported=0;
  const all=[...unique.values()];
  for(let offset=0;offset<all.length;offset+=250){
    const batch=all.slice(offset,offset+250);
    const named=batch.filter(entry=>entry.titleKnown || entry.tmdbId);
    if(named.length) await collection.updateMany({_id:{$in:named.map(entryKey)},status:"unmatched",titleKnown:false},{$set:{status:"pending",retryAt:now}});
    const confirmed=batch.filter(entry=>entry.tmdbId);
    if(confirmed.length) await collection.updateMany({_id:{$in:confirmed.map(entryKey)},status:"unmatched",tmdbId:{$exists:false}},{$set:{status:"pending",retryAt:now}});
    const operations:AnyBulkWriteOperation<Inventory>[]=batch.map(entry=>{
      const {title,titleKnown,year,tmdbId,sourceActivityAt,...identity}=entry;
      return {updateOne:{filter:{_id:entryKey(entry)},update:{
        $set:{...identity,seenAt:now,...(titleKnown?{title,titleKnown,year}:{}),...(tmdbId?{tmdbId}:{})},
        $setOnInsert:{...(titleKnown?{}:{title,titleKnown,year}),status:"pending",retryAt:now},
        ...(sourceActivityAt?{$max:{sourceActivityAt}}:{})
      },upsert:true}};
    });
    const result=await collection.bulkWrite(operations,{ordered:false});discovered+=result.upsertedCount;
    // Les identifiants Miaw sont déjà des identifiants TMDB : créer les fiches de base
    // immédiatement, puis enrichir en arrière-plan. Aucun champ éditorial n'est écrasé.
    // Une date de sitemap peut arriver après l'import de la liste paginée.
    const dated=batch.filter(entry=>entry.sourceActivityAt&&!entry.tmdbId);
    if(dated.length) {
      // Ne lancer des écritures de dates que pour les fiches locales existantes.
      const field=sourceSlugField(dated[0].source);
      const existing=await catalogue.find(withCatalogueVisibility({[field]:{$in:dated.map(entry=>entry.slug)},mergedInto:{$exists:false}},exclusions),{projection:{[field]:1,mediaType:1,id:1}}).toArray();
      const dateByKey=new Map(dated.map(entry=>[`${entry.mediaType}:${entry.slug}`,entry.sourceActivityAt!]));
      const writes:AnyBulkWriteOperation<CatalogueDocument>[]=existing.flatMap(doc=>{
        const date=dateByKey.get(`${doc.mediaType}:${doc[field]}`);
        return date?[{updateOne:{filter:{id:doc.id},update:{$max:{sourceActivityAt:date}}}}]:[];
      });
      if(writes.length)await catalogue.bulkWrite(writes,{ordered:false});
    }
    const withTmdb=batch.filter(entry=>entry.tmdbId);
    const blocked=new Set(withTmdb.length?((await collection.find({_id:{$in:withTmdb.map(entryKey)},status:"unmatched"},{projection:{_id:1}}).toArray())).map(row=>String(row._id)):[]);
    const known=withTmdb.filter(entry=>!blocked.has(entryKey(entry)));
    if(known.length){
      const writes:AnyBulkWriteOperation<CatalogueDocument>[]=known.map(entry=>{
        const id=mediaId(entry.mediaType,entry.tmdbId!);
        return {updateOne:{filter:{id},update:{
          $setOnInsert:{id,title:entry.title,tmdbId:entry.tmdbId,mediaType:entry.mediaType,format:entry.mediaType==="movie"?"film":"serie",year:entry.year,createdAt:now,needsTmdbEnrichment:true},
          $addToSet:{sources:entry.source},$set:{[sourceSlugField(entry.source)]:entry.slug},
          ...(entry.sourceActivityAt?{$max:{sourceActivityAt:entry.sourceActivityAt}}:{})
        },upsert:true}};
      });
      const saved=await catalogue.bulkWrite(writes,{ordered:false});
      imported+=saved.upsertedCount;
      for(const index of Object.keys(saved.upsertedIds)){
        const entry=known[Number(index)];
        if(entry)syncEvent({source:"catalogue",action:"add",title:entry.title,detail:`${sourceLabel(entry.source)} · ${entry.mediaType==="movie"?"film":"série"} · TMDB #${entry.tmdbId} · fiche locale créée`});
      }
    }
  }
  return {discovered,imported};
}

class SourceFailure extends Error { constructor(message:string,public status=0,public waitMs=60_000,public challenge=false){super(message);} }
function sourceHeaders(source:ImportSource,accept:string,cookieOverride?:string):Record<string,string>{
  const headers:Record<string,string>={Accept:accept,"User-Agent":source==="dessinanime"?DESSINANIME_UA:"CornFlixCatalogue/1.0 (metadata catalogue)"};
  if(source==="dessinanime"){
    const cookie=cookieOverride||peekDessinAnimeCookies().cf||process.env.DESSINANIME_COOKIE?.trim().replace(/^cookie:\s*/i,"");
    if(cookie)headers.Cookie=cookie;
    headers["Accept-Language"]="fr-FR,fr;q=0.9";
  }
  return headers;
}
function cloudflareChallenge(response:Response){return response.status===403&&response.headers.get("cf-mitigated")==="challenge";}
async function fetchSource(url:string,source:ImportSource,accept:string,cookieOverride?:string){
  return fetch(url,{headers:sourceHeaders(source,accept,cookieOverride),redirect:"manual",cache:"no-store",signal:AbortSignal.timeout(10_000)});
}
async function fetchSourceWithClearance(url:string,source:ImportSource,accept:string){
  const response=await fetchSource(url,source,accept);
  if(source!=="dessinanime"||!cloudflareChallenge(response))return response;
  const clearance=await refreshDessinAnimeClearance();
  if(!clearance)return response;
  return fetchSource(url,source,accept,clearance);
}
async function readSource(url:string,source:ImportSource,accept:string){
  if(new URL(url).origin!==ROOTS[source])throw new SourceFailure("Adresse hors catalogue public.");
  let response:Response;
  try {response=await fetchSourceWithClearance(url,source,accept);}catch{throw new SourceFailure("Source injoignable.");}
  if(response.status>=300 && response.status<400){
    const location=response.headers.get("location");
    if(!location)throw new SourceFailure("Redirection sans destination.",response.status);
    const destination=new URL(location,url);
    if(destination.origin!==ROOTS[source]||destination.href===url)throw new SourceFailure("Redirection hors de la source configurée.",response.status);
    try{response=await fetchSourceWithClearance(destination.href,source,accept);}catch{throw new SourceFailure("Source injoignable.");}
  }
  if(!response.ok){const retry=response.headers.get("retry-after");const retryMs=retry?(Number.isFinite(Number(retry))?Number(retry)*1000:Date.parse(retry)-Date.now()):0;const challenge=cloudflareChallenge(response);throw new SourceFailure(challenge?(source==="dessinanime"?"Protection Cloudflare (captcha) : jeton DessinAnime absent ou expiré (renouvellement impossible).":"Protection Cloudflare (captcha) : pages de liste indisponibles."):`HTTP ${response.status}`,response.status,Math.max(response.status===403||response.status===429?900_000:60_000,Number.isFinite(retryMs)?retryMs:0),challenge);}
  return response.text();
}

type SitemapSnapshot={entries:SourceEntry[];urls:string[];signature:string;expiresAt:number};
const sitemapCache=new Map<string,SitemapSnapshot>();
async function getSitemapSnapshot(job:Job){
  const cached=sitemapCache.get(job.url);
  if(cached&&cached.expiresAt>Date.now())return cached;
  const body=await readSource(job.url,job.source,"application/xml,text/xml");
  const parsed=readCatalogueSitemap(body,job.source,ROOTS[job.source]);
  if(!parsed.valid)throw new SourceFailure("Sitemap non reconnu.");
  const unique=new Map<string,SourceEntry>();
  for(const entry of parsed.entries){
    const key=entryKey(entry),previous=unique.get(key);
    if(!previous||(entry.sourceActivityAt&&(!previous.sourceActivityAt||entry.sourceActivityAt>previous.sourceActivityAt)))unique.set(key,entry);
  }
  const sorted=[...unique.entries()].sort(([a],[b])=>a<b?-1:a>b?1:0);
  const snapshot={entries:sorted.map(([,entry])=>entry),urls:parsed.urls,signature:createHash("sha256").update(sorted.map(([key])=>key).join("\n")).digest("hex"),expiresAt:Date.now()+15*60_000};
  if(sitemapCache.size>=12)sitemapCache.delete(sitemapCache.keys().next().value!);
  sitemapCache.set(job.url,snapshot);
  return snapshot;
}
async function discoverJob(db:Db,state:State,job:Job){
  if(job.kind==="sitemap"){
    let parsed:SitemapSnapshot;
    try{parsed=await getSitemapSnapshot(job);}
    catch(error){if(error instanceof SourceFailure&&error.status===404){job.done=true;job.warnings="Sitemap absent, parcours des listes publiques.";return {discovered:0,imported:0};}throw error;}
    const existing=new Set(state.jobs.map(j=>j.url));
    for(const child of parsed.urls)if(!existing.has(child)){existing.add(child);state.jobs.push({key:`${job.source}:sitemap:${child}`,source:job.source,kind:"sitemap",url:child,page:1});}
    // Un lot ne doit jamais monopoliser l'import de dizaines de milliers de titres.
    // Si l'ordre ou la taille du sitemap change après un redémarrage, repartir
    // de sa première entrée est sûr : les écritures sont idempotentes.
    const offset=job.sitemapSignature===parsed.signature?job.sitemapOffset??0:0;
    const next=Math.min(offset+SITEMAP_BATCH,parsed.entries.length);
    const result=await inventoryUpsert(db,parsed.entries.slice(offset,next));
    job.sitemapSignature=parsed.signature;job.sitemapOffset=next;job.sitemapTotal=parsed.entries.length;job.done=next>=parsed.entries.length;
    if(job.done)sitemapCache.delete(job.url);
    return result;
  }
  let entries:SourceEntry[]=[];
  if(job.kind==="fragment"){
    // Chaque visite avale jusqu'à 8 pages du catalogue Anime-Sama.
    const collected=new Map<string,SourceEntry>();
    for(let step=0;step<8;step++){
      const url=new URL(job.url);url.searchParams.set("page",String(job.page));
      const text=await readSource(url.href,job.source,"application/json");
      let body:{liste?:string;total?:number};try{body=JSON.parse(text);}catch{throw new SourceFailure("Réponse catalogue non reconnue.");}
      if(typeof body.liste!=="string")throw new SourceFailure("Le catalogue ne contient pas de liste.");
      const parsed=readAnimeSamaCards(body.liste);
      for(const entry of parsed.entries) collected.set(entryKey(entry),entry);
      if(!parsed.count){if(Number(body.total)===0&&job.page===1){job.done=true;break;}throw new SourceFailure("Page vide inattendue, reprise ultérieure.");}
      if(job.page===1 && Number.isFinite(Number(body.total)))job.pages=Math.max(1,Math.ceil(Number(body.total)/parsed.count));
      if(job.pages && job.page>=job.pages){job.done=true;break;}
      job.page++;
    }
    entries=[...collected.values()];
  }else{
    const url=new URL(job.url);url.searchParams.set("page",String(job.page));
    const text=await readSource(url.href,job.source,"text/html");
    entries=readMiawCataloguePage(text);
    if(!entries.length){
      if(job.page>1 && /(?:aucun(?:e)? (?:film|série|animé|résultat)|no results)/i.test(text)){job.done=true;return {discovered:0,imported:0};}
      throw new SourceFailure("Aucune fiche reconnue dans la réponse Miaw.");
    }
    const signature=entries.map(entry=>entryKey(entry)).sort().join("|");
    const signatures=job.signatures??[];
    job.repeats=signatures.includes(signature)?(job.repeats??0)+1:0;job.previous=signature;
    job.signatures=[...signatures,signature].slice(-12);
    if(job.repeats>=2){job.done=true;job.warnings="Fin détectée par répétition des pages.";}
    else if(job.page>=2000){job.warnings="Limite de sécurité atteinte : couverture à vérifier.";job.done=true;}
    else job.page++;
  }
  const result=await inventoryUpsert(db,entries);
  return result;
}

type RawDetails={id:number;name?:string;title?:string;original_name?:string;original_title?:string;overview?:string;poster_path?:string|null;backdrop_path?:string|null;genres?:{name:string}[];first_air_date?:string;release_date?:string;vote_average?:number;popularity?:number;status?:string;number_of_seasons?:number;credits?:{cast?:{id:number;name:string;character?:string;profile_path?:string|null}[]};imdb_id?:string|null;external_ids?:{imdb_id?:string|null};alternative_titles?:{titles?:{title:string}[];results?:{title:string}[]}};
const canonicalLocks=new Map<string,Promise<void>>();
async function lockCanonical(id:string){
  const previous=canonicalLocks.get(id)??Promise.resolve();let release!:()=>void;
  const next=previous.then(()=>new Promise<void>(resolve=>{release=resolve;}));canonicalLocks.set(id,next);
  await previous; // next's executor has been enqueued first.
  return ()=>{release();if(canonicalLocks.get(id)===next)canonicalLocks.delete(id);};
}
async function enrichEntry(db:Db,row:Inventory){
  const inventory=scopedCollection<Inventory>(db, COLLECTIONS.catalogue, KINDS.catalogueImport),catalogue=scopedCollection<CatalogueDocument>(db, COLLECTIONS.catalogue, KINDS.anime);
  const exclusions=await loadCatalogueExclusions();
  if(excludedByAdmin(exclusions,{id:row.tmdbId?mediaId(row.mediaType,row.tmdbId):null,tmdbId:row.tmdbId,slug:row.slug})){
    await inventory.updateOne({_id:row._id},{$set:{status:"excluded",retryAt:new Date(Date.now()+365*DAY)}});
    return {enriched:0,imported:0,matched:false,skipped:true};
  }
  let tmdbId=row.tmdbId;
  if(!tmdbId){
    // Une correspondance déjà enregistrée par un autre passage est réutilisée.
    if(row.tmdbId||row.source!=="miaw"||!row.titleKnown){
      const known=await catalogue.findOne(withCatalogueVisibility({[sourceSlugField(row.source)]:row.slug,mediaType:row.mediaType,tmdbId:{$gt:0},mergedInto:{$exists:false}},exclusions),{projection:{tmdbId:1}});
      tmdbId=known?.tmdbId??undefined;
    }
    if(!tmdbId && row.source==="miaw"){
      // Le sitemap donne le slug, pas le TMDB ID. Lire uniquement l'identifiant
      // explicite de la fiche publique, sans confondre les recommandations.
      const path=row.mediaType==="movie"?"film":"series";
      try{const html=await readSource(`${ROOTS.miaw}/${path}/${encodeURIComponent(row.slug)}`,"miaw","text/html");
        tmdbId=readMiawDetailId(html,row.mediaType)??undefined;
      }catch{/* Fiche Miaw inaccessible (captcha) : correspondance TMDB par titre. */}
      // La fiche catalogue est créée juste après par l'enrichissement TMDB.
    }
    if(!tmdbId){const data=await tmdbGet<{results:unknown[]}>(`/search/${row.mediaType}`,{query:row.title,language:"fr-FR",include_adult:false,...(row.year?{[row.mediaType==="movie"?"year":"first_air_date_year"]:row.year}:{})});tmdbId=pickTmdbMatch(row,data.results)??undefined;}
  }
  if(!tmdbId){await inventory.updateOne({_id:row._id},{$set:{status:"unmatched",retryAt:new Date(Date.now()+7*DAY)},$inc:{attempts:1}});return {enriched:0,imported:0,matched:false};}
  const id=mediaId(row.mediaType,tmdbId);
  if(excludedByAdmin(exclusions,{id,tmdbId})){
    await inventory.updateOne({_id:row._id},{$set:{status:"excluded",retryAt:new Date(Date.now()+365*DAY)}});
    return {enriched:0,imported:0,matched:false,skipped:true};
  }
  const unlock=await lockCanonical(id);
  try {
  const known=await catalogue.findOne({id},{projection:{tmdbEnrichedAt:1,needsTmdbEnrichment:1,title:1,adminRemoved:1,imdbId:1}});
  if(known?.adminRemoved){
    await inventory.updateOne({_id:row._id},{$set:{status:"excluded",retryAt:new Date(Date.now()+365*DAY)}});
    return {enriched:0,imported:0,matched:false,skipped:true};
  }
  const now=new Date();let enriched=0,imported=0,actualTitle=known?.title??row.title;
  const sourceSet={[sourceSlugField(row.source)]:row.slug,mediaType:row.mediaType};
  if(!known?.tmdbEnrichedAt||known.needsTmdbEnrichment||now.getTime()-new Date(known.tmdbEnrichedAt).getTime()>30*DAY){
    const raw=await tmdbGet<RawDetails>(`/${row.mediaType}/${tmdbId}`,{language:"fr-FR",append_to_response:"credits,alternative_titles,external_ids"},DAY);
    if(raw.id!==tmdbId || !(raw.title||raw.name))throw new Error("Fiche TMDB non reconnue.");
    actualTitle=raw.title||raw.name!;
    const date=raw.release_date||raw.first_air_date||null;
    const synonyms=[...new Set([row.title,...(raw.alternative_titles?.titles??raw.alternative_titles?.results??[]).map(t=>t.title)].filter(Boolean))].slice(0,100);
    const result=await catalogue.updateOne({id},{$setOnInsert:{id,createdAt:now},$set:{
      ...sourceSet,tmdbId,tmdbMatch:true,title:raw.title||raw.name!,originalTitle:raw.original_title||raw.original_name||null,
      synopsis:raw.overview||"",genres:(raw.genres??[]).map(g=>g.name).filter(Boolean),affiche:imageUrl(raw.poster_path),banniere:imageUrl(raw.backdrop_path,"w1280"),
      year:date?Number(date.slice(0,4)):row.year,startDate:date,tmdbRating:raw.vote_average??null,popularite:raw.popularity??0,status:raw.status??null,
      tmdbSeasonsCount:raw.number_of_seasons??null,format:row.mediaType==="movie"?"film":"serie",cast:(raw.credits?.cast??[]).filter(c=>c.id&&c.name).map(c=>({id:c.id,name:c.name,role:c.character??null,photo:imageUrl(c.profile_path,"w185")})),
      tmdbEnrichedAt:now,needsTmdbEnrichment:false,imdbId:firstImdbId(raw.external_ids?.imdb_id,raw.imdb_id,known?.imdbId)},$addToSet:{sources:row.source,synonyms:{$each:synonyms}},...(row.sourceActivityAt?{$max:{sourceActivityAt:row.sourceActivityAt}}:{})},{upsert:true});
    enriched=1;imported=result.upsertedCount;
    if(imported)syncEvent({source:"catalogue",action:"add",title:actualTitle,detail:`${sourceLabel(row.source)} · TMDB #${tmdbId} · fiche locale créée`});
  }else{
    await catalogue.updateOne({id},{$set:sourceSet,$addToSet:{sources:row.source,synonyms:row.title},...(row.sourceActivityAt?{$max:{sourceActivityAt:row.sourceActivityAt}}:{})});
  }
  await inventory.updateOne({_id:row._id},{$set:{tmdbId,catalogueId:id,status:"matched",retryAt:new Date(Date.now()+30*DAY)},$inc:{attempts:1}});
  return {enriched,imported,matched:true,tmdbId,title:actualTitle};
  } finally {unlock();}
}

/** Découverte ciblée des nouvelles œuvres visibles sur l'accueil. Les fiches
 * Miaw avec ID TMDB sont créées immédiatement ; les autres passent par la
 * correspondance exacte existante, sans relancer l'import massif. */
export async function importRecentVideoMetadata(entries: SourceEntry[]) {
  if (!entries.length) return;
  const db = await getDb();
  // inventoryUpsert applique les dates par fournisseur : ne pas mélanger les lots.
  for (const source of [...new Set(entries.map(entry => entry.source))]) {
    await inventoryUpsert(db, entries.filter(entry => entry.source === source));
  }
  const inventory = scopedCollection<Inventory>(db, COLLECTIONS.catalogue, KINDS.catalogueImport);
  const ids = entries.map(entryKey);
  let processed = 0;
  // Traiter toutes les fiches du lot par paquets de 4, jusqu'à épuisement.
  while (processed < entries.length) {
    const rows = await inventory.find({
      _id: { $in: ids }, status: { $in: ["pending", "unmatched"] },
      retryAt: { $lte: new Date() },
    }).limit(4).toArray();
    if (!rows.length) break;
    processed += rows.length;
    await Promise.allSettled(rows.map(async row => {
      try { await enrichEntry(db, row); }
      catch { await inventory.updateOne({ _id: row._id }, { $set: { retryAt: new Date(Date.now() + 10 * 60_000) } }); }
    }));
  }
}

export async function runCatalogueImport(budgetMs=55_000,onAcquired?:()=>Promise<void>):Promise<CatalogueImportResult>{
  getTmdbApiKey(); // Échec explicite avant toute découverte si la clé manque.
  const db=await getDb(), states=scopedCollection<State>(db, COLLECTIONS.accueil, KINDS.veille), inventory=scopedCollection<Inventory>(db, COLLECTIONS.catalogue, KINDS.catalogueImport);
  const owner=randomUUID(), now=Date.now(), deadline=now+budgetMs;
  await states.updateOne({_id:STATE_ID},{$setOnInsert:{jobs:initialJobs(),cursor:0,holds:{},sitemapRevision:SITEMAP_REVISION}},{upsert:true});
  const state=await states.findOneAndUpdate({_id:STATE_ID,$or:[{lockUntil:{$lte:new Date(now)}},{lockUntil:{$exists:false}}]},{$set:{lock:owner,lockUntil:new Date(now+LOCK_MS)}},{returnDocument:"after"});
  if(!state)throw new CatalogueImportBusyError(await catalogueImportLockRemaining());
  let discovered=0,imported=0,enriched=0;const errors:string[]=[];
  async function renew(){
    const result=await states.updateOne({_id:STATE_ID,lock:owner,lockUntil:{$gt:new Date()}},{$set:{lockUntil:new Date(Date.now()+LOCK_MS)}});
    if(!result.matchedCount)throw new Error("Verrou catalogue expiré ; reprise nécessaire.");
  }
  try{
    await onAcquired?.();
    const catalogue=scopedCollection(db, COLLECTIONS.catalogue, KINDS.anime);
    await Promise.all([
      catalogue.createIndex({id:1},{name:"catalogue_import_id",unique:true,partialFilterExpression:{kind:"anime",id:{$type:"string"}}}).catch(()=>undefined),
      catalogue.createIndex({miawSlug:1},{name:"catalogue_miaw_slug",partialFilterExpression:{kind:"anime"}}).catch(()=>undefined),
      catalogue.createIndex({animeSamaSlug:1},{name:"catalogue_animesama_slug",partialFilterExpression:{kind:"anime"}}).catch(()=>undefined),
      catalogue.createIndex({dessinAnimeSlug:1},{name:"catalogue_dessinanime_slug",partialFilterExpression:{kind:"anime"}}).catch(()=>undefined),
      inventory.createIndex({retryAt:1},{name:"catalogue_import_retry",partialFilterExpression:{kind:"catalogueImport"}}).catch(()=>undefined),
    ]);
    // Rejouer uniquement les sitemaps Miaw anciennement analysés sans /film/.
    // Le reste de l'inventaire et les curseurs de pagination sont conservés.
    if(state.sitemapRevision!==SITEMAP_REVISION){
      for(const job of state.jobs)if(job.source==="miaw"&&job.kind==="sitemap"){job.done=false;job.retryAt=0;job.warnings=undefined;}
      await inventory.updateMany({source:"miaw",status:"unmatched",tmdbId:{$exists:false}},{$set:{status:"pending",retryAt:new Date()}});
      state.finishedAt=undefined;state.sitemapRevision=SITEMAP_REVISION;
      const sitemapIndex=state.jobs.findIndex(job=>job.source==="miaw"&&job.kind==="sitemap");
      if(sitemapIndex>=0)state.cursor=sitemapIndex;
    }
    if(state.finishedAt && now-state.finishedAt>DAY){state.jobs=initialJobs();state.cursor=0;state.holds={};state.finishedAt=undefined;}
    const dessinAnimeSitemap=`${ROOTS.dessinanime}/sitemap.xml`;
    if(!state.jobs.some(job=>job.source==="dessinanime"&&job.kind==="sitemap"&&job.url===dessinAnimeSitemap)){
      state.jobs.push({key:"dessinanime:sitemap",source:"dessinanime",kind:"sitemap",url:dessinAnimeSitemap,page:1});
      state.cursor=state.jobs.length-1;state.finishedAt=undefined;
    }
    // Découverte et enrichissement avancent à chaque passage, même pour un catalogue très volumineux.
    const discoveryDeadline=now+Math.floor(budgetMs*0.18);
    while(Date.now()<discoveryDeadline){
      await renew();
      const index=Array.from({length:state.jobs.length},(_,i)=>(state.cursor+i)%state.jobs.length).find(i=>{const job=state.jobs[i];return !job.done&&(job.retryAt??0)<=Date.now()&&(state.holds[job.source]??0)<=Date.now();});
      if(index===undefined)break;
      const job=state.jobs[index];state.cursor=(index+1)%state.jobs.length;
      const routeLabel=job.kind==="list"?`${new URL(job.url).pathname} · tri ${new URL(job.url).searchParams.get("sort")??"défaut"}`:"";
      syncStep("catalogue",`${job.source} : ${job.kind==="sitemap"?`sitemap ${job.sitemapOffset??0}/${job.sitemapTotal??"?"}`:`page ${job.page} ${routeLabel}`} — inventaire public`);
      try{const draft={...job,signatures:job.signatures?.slice()};const counts=await discoverJob(db,state,draft);Object.assign(job,draft);discovered+=counts.discovered;imported+=counts.imported;job.retryAt=0;syncEvent({source:"catalogue",action:"info",detail:`${job.source} : ${counts.discovered} entrée(s) découverte(s), ${counts.imported} fiche(s) locale(s) créée(s).${job.kind==="sitemap"?` Sitemap : ${job.sitemapOffset??0}/${job.sitemapTotal??0}.`:""}`});}
      catch(error){
        const failure=error instanceof SourceFailure?error:new SourceFailure("Lecture ou enregistrement incomplet.");
        // Miaw derrière Cloudflare : le sitemap couvre tout le catalogue, les pages de liste peuvent être ignorées.
        if(failure.challenge && job.source==="miaw" && job.kind==="list"){
          job.done=true;job.warnings="Pages de liste bloquées par Cloudflare : sitemap utilisé.";
          syncEvent({source:"catalogue",action:"info",detail:`Miaw · ${new URL(job.url).pathname} : liste protégée par captcha, sitemap utilisé.`});
        }else{
          job.retryAt=Date.now()+failure.waitMs;if(failure.status===403||failure.status===429)state.holds[job.source]=job.retryAt;const message=`${job.source} : ${failure.message}`;if(!errors.includes(message))errors.push(message);syncEvent({source:"catalogue",action:"warning",detail:message});
        }
      }
      await states.updateOne({_id:STATE_ID,lock:owner},{$set:{jobs:state.jobs,cursor:state.cursor,holds:state.holds,sitemapRevision:state.sitemapRevision}});
      await new Promise(resolve=>setTimeout(resolve,300));
    }
    let tmdbPaused=false;
    let processed=0;
    if(Date.now()<deadline-8_000)syncStep("catalogue","Enrichissement TMDB — vérification des fiches locales");
    while(Date.now()<deadline-8_000&&!tmdbPaused){
      await renew();
      const held=(state.holds.miaw??0)>Date.now();
      const rows=await inventory.find({retryAt:{$lte:new Date()},...(held?{$or:[{source:"anime-sama"},{source:"dessinanime"},{tmdbId:{$gt:0}}]}:{})}).sort({retryAt:1,_id:1}).limit(24).toArray();
      if(!rows.length)break;
      await Promise.all(rows.map(async row=>{
        const source=sourceLabel(row.source);
        const type=row.mediaType==="movie"?"film":"série";
        syncEvent({source:"catalogue",action:"info",title:row.title,detail:`${source} · ${type} · ${row.tmdbId?`TMDB #${row.tmdbId} — récupération des métadonnées`:"recherche de la correspondance TMDB"}…`});
        try{
          const counts=await enrichEntry(db,row);if((counts as {skipped?:boolean}).skipped)return;enriched+=counts.enriched;imported+=counts.imported;
          if(!counts.matched)syncEvent({source:"catalogue",action:"warning",title:row.title,detail:`${source} · aucune correspondance TMDB certaine, à vérifier`});
          else if(counts.enriched)syncEvent({source:"catalogue",action:"update",title:counts.title,detail:`${source} · TMDB #${counts.tmdbId} · métadonnées, visuels et distribution vérifiés et enregistrés`});
          else syncEvent({source:"catalogue",action:"info",title:counts.title,detail:`${source} · TMDB #${counts.tmdbId} · fiche déjà à jour`});
        }
        catch(error){
          if(error instanceof SourceFailure){
            const retryAt=Date.now()+error.waitMs;
            if(error.status===403||error.status===429)state.holds[row.source]=retryAt;
            const message=`${row.source} : ${error.message}`;if(!errors.includes(message))errors.push(message);
            syncEvent({source:"catalogue",action:"warning",title:row.title,detail:`${message} — nouvelle tentative programmée`});
            await inventory.updateOne({_id:row._id},{$set:{retryAt:new Date(retryAt)},$inc:{attempts:1}});
            return;
          }
          const status=(error as {status?:number})?.status;
          if(status===404){
            await inventory.updateOne({_id:row._id},{$set:{status:"unmatched"},$unset:{retryAt:""},$inc:{attempts:1}});
            const placeholder=row.tmdbId?mediaId(row.mediaType,row.tmdbId):null;
            if(placeholder)await catalogue.deleteOne({id:placeholder,needsTmdbEnrichment:true,tmdbEnrichedAt:{$exists:false},sources:{$eq:[row.source]}}).catch(()=>undefined);
            syncEvent({source:"catalogue",action:"info",title:row.title,detail:`${source} · TMDB introuvable (HTTP 404) — fiche classée sans correspondance`});
            return;
          }
          const pause=status===429||status===401||status===403;if(pause)tmdbPaused=true;const message=status?`TMDB : HTTP ${status}.`:`TMDB : fiche momentanément indisponible.`;if(!errors.includes(message))errors.push(message);syncEvent({source:"catalogue",action:"warning",title:row.title,detail:`${source} · ${message} — à retenter`});await inventory.updateOne({_id:row._id},{$set:{retryAt:new Date(Date.now()+(pause?900_000:120_000))},$inc:{attempts:1}});}
      }));
      processed+=rows.length;
      syncEvent({source:"catalogue",action:"info",detail:`Lot en cours : ${processed} fiche(s) traitée(s) · ${enriched} enrichie(s) · ${imported} ajoutée(s).`});
      // Limiter la cadence des requêtes vers les sources et TMDB.
      await new Promise(resolve=>setTimeout(resolve,120));
    }
    const active=withCatalogueVisibility({mergedInto:{$exists:false}},await loadCatalogueExclusions());
    const miaw={$or:[{sources:"miaw"},{miawSlug:{$type:"string",$ne:""}}]};
    const animeSama={$or:[{sources:"anime-sama"},{animeSamaSlug:{$type:"string",$ne:""}}]};
    const dessinAnime={$or:[{sources:"dessinanime"},{dessinAnimeSlug:{$type:"string",$ne:""}}]};
    const [totalVisible,pending,unmatched,due,miawDiscovered,animeSamaDiscovered,dessinAnimeDiscovered,miawImported,animeSamaImported,dessinAnimeImported,miawUnmatched,animeSamaUnmatched,dessinAnimeUnmatched,overlap]=await Promise.all([
      catalogue.countDocuments(active),inventory.countDocuments({status:"pending"}),inventory.countDocuments({status:"unmatched"}),
      inventory.countDocuments({retryAt:{$lte:new Date()},...((state.holds.miaw??0)>Date.now()?{$or:[{source:"anime-sama"},{source:"dessinanime"},{tmdbId:{$gt:0}}]}:{})}),
      inventory.countDocuments({source:"miaw"}),inventory.countDocuments({source:"anime-sama"}),inventory.countDocuments({source:"dessinanime"}),
      catalogue.countDocuments({...active,...miaw}),catalogue.countDocuments({...active,...animeSama}),catalogue.countDocuments({...active,...dessinAnime}),
      inventory.countDocuments({source:"miaw",status:"unmatched"}),inventory.countDocuments({source:"anime-sama",status:"unmatched"}),inventory.countDocuments({source:"dessinanime",status:"unmatched"}),
      catalogue.countDocuments({...active,$and:[miaw,animeSama]})
    ]);
    const pagesDone=state.jobs.filter(job=>job.done).length;
    // Une fiche dont la nouvelle tentative TMDB est différée ne bloque pas la fin du parcours.
    const sourceHeld=(state.holds.miaw??0)>Date.now();
    const complete=pagesDone===state.jobs.length&&due===0&&!sourceHeld;
    if(state.jobs.some(job=>job.warnings?.includes("Limite de sécurité")))errors.push("Couverture incomplète : limite de sécurité de pagination atteinte.");
    if(pagesDone===state.jobs.length&&miawDiscovered<MIAW_REFERENCE)errors.push(`Couverture Miaw incomplète : ${miawDiscovered} entrées recensées sur les ${MIAW_REFERENCE} constatées.`);
    if(complete&&!state.finishedAt)state.finishedAt=Date.now();
    const runnable=state.jobs.some(job=>!job.done&&(job.retryAt??0)<=Date.now()&&(state.holds[job.source]??0)<=Date.now());
    return {totalVisible,discovered,enriched,imported,pending,unmatched,pagesDone,pagesTotal:state.jobs.length,complete,waiting:!complete&&!runnable&&(!due||tmdbPaused),coverage:{miawReference:MIAW_REFERENCE,miawDiscovered,miawImported,miawUnmatched,animeSamaDiscovered,animeSamaImported,animeSamaUnmatched,dessinAnimeDiscovered,dessinAnimeImported,dessinAnimeUnmatched,overlap},errors};
  }finally{
    await states.updateOne({_id:STATE_ID,lock:owner},{$set:{jobs:state.jobs,cursor:state.cursor,holds:state.holds,finishedAt:state.finishedAt??null,sitemapRevision:state.sitemapRevision},$unset:{lock:"",lockUntil:""}});
  }
}
