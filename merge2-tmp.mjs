import { MongoClient } from "mongodb";
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";
const ITEM = /\{"kind":"(series|movie)","id":(\d+),"slug":"((?:[^"\\]|\\.)*)","title":"((?:[^"\\]|\\.)*)","posterPath":(null|"(?:[^"\\]|\\.)*"),"year":(\d{4}|null)(?:,"voteAverage":([\d.]+|null))?/g;
const c=new MongoClient(process.env.MONGODB_URI);await c.connect();
const col=c.db("animevision").collection("miawPlan");
const existing=await col.find({sort:"all"}).toArray();
const merged=new Map(existing.map(d=>[d.id,d]));
console.log("départ:",merged.size);
let pages=0, added=0;
for(let page=1;page<=900;page++){
  const t=await (await fetch(`https://miaw.tv/movies?sort=az&page=${page}`,{headers:{"User-Agent":UA}})).text();
  const text=t.replace(/\\\\"/g,'"').replace(/\\"/g,'"').replace(/\\u0026/g,"&");
  const items=new Map();
  for(const m of text.matchAll(ITEM)){
    const id="movie-"+m[2];
    if(!items.has(id)) items.set(id,{id,mediaType:"movie",tmdbId:+m[2],slug:m[3],title:m[4],
      posterPath:m[5]==="null"?null:m[5].replace(/^"|"$/g,""),year:m[6]==="null"?null:+m[6],
      voteAverage:m[7]&&m[7]!=="null"?+m[7]:null});
  }
  let fresh=0;
  for(const [k,v] of items) if(!merged.has(k)){merged.set(k,v);fresh++;}
  added+=fresh; pages=page;
  if(items.size<40||fresh===0) break;
  if(page%150===0) console.log("page",page,"| total:",merged.size);
}
const entries=[...merged.values()];
await col.deleteMany({sort:"all"});
const out=entries.map((e,rank)=>({...e,_id:`all:${e.id}`,sort:"all",rank}));
for(let i=0;i<out.length;i+=2000) await col.insertMany(out.slice(i,i+2000),{ordered:false}).catch(()=>undefined);
console.log(`pages: ${pages} | ajoutées: ${added} | TOTAL: ${out.length} | films: ${out.filter(d=>d.mediaType==="movie").length}`);
await c.close();
