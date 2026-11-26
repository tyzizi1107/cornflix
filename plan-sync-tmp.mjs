/**
 * Écrit le plan complet de Miaw dans Mongo (`miawPlan`), tris `az` et `recent`.
 * Mesuré : séries 5 962 (fin à la page 150), films 20 002 (fin à la page 900).
 */
import { MongoClient } from "mongodb";
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";
const c = new MongoClient(process.env.MONGODB_URI); await c.connect();
const col = c.db("animevision").collection("miawPlan");
// Un titre peut contenir des guillemets échappés (`El Camino : Un film \\"Breaking
// Bad\\"`) : chaque champ est capturé jusqu'à sa fermeture, échappements compris.
const ITEM = /\{"kind":"(series|movie)","id":(\d+),"slug":"((?:[^"\\]|\\.)*)","title":"((?:[^"\\]|\\.)*)","posterPath":(null|"(?:[^"\\]|\\.)*"),"year":(\d{4}|null)(?:,"voteAverage":([\d.]+|null))?/g;
function parse(html){
  // Le payload RSC échappe deux fois : `\\"` dans la page devient `\"` après
  // ce premier remplacement, puis `"` avec le second. Sans les deux, un titre
  // contenant un guillemet (« El Camino : Un film "Breaking Bad" ») n'était pas
  // lu et la fiche manquait au catalogue.
  const text=html.replace(/\\\\"/g,'"').replace(/\\"/g,'"').replace(/\\u0026/g,"&");
  const out=new Map();
  for(const m of text.matchAll(ITEM)){
    const kind=m[1], id=(kind==="movie"?"movie-":"tv-")+m[2];
    if(out.has(id))continue;
    out.set(id,{ id, mediaType:kind==="movie"?"movie":"tv", tmdbId:+m[2], slug:m[3], title:m[4],
      posterPath:m[5]==="null"?null:m[5].replace(/^"|"$/g,""), year:m[6]==="null"?null:+m[6],
      voteAverage:m[7]&&m[7]!=="null"?+m[7]:null });
  }
  return out;
}
for(const sort of ["az","recent"]){
  const merged=new Map();
  for(const kind of ["series","movies"]){
    let page=1;
    for(;;page++){
      const t=await (await fetch(`https://miaw.tv/${kind}?sort=${sort}&page=${page}`,{headers:{"User-Agent":UA}})).text();
      const items=parse(t);
      // Miaw renvoie 2 fiches fantômes sur les pages hors limite : on s'arrête
      // quand la page n'apporte plus rien de nouveau.
      let added=0;
      for(const [k,v] of items) if(!merged.has(k)){merged.set(k,v);added++;}
      if(items.size<40 || added===0) break;
      if(page%100===0 && added>0) console.log(sort,kind,"page",page,"| total:",merged.size);
    }
    console.log(sort,kind,"fin page",page,"| total:",merged.size);
  }
  const entries=[...merged.values()];
  await col.deleteMany({ sort });
  const docs=entries.map((e,rank)=>({...e,_id:`${sort}:${e.id}`,sort,rank,seen:Date.now()}));
  for(let i=0;i<docs.length;i+=2000) await col.insertMany(docs.slice(i,i+2000),{ordered:false}).catch(()=>undefined);
  console.log(`== ${sort}: ${docs.length} fiches écrites`);
}
console.log("total documents:",await col.estimatedDocumentCount());
await c.close();
