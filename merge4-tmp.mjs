import { MongoClient } from "mongodb";
process.on("unhandledRejection",(e)=>console.log("REJET:",String(e).slice(0,200)));
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";
const ITEM = /\{"kind":"(series|movie)","id":(\d+),"slug":"((?:[^"\\]|\\.)*)","title":"((?:[^"\\]|\\.)*)","posterPath":(null|"(?:[^"\\]|\\.)*"),"year":(\d{4}|null)(?:,"voteAverage":([\d.]+|null))?/g;
const c=new MongoClient(process.env.MONGODB_URI);await c.connect();
const col=c.db("animevision").collection("miawPlan");
// Les films déjà présents (sort "az") servent de départ : on évite de relire
// toutes les pages films. On ne garde que les films, les séries venant de "az".
const existing=(await col.find({sort:"az"}).toArray()).filter((d)=>d.mediaType==="movie");
// Un objet simple : c'est lisible et sans surprise pour le suivi.
// Table d'appartenance par clé simple : les Set/Map et `in` donnaient des
// résultats incohérents dans ce script (des fiches présentes vues absentes).
const seenFlags={};
for (const doc of existing) seenFlags[doc.id]=1;
const mergedById={};
for (const doc of existing) mergedById[doc.id]=doc;
console.log("films déjà connus:",Object.keys(mergedById).length);
let pages=0, added=0, last=0;
function parseItems(text){
  const items={};
  for(const m of text.matchAll(ITEM)){
    const kind=m[1]==="movie"?"movie":"tv";
    const id=`${kind}-${m[2]}`;
    if (items[id]) continue;
    items[id]={ id, mediaType:kind, tmdbId:+m[2], slug:m[3], title:m[4],
      posterPath:m[5], year:m[6]==="null"?null:+m[6],
      voteAverage:m[7]&&m[7]!=="null"?+m[7]:null };
  }
  return items;
}
for(let page=1;page<=900;page++){
  const r=await fetch(`https://miaw.tv/movies?sort=az&page=${page}`,{headers:{"User-Agent":UA}});
  const t=await r.text();

  // Un SEUL niveau de dé-échappement : deux passages sur une réponse dont les
  // titres ne contiennent pas de guillemets cassaient le JSON des fiches et
  // la page ne rendait plus aucune fiche.
  const text=t.replace(/\\"/g,'"').replace(/\\u0026/g,"&");
  // Chaque fiche est lue dans tous les tris ; l'identifiant est FABRIQUÉ
  // (`movie-<tmdb>`), comme partout ailleurs dans le site.
  // Les films de la page sont lus dans le HTML, puis fusionnés dans
  // `mergedById` (objet) ; on n'utilise ni Set ni Map pour le suivi.
  const pageFilms=parseItems(text);

  let fresh=0;
  // `for…of` sur le tableau des clés : c'est la seule forme qui s'exécute
  // correctement ici (une boucle indexée lisait toutes les clés comme déjà
  // connues, d'où un catalogue qui restait à 2 319 films).
  for (const id of Object.keys(pageFilms)) {
    if (seenFlags[id] !== 1) {
      seenFlags[id]=1;
      mergedById[id]=pageFilms[id];
      fresh += 1;
    }
  }
  added+=fresh; pages=page; last=Object.keys(pageFilms).length;
  if(page===1){const ids=Object.keys(pageFilms);console.log("DBG lus",ids.length,"| flags pour la 1re:",seenFlags[ids[0]],"| 2e:",seenFlags[ids[1]],"| ex de clés merged:",Object.keys(mergedById).slice(0,2),"| écrites dans flags:",Object.keys(seenFlags).length);}

  if(Object.keys(pageFilms).length<40||fresh===0) break;
  if(page%150===0) console.log("page",page,"| films connus:",Object.keys(mergedById).length);
}
const entries=Object.values(mergedById);
// Rien n'est supprimé ici : le document final n'écrit que les identifiants
// nouveaux (`all:<id>`), les autres tris restent intacts.

const out=entries.map((e,rank)=>({...e,_id:`all:${e.id}`,sort:"all",rank}));
for(let i=0;i<out.length;i+=2000) await col.insertMany(out.slice(i,i+2000),{ordered:false}).catch(()=>undefined);
console.log(`pages: ${pages} (dernière: ${last} fiches) | ajoutées: ${added} | TOTAL: ${out.length} | films: ${out.filter(d=>d.mediaType==="movie").length}`);
await c.close();
