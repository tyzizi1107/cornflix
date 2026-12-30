import { MongoClient } from "mongodb";
import { pathToFileURL } from "node:url";

/**
 * Contenu effaçable : documents des quatre familles de contenu, désignés par
 * leur collection et leur type (`kind`). Comptes, sessions, accusés de lecture,
 * annonces, accueil, sources et IP bloquées sont toujours conservés.
 */
export const CONTENT_KINDS = [
  { collection: "catalogue", kind: "anime" },
  { collection: "catalogue", kind: "catalogueImport" },
  { collection: "catalogue", kind: "introdb" },
  { collection: "catalogue", kind: "marker" },
  { collection: "catalogue", kind: "searchPopularity" },
  { collection: "mangas", kind: "manga" },
  { collection: "mangas", kind: "mangaScan" },
  { collection: "accueil", kind: "veille" },
  { collection: "watchParties", kind: null },
];

export async function resetContent(db, { confirm = false, progress = false } = {}) {
  const existing = new Set((await db.listCollections({}, { nameOnly: true }).toArray()).map((c) => c.name));
  const results = [];
  for (const { collection, kind } of CONTENT_KINDS) {
    if (!existing.has(collection)) continue;
    const filter = kind ? { kind } : {};
    const c = db.collection(collection);
    const count = confirm ? (await c.deleteMany(filter)).deletedCount : await c.countDocuments(filter);
    results.push({ collection: kind ? `${collection}:${kind}` : collection, rawCollection: collection, count });
  }
  if (confirm && progress && existing.has("comptes")) {
    const result = await db.collection("comptes").updateMany(
      { kind: "user" },
      {
        $unset: {
          watchProgress: "", watchProgressClearedAt: "", mangaProgress: "", mangaProgressClearedAt: "",
          watchlist: "", liste: "", historique: "",
        },
      },
    );
    results.push({ collection: "comptes (champs de progression uniquement)", count: result.modifiedCount });
  }
  return results;
}

async function main() {
  const confirm = process.argv.includes("--confirm");
  const progress = process.argv.includes("--progress");
  if (!process.env.MONGODB_URI) { console.error("MONGODB_URI manquant."); process.exitCode = 1; return; }
  const client = new MongoClient(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 8000, connectTimeoutMS: 5000 });
  try {
    await client.connect();
    const db = client.db(process.env.MONGODB_DB?.trim() || "animevision");
    console.log(confirm ? "Remise à zéro confirmée." : "Simulation : aucune donnée supprimée. Ajoutez --confirm pour appliquer.");
    const results = await resetContent(db, { confirm, progress });
    for (const result of results) console.log(result.collection + ": " + result.count + (confirm ? " supprimé(s) / modifié(s)" : " document(s)"));
    console.log(progress ? "Progressions incluses si confirmation." : "Comptes, préférences, annonces, sessions et progressions personnelles conservés.");
    if (confirm) {
      for (const { collection, kind } of CONTENT_KINDS) {
        if (!results.some((r) => r.rawCollection === collection)) continue;
        const remaining = await db.collection(collection).countDocuments(kind ? { kind } : {});
        if (remaining !== 0) throw new Error("Des documents subsistent dans " + collection + (kind ? ":" + kind : ""));
      }
      console.log("Collections de contenu contrôlées : zéro document restant.");
    }
  } catch (error) {
    console.error("Remise à zéro non vérifiée : MongoDB inaccessible ou opération interrompue (" + (error.code ?? error.name) + ").");
    process.exitCode = 1;
  } finally { await client.close(); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
