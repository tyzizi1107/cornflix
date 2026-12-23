import { MongoClient } from "mongodb";
import { existsSync } from "node:fs";
import { loadEnvFile } from "node:process";

for (const name of [".env.local", ".env"]) {
  const file = new URL(name, import.meta.url);
  if (existsSync(file)) loadEnvFile(file);
}
const uri = process.env.MONGODB_URI;
if (!uri) throw new Error("MONGODB_URI absent de l’environnement.");
const c = await MongoClient.connect(uri);
const db = c.db(process.env.MONGODB_DB || "animevision");
const col = db.collection("catalogue");
const rows = await col.find({ numero: { $gt: 0 } }, { projection: { numero: 1, tmdbId: 1, id: 1 } }).toArray();
console.log("lignes:", rows.length);
const bad = rows.filter((r) => !Number.isFinite(Number(r.numero)) || Number(r.numero) <= 0);
console.log("numéros invalides:", bad.length);
const noTmdb = rows.filter((r) => !(Number.isFinite(Number(r.tmdbId)) && Number(r.tmdbId) > 0));
console.log("sans tmdb:", noTmdb.length, "| avec id:", noTmdb.filter((r) => r.id).length);
await c.close();
