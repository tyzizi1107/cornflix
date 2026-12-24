/**
 * Ajoute `tvmazeId` aux séries déjà présentes dans la collection `catalogue`.
 * Recherche TVmaze par titre (premier résultat) et stocke l'id TVmaze.
 */
import { MongoClient } from "mongodb";
import fs from "node:fs";

const env = fs.readFileSync(new URL("../.env.local", import.meta.url), "utf8");
const get = (k) => {
  const m = new RegExp("^" + k + "=(.*)$", "m").exec(env);
  return m ? m[1].trim() : process.env[k];
};

const MONGODB_URI = get("MONGODB_URI");
const DB_NAME = get("MONGODB_DB") || "animevision";
if (!MONGODB_URI) throw new Error("MONGODB_URI absent de .env.local");

(async () => {
  const client = new MongoClient(MONGODB_URI);
  await client.connect();
  const db = client.db(DB_NAME);
  const catalogue = db.collection("catalogue");

  const series = await catalogue.find({ mediaType: "tv" }).toArray();
  for (const doc of series) {
    if (doc.tvmazeId) continue;
    const title = doc.title ?? "";
    if (!title) continue;
    const resp = await fetch(`https://api.tvmaze.com/search/shows?q=${encodeURIComponent(title)}`);
    if (!resp.ok) { console.warn(`⚠️ TVmaze search failed for "${title}"`); continue; }
    const data = await resp.json();
    if (data && data.length) {
      const tvmazeId = data[0].show.id;
      await catalogue.updateOne({ _id: doc._id }, { $set: { tvmazeId } });
      console.log(`✅ ${doc.title} → tvmazeId=${tvmazeId}`);
    }
  }
  await client.close();
  console.log("✅ Migration terminée");
})();
