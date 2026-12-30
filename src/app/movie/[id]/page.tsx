import { redirect } from "next/navigation";
export default async function LegacyMoviePage({params,searchParams}:{params:Promise<{id:string}>;searchParams:Promise<Record<string,string|string[]|undefined>>}) {
  const {id}=await params; const query=new URLSearchParams();
  for(const [key,value] of Object.entries(await searchParams)){if(Array.isArray(value)) value.forEach(v=>query.append(key,v));else if(typeof value==="string")query.set(key,value);}
  redirect(`/film/${encodeURIComponent(id)}${query.size?`?${query}`:""}`);
}
