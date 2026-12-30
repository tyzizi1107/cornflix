import { NextResponse } from "next/server";
import { revalidatePath, revalidateTag } from "next/cache";
import { getSessionUser } from "@/lib/auth";
import { isSameOrigin, jsonError } from "@/lib/api";
import { clearAnimeCaches } from "@/lib/animes";
import { importManualTmdb, searchManualTmdb, validManualKind } from "@/lib/manual-tmdb-import";

export const dynamic = "force-dynamic";
const noStore = {headers:{"Cache-Control":"no-store"}};
function failure(error:unknown){
  const status=(error as {status?:number})?.status;
  if(status===400)return jsonError(400,error instanceof Error?error.message:"Requête invalide.");
  if(status===404)return jsonError(404,"Fiche TMDB introuvable.");
  if(status===429)return jsonError(429,"TMDB limite temporairement les requêtes. Réessayez plus tard.");
  return jsonError(503,"TMDB ou la base de données est momentanément indisponible.");
}
export async function GET(request:Request){
  if((await getSessionUser())?.role!=="admin")return jsonError(403,"Accès réservé à l'administration.");
  const params=new URL(request.url).searchParams, kind=params.get("type"), mode=params.get("mode")??"title", query=(params.get("q")??"").trim(), page=Number(params.get("page")??1);
  if(!validManualKind(kind)||!['title','id'].includes(mode)||!query||query.length>300||!Number.isInteger(page)||page<1||page>500)return jsonError(400,"Recherche TMDB invalide.");
  try{return NextResponse.json(await searchManualTmdb(kind,query,mode as "title"|"id",page),noStore);}catch(error){return failure(error);}
}
export async function POST(request:Request){
  if(!isSameOrigin(request)||(await getSessionUser())?.role!=="admin")return jsonError(403,"Accès réservé à l'administration.");
  const body=await request.json().catch(()=>null), kind=body?.type, tmdbId=body?.tmdbId;
  if(!validManualKind(kind)||typeof tmdbId!=="number"||!Number.isInteger(tmdbId)||tmdbId<1||tmdbId>999999999)return jsonError(400,"Identifiant TMDB invalide.");
  try{
    const result=await importManualTmdb(kind,tmdbId);
    clearAnimeCaches();revalidateTag("home-data");revalidatePath("/");revalidatePath("/catalogue");revalidatePath(result.item.href);
    return NextResponse.json(result,{...noStore,status:result.created?201:200});
  }catch(error){return failure(error);}
}
