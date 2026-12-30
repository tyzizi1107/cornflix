import { ObjectId } from "mongodb";
import { getSessionUser } from "@/lib/auth";
import type { AnnouncementDoc } from "@/lib/db-types";
import { COLLECTIONS, KINDS, getDb, scopedCollection } from "@/lib/mongodb";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(_request:Request,{params}:{params:Promise<{id:string;imageId:string}>}){
  const {id,imageId}=await params;
  if(!/^[a-f0-9]{24}$/i.test(id)||! /^[a-f0-9-]{36}$/i.test(imageId)) return new Response(null,{status:404});
  const collection=scopedCollection<AnnouncementDoc>(await getDb(), COLLECTIONS.accueil, KINDS.annonce);
  const now=new Date();
  const identity={_id:new ObjectId(id),"images.id":imageId};
  const projection={"images.$":1};
  let doc=await collection.findOne({...identity,active:true,
    $and:[{$or:[{startsAt:null},{startsAt:{$lte:now}}]},{$or:[{endsAt:null},{endsAt:{$gte:now}}]}]},
    {projection});
  if(!doc && (await getSessionUser())?.role==="admin") doc=await collection.findOne(identity,{projection});
  const image=doc?.images?.find(image=>image.id===imageId);
  if(!image?.data || image.mime!=="image/webp") return new Response(null,{status:404,headers:{"Cache-Control":"no-store"}});
  return new Response(new Uint8Array(image.data.value()),{headers:{"Content-Type":"image/webp","Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff","Content-Security-Policy":"default-src 'none'; sandbox","Content-Disposition":"inline"}});
}
