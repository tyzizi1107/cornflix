import fs from "node:fs";

const API = process.env.SITE_URL || "http://localhost:3000";
const OUT = process.env.OUT || "/tmp/opencode/calendar-dispo.json";

async function main() {
  console.log("[dispo] fetching calendar…");
  const cal = await fetch(API + "/api/calendar").then((r) => r.json());
  const entries = [];
  for (const day of cal.jours || []) {
    for (const section of ["vo", "vf"]) {
      for (const e of day[section] || []) {
        entries.push({ day: day.jour, section, ...e });
      }
    }
  }
  const seen = new Set();
  const unique = entries.filter((e) => {
    if (seen.has(e.identifiant)) return false;
    seen.add(e.identifiant);
    return true;
  });
  console.log(`[dispo] ${entries.length} entries, ${unique.length} unique`);

  async function resolveId(entry) {
    const id = entry.identifiant;
    if (id.startsWith("tv-") || id.startsWith("movie-")) return id;
    try {
      const r = await fetch(API + "/api/recherche?q=" + encodeURIComponent(entry.titre) + "&limit=5");
      const data = await r.json();
      const hits = data.hits || [];
      const low = entry.titre.toLowerCase().slice(0, 12);
      const hit = hits.find((h) => h.title.toLowerCase().includes(low) || low.includes(h.title.toLowerCase().slice(0, 12)));
      return hit ? hit.id : null;
    } catch {
      return null;
    }
  }

  const results = [];
  let i = 0;
  for (const entry of unique) {
    i++;
    const id = await resolveId(entry);
    if (!id) {
      results.push({ day: entry.day, section: entry.section, titre: entry.titre, genre: (entry.genres || ["?"])[0], identifiant: entry.identifiant, resolvedId: null, streams: 0, providers: [], error: "no id resolved" });
      console.log(`[${i}/${unique.length}] ${entry.titre} → no id`);
      fs.writeFileSync(OUT, JSON.stringify({ total: unique.length, done: i, results }, null, 2));
      continue;
    }
    try {
      const url = `${API}/api/streams?id=${encodeURIComponent(id)}&season=1&episode=1&providers=lumioo,lumixx&force=1`;
      const r = await fetch(url);
      const data = await r.json();
      const streams = data.streams || [];
      results.push({ day: entry.day, section: entry.section, titre: entry.titre, genre: (entry.genres || ["?"])[0], identifiant: entry.identifiant, resolvedId: id, streams: streams.length, providers: [...new Set(streams.map((s) => s.provider))] });
      console.log(`[${i}/${unique.length}] ${entry.titre} (${id}) → ${streams.length} flux [${[...new Set(streams.map((s) => s.provider))].join(",")}]`);
    } catch (err) {
      results.push({ day: entry.day, section: entry.section, titre: entry.titre, genre: (entry.genres || ["?"])[0], identifiant: entry.identifiant, resolvedId: id, streams: 0, providers: [], error: String(err) });
      console.log(`[${i}/${unique.length}] ${entry.titre} (${id}) → ERROR ${err}`);
    }
    fs.writeFileSync(OUT, JSON.stringify({ total: unique.length, done: i, results }, null, 2));
    // petite pause pour ne pas surcharger
    await new Promise((r) => setTimeout(r, 500));
  }
  // summary
  const withStreams = results.filter((r) => r.streams > 0);
  const byGenre = {};
  for (const r of results) {
    byGenre[r.genre] = byGenre[r.genre] || { total: 0, with: 0 };
    byGenre[r.genre].total++;
    if (r.streams > 0) byGenre[r.genre].with++;
  }
  console.log("\n=== RÉSUMÉ ===");
  console.log(`Total testés: ${results.length}, avec flux Lumixx/Lumioo: ${withStreams.length}`);
  for (const [g, v] of Object.entries(byGenre)) {
    console.log(`  ${g}: ${v.with}/${v.total}`);
  }
  fs.writeFileSync(OUT, JSON.stringify({ total: unique.length, done: i, results, summary: { tested: results.length, withStreams: withStreams.length, byGenre } }, null, 2));
  console.log(`[dispo] saved to ${OUT}`);
}

main().catch((err) => { console.error(err); process.exit(1); });