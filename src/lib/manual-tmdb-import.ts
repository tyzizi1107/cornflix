import { firstImdbId } from "./introdb-client.mjs";
import { rateLimit } from "./rate-limit";
import { classifyMediaType, detailHref, type PublicMediaKind } from "./anime-types";
import { catalogueCollection, loadCatalogueExclusions, restoreCatalogueEntry, withCatalogueVisibility, type CatalogueDocument } from "./catalogue-db";
import { contentRequests } from "./content-requests";
import { hasPlayableVideoStream } from "./stream-check";
import { imageUrl, tmdbGet, type MediaType } from "./tmdb";

export type ManualTmdbResult = { id: string; tmdbId: number; type: PublicMediaKind; titre: string; date: string; affiche: string | null; synopsis: string; added: boolean; href: string };
export type ManualTmdbEnrichment = { tmdbId: number; titre: string; date: string; affiche: string | null; banniere: string | null; logo: string | null; synopsis: string; genres: string[]; autresNoms: string[] };
type TmdbTitle = { id: number; title?: string; name?: string; original_title?: string; original_name?: string; first_air_date?: string; release_date?: string; genre_ids?: number[]; genres?: {id:number;name:string}[]; poster_path?: string|null; backdrop_path?:string|null; overview?:string; vote_average?:number; popularity?:number; status?:string; number_of_seasons?:number; imdb_id?:string|null;external_ids?:{imdb_id?:string|null}; credits?:{cast?:{id:number;name:string;character?:string;profile_path?:string|null}[]}; alternative_titles?:{titles?:{title:string}[];results?:{title:string}[]}; images?:{logos?:{file_path:string;iso_639_1?:string|null}[]}; };
const TEXT_TTL = 10*60_000;
const ADMIN_IMPORT_LIMIT = 10;
const ADMIN_IMPORT_WINDOW_MS = 10*60_000;

/** Limite les imports TMDB lancés par un administrateur. */
export function reserveManualImport(adminId: string): { ok: true; retryAfter?: undefined } | { ok: false; retryAfter: number } {
  return rateLimit(`admin-tmdb-import:${adminId}`, ADMIN_IMPORT_LIMIT, ADMIN_IMPORT_WINDOW_MS);
}
export const manualMediaType = (kind:PublicMediaKind):MediaType => kind === "film" ? "movie" : "tv";
export const validManualKind = (value:unknown):value is PublicMediaKind => value === "film" || value === "serie" || value === "anime";
export function parseManualTmdbId(value:unknown,kind:PublicMediaKind):{id:number;mediaType:MediaType}|null {
  const raw=String(value??"").trim();
  if(/^[1-9]\d{0,8}$/.test(raw))return {id:Number(raw),mediaType:manualMediaType(kind)};
  try {
    const url=new URL(raw);
    if(!['https:','http:'].includes(url.protocol)||!['www.themoviedb.org','themoviedb.org'].includes(url.hostname)||url.username||url.password)return null;
    const match=/^\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?(movie|tv)\/([1-9]\d{0,8})(?:-[^/]+)?\/?$/i.exec(url.pathname);
    if(match)return {id:Number(match[2]),mediaType:match[1].toLowerCase() as MediaType};
  }catch{}
  return null;
}
function mediaKind(item:TmdbTitle,mediaType:MediaType){
  const genres=(item.genres??[]).map(g=>g.name);
  if((item.genre_ids??[]).includes(16)||(item.genres??[]).some(g=>g.id===16))genres.push("Animation");
  return classifyMediaType(mediaType,genres);
}
function titleOf(item:TmdbTitle){return item.title?.trim()||item.name?.trim()||item.original_title?.trim()||item.original_name?.trim()||"";}
function preview(item:TmdbTitle,mediaType:MediaType,added=false):ManualTmdbResult{
  const id=`${mediaType}-${item.id}`, type=mediaKind(item,mediaType);
  return {id,tmdbId:item.id,type,titre:titleOf(item),date:item.release_date||item.first_air_date||"",affiche:imageUrl(item.poster_path),synopsis:item.overview??"",added,href:detailHref(id,type)};
}
async function details(mediaType:MediaType,id:number){
  const raw=await tmdbGet<TmdbTitle>(`/${mediaType}/${id}`,{language:"fr-FR",append_to_response:"credits,alternative_titles,external_ids"},TEXT_TTL);
  if(raw.id!==id||!titleOf(raw))throw Object.assign(new Error("Fiche TMDB introuvable."),{status:404});
  return raw;
}
export async function searchManualTmdb(kind:PublicMediaKind,query:string,mode:"title"|"id",page:number){
  let results:ManualTmdbResult[];let pages=1;
  if(mode==="id"){
    const parsed=parseManualTmdbId(query,kind);
    if(!parsed)throw Object.assign(new Error("Saisissez un identifiant TMDB ou un lien themoviedb.org valide."),{status:400});
    const raw=await details(parsed.mediaType,parsed.id);
    results=[preview(raw,parsed.mediaType)];
  }else{
    const mediaType=manualMediaType(kind);
    const data=await tmdbGet<{results:TmdbTitle[];total_pages:number}>(`/search/${mediaType}`,{query,language:"fr-FR",include_adult:false,page},TEXT_TTL);
    results=(data.results??[]).filter(item=>Number.isSafeInteger(item.id)&&item.id>0&&titleOf(item)).map(item=>preview(item,mediaType)).filter(item=>item.type===kind);
    pages=Math.max(1,Math.min(500,Number(data.total_pages)||1));
  }
  if(results.length){
    const docs=await (await catalogueCollection()).find(withCatalogueVisibility({id:{$in:results.map(item=>item.id)},mergedInto:{$exists:false}},await loadCatalogueExclusions()),{projection:{id:1}}).toArray();
    const known=new Set(docs.map(doc=>doc.id));results=results.map(item=>({...item,added:known.has(item.id)}));
  }
  return {items:results,page:mode==="id"?1:page,pages};
}
async function enrichmentDetails(mediaType:MediaType,id:number){
  const raw=await tmdbGet<TmdbTitle>(`/${mediaType}/${id}`,{language:"fr-FR",append_to_response:"alternative_titles,images",include_image_language:"fr,en,null"},TEXT_TTL);
  if(raw.id!==id||!titleOf(raw))throw Object.assign(new Error("Fiche TMDB introuvable."),{status:404});
  const logos=(raw.images?.logos??[]).filter(logo=>!logo.file_path.endsWith(".svg"));
  const logo=logos.find(item=>item.iso_639_1==="fr")??logos.find(item=>item.iso_639_1==="en")??logos[0]??null;
  return {
    tmdbId:raw.id,
    titre:titleOf(raw),
    date:raw.release_date||raw.first_air_date||"",
    affiche:imageUrl(raw.poster_path),
    banniere:imageUrl(raw.backdrop_path,"w1280"),
    logo:logo?imageUrl(logo.file_path):null,
    synopsis:raw.overview??"",
    genres:(raw.genres??[]).map(genre=>genre.name).filter(Boolean),
    autresNoms:[...new Set((raw.alternative_titles?.titles??raw.alternative_titles?.results??[]).map(item=>item.title).filter(Boolean))].slice(0,100),
  } satisfies ManualTmdbEnrichment;
}
/** Complète une fiche depuis TMDB : identifiant/lien reconnu ou meilleur résultat par titre. */
export async function enrichManualTmdb(kind:PublicMediaKind,query:string,mode:"title"|"id"){
  if(mode==="id"){
    const parsed=parseManualTmdbId(query,kind);
    if(!parsed)throw Object.assign(new Error("Saisissez un identifiant TMDB ou un lien themoviedb.org valide."),{status:400});
    return enrichmentDetails(parsed.mediaType,parsed.id);
  }
  const mediaType=manualMediaType(kind);
  const data=await tmdbGet<{results:TmdbTitle[]}>(`/search/${mediaType}`,{query,language:"fr-FR",include_adult:false,page:1},TEXT_TTL);
  const best=(data.results??[]).find(item=>Number.isSafeInteger(item.id)&&item.id>0&&titleOf(item));
  if(!best)throw Object.assign(new Error("Aucune correspondance TMDB pour ce titre."),{status:404});
  return enrichmentDetails(mediaType,best.id);
}
export async function importManualTmdb(kind:PublicMediaKind,tmdbId:number){
  const mediaType=manualMediaType(kind), raw=await details(mediaType,tmdbId), item=preview(raw,mediaType);
  // Film/TV sont les espaces TMDB ; anime/serie sont déterminés par le genre Animation.
  if(item.type!==kind)throw Object.assign(new Error(`Cette fiche TMDB est de type ${item.type === "anime"?"anime":item.type === "serie"?"série":"film"}. Recherchez à nouveau la fiche.`),{status:400});
  const catalogue=await catalogueCollection(), now=new Date();
  const playable=await hasPlayableVideoStream({id:item.id,mediaType});
  if(!playable){
    const reason="Aucun flux vidéo disponible pour cette fiche : elle n’a pas été ajoutée.";
    try{
      const escaped=item.titre.replace(/[.*+?^${}()|[\]\\]/g,"\\$&");
      const requests=contentRequests();
      await (await requests).updateMany(
        {status:{$in:["pending","accepted"]},$or:[{tmdbId,tmdbMediaType:mediaType},{title:new RegExp(`^${escaped}$`,"i")}]},
        {$set:{status:"rejected",adminNote:reason,updatedAt:now,handledAt:now}},
      ).catch(()=>undefined);
    }catch{/* Le refus des demandes liées ne doit pas masquer l'erreur d'ajout. */}
    throw Object.assign(new Error(reason),{status:422});
  }
  const existing=await catalogue.findOne({id:item.id},{projection:{id:1,adminRemoved:1}});
  const exclusions=await loadCatalogueExclusions();
  const restore=Boolean(existing?.adminRemoved)||exclusions.ids.includes(item.id)||exclusions.tmdbIds.includes(tmdbId);
  const aliases=[...new Set((raw.alternative_titles?.titles??raw.alternative_titles?.results??[]).map(item=>item.title).filter(Boolean))].slice(0,100);
  const document:CatalogueDocument={
    id:item.id,tmdbId,tmdbMatch:true,mediaType,format:mediaType==="movie"?"film":"serie",title:item.titre,originalTitle:raw.original_title||raw.original_name||null,
    titles:{fr:item.titre},synonyms:aliases,synopsis:raw.overview||"",genres:(raw.genres??[]).map(genre=>genre.name).filter(Boolean),affiche:item.affiche,banniere:imageUrl(raw.backdrop_path,"w1280"),
    year:/^\d{4}/.test(item.date)?Number(item.date.slice(0,4)):null,startDate:item.date||null,tmdbRating:raw.vote_average??null,popularite:raw.popularity??0,status:raw.status??null,tmdbSeasonsCount:raw.number_of_seasons??null,
    cast:(raw.credits?.cast??[]).filter(person=>person.id&&person.name).map(person=>({id:person.id,name:person.name,role:person.character??null,photo:imageUrl(person.profile_path,"w185")})),
    sources:["manual-tmdb"],sourceActivityAt:now,createdAt:now,tmdbEnrichedAt:now,needsTmdbEnrichment:false,imdbId:firstImdbId(raw.external_ids?.imdb_id,raw.imdb_id),
  };
  // Ne remplace jamais une fiche déjà présente (sources, historique, corrections).
  // L'index unique du catalogue empêche également un doublon avec la veille concurrente.
  await catalogue.createIndex({id:1},{name:"catalogue_import_id",unique:true,partialFilterExpression:{kind:"anime",id:{$type:"string"}}}).catch(()=>undefined);
  let created=false;
  try{
    if(restore){
      await restoreCatalogueEntry(item.id);
      await catalogue.updateOne({id:item.id},{$set:document,$unset:{adminRemoved:"",adminRemovedAt:""}});
    }else{
      const result=await catalogue.updateOne({id:item.id},{$setOnInsert:document},{upsert:true});
      created=result.upsertedCount>0;
    }
  }
  catch(error){if((error as {code?:number}).code!==11000||!await catalogue.findOne({id:item.id},{projection:{id:1}}))throw error;}
  return {item:{...item,added:true},created};
}
