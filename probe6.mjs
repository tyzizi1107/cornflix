import { MongoClient } from "mongodb";
import fs from "node:fs";
const env=fs.readFileSync("/home/jarod/Bureau/site/.env.local","utf8");
const get=k=>{const m=new RegExp("^"+k+"=(.*)$","m").exec(env);return m?m[1].trim():process.env[k]};
const c=new MongoClient(get("MONGODB_URI"));await c.connect();
const db=c.db(get("MONGODB_DB")||"animevision");
const cat=db.collection("catalogue"), plan=db.collection("miawPlan");
const ids=(await cat.find({numero:{$exists:true}},{projection:{_id:0,id:1,numero:1,title:1}}).sort({numero:1}).toArray());
console.log("fiches avec numero:", ids.length);
let same=0, diff=0, missing=0; const ex=[];
for (const doc of ids) {
  const p = await plan.findOne({sort:"all", id:doc.id},{projection:{_id:0,title:1}});
  if (!p) { missing++; if(ex.length<4) ex.push(["absent du plan", doc.id, doc.title]); continue; }
  if ((p.title||"").trim() === doc.title.trim()) same++;
  else { diff++; if (ex.length<6) ex.push([doc.id, "fiche:", doc.title, "| plan:", p.title]); }
}
console.log({same, diff, missing}); console.log(ex);
await c.close();
