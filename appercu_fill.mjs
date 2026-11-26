/**
 * L'avancement du remplissage des fiches (`catalogue` ← plan Miaw).
 *
 *   node appercu_fill.mjs
 *
 * Écrit `~/Bureau/site/avancement-fiches.html` : une page autonome (aucune
 * dépendance) qui se recharge toute seule et montre l'état réel de la base.
 */
import { MongoClient } from "mongodb";
import { readFileSync, writeFileSync } from "node:fs";

const env = readFileSync(new URL("./.env.local", import.meta.url), "utf8");
const read = (key) => {
  const match = new RegExp(`^${key}=(.*)$`, "m").exec(env);
  return match ? match[1].trim() : process.env[key];
};

const client = new MongoClient(read("MONGODB_URI"));
await client.connect();
const db = client.db(read("MONGODB_DB") || "animevision");

const planTotal = await db.collection("miawPlan").countDocuments({ sort: "all" });
const fromPlan = await db.collection("catalogue").countDocuments({ fromPlan: true });
const catalogueTotal = await db.collection("catalogue").countDocuments();
const withGenres = await db.collection("catalogue").countDocuments({ fromPlan: true, genres: { $exists: true, $ne: [] } });
const filled = Math.min(planTotal, catalogueTotal);
const percent = planTotal > 0 ? Math.round((filled / planTotal) * 1000) / 10 : 0;
const recent = await db
  .collection("catalogue")
  .find({ fromPlan: true }, { projection: { _id: 0, title: 1, genres: 1, rating: 1, year: 1 } })
  .sort({ updatedAt: -1 })
  .limit(12)
  .toArray();
await client.close();

const rows = recent
  .map(
    (doc) => `<tr><td>${escape(doc.title ?? "")}</td><td>${doc.year ?? ""}</td><td>${
      Array.isArray(doc.genres) ? doc.genres.slice(0, 3).map(escape).join(", ") : ""
    }</td><td class="num">${Number(doc.rating) > 0 ? Number(doc.rating).toFixed(1) : "—"}</td></tr>`,
  )
  .join("\n");

function escape(value) {
  return String(value).replace(/[&<>"]/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[char]);
}

const html = `<!doctype html>
<html lang="fr">
<meta charset="utf-8">
<meta http-equiv="refresh" content="20">
<title>Remplissage des fiches · AnimeVision</title>
<style>
  :root { color-scheme: dark; }
  body { margin: 0; background: #0d0b12; color: #f5f2ff; font: 15px/1.55 system-ui, -apple-system, "Segoe UI", sans-serif; }
  main { max-width: 880px; margin: 0 auto; padding: 48px 24px 72px; }
  h1 { font-size: 30px; margin: 0 0 6px; letter-spacing: -0.02em; }
  p.sub { color: #a09aae; margin: 0 0 32px; }
  .cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(160px, 1fr)); gap: 12px; margin-bottom: 28px; }
  .card { background: #1b1822; border: 1px solid #ffffff14; border-radius: 12px; padding: 16px; }
  .card b { display: block; font-size: 26px; font-weight: 700; }
  .card span { color: #a09aae; font-size: 12px; text-transform: uppercase; letter-spacing: .08em; }
  .bar { height: 12px; background: #ffffff12; border-radius: 999px; overflow: hidden; margin: 8px 0 6px; }
  .bar i { display: block; height: 100%; background: linear-gradient(90deg, #41009A, #9a5cff); width: ${percent}%; }
  table { width: 100%; border-collapse: collapse; margin-top: 24px; font-size: 14px; }
  th, td { text-align: left; padding: 9px 8px; border-bottom: 1px solid #ffffff10; }
  th { color: #a09aae; font-weight: 500; font-size: 12px; text-transform: uppercase; letter-spacing: .06em; }
  td.num { text-align: right; color: #c9a7ff; }
  footer { margin-top: 28px; color: #6f6980; font-size: 12px; }
</style>
<main>
  <h1>Remplissage des fiches</h1>
  <p class="sub">Chaque fiche du plan Miaw reçoit genres, note, synopsis et affiche (Miaw, puis TMDB). La page se rafraîchit toutes les 20 s.</p>
  <div class="cards">
    <div class="card"><span>Fiches au plan</span><b>${planTotal.toLocaleString("fr-FR")}</b></div>
    <div class="card"><span>Fiches détaillées</span><b>${catalogueTotal.toLocaleString("fr-FR")}</b></div>
    <div class="card"><span>Créées ici</span><b>${fromPlan.toLocaleString("fr-FR")}</b></div>
    <div class="card"><span>Avec genres</span><b>${withGenres.toLocaleString("fr-FR")}</b></div>
  </div>
  <div class="bar"><i></i></div>
  <div style="color:#a09aae;font-size:13px">${percent}% du plan a une fiche détaillée · ${(planTotal - filled).toLocaleString("fr-FR")} restantes</div>
  <h2 style="font-size:17px;margin:32px 0 0">Dernières fiches remplies</h2>
  <table>
    <thead><tr><th>Titre</th><th>Année</th><th>Genres</th><th style="text-align:right">Note</th></tr></thead>
    <tbody>${rows}</tbody>
  </table>
  <footer>Généré le ${new Date().toLocaleString("fr-FR", { timeZone: "Europe/Paris" })} (heure de Paris).</footer>
</main>
</html>`;

writeFileSync(new URL("./avancement-fiches.html", import.meta.url), html);
console.log(`avancement-fiches.html · ${filled}/${planTotal} (${percent}%)`);
