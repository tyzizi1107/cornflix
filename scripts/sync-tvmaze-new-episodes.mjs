/**
 * sync-tvmaze-new-episodes.mjs
 *
 * 1️⃣ Récupère les séries mises à jour sur TVmaze depuis N jours.
 * 2️⃣ Pour chaque série, récupère la liste complète des épisodes.
 * 3️⃣ Compare avec les épisodes déjà stockés dans `catalogue`.
 * 4️⃣ Met à jour : `tvmazeUpdatedAt` et, si la fiche n'avait pas de `seasons`,
 *    crée le tableau `seasons` à partir de TVmaze.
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

const args = new Map(
  process.argv.slice(2).map((arg) => {
    const [key, value] = arg.replace(/^--/, "").split("=");
    return [key, value ?? "7"];
  }),
);
const DAYS = Number.parseInt(args.get("days") ?? "7", 10);

// ---------------------------------------------------------------------------
// Helpers TVmaze
// ---------------------------------------------------------------------------
const TVMAZE_BASE = "https://api.tvmaze.com";

/** Recherche d'une série par titre (case-insensitive). */
async function tvmazeSearchShow(title) {
  const resp = await fetch(`${TVMAZE_BASE}/search/shows?q=${encodeURIComponent(title)}`, {
    headers: { Accept: "application/json" },
  });
  if (!resp.ok) throw new Error(`TVmaze search error ${resp.status}`);
  const data = await resp.json();
  if (data && data.length) {
    return data[0].show;
  }
  return null;
}

/** Récupère la fiche complète d'une série (id TVmaze). */
async function tvmazeShowDetails(kitsuId) {
  const resp = await fetch(`${TVMAZE_BASE}/shows/${kitsuId}?embed=episodes`, {
    headers: { Accept: "application/json" },
  });
  if (!resp.ok) throw new Error(`TVmaze details error ${resp.status}`);
  return await resp.json();
}

/** Récupère uniquement la liste des épisodes (sans embed). */
async function tvmazeShowEpisodes(kitsuId) {
  const resp = await fetch(`${TVMAZE_BASE}/shows/${kitsuId}/episodes?specials=1`, {
    headers: { Accept: "application/json" },
  });
  if (!resp.ok) throw new Error(`TVmaze episodes error ${resp.status}`);
  return await resp.json();
}

// ---------------------------------------------------------------------------
// Main sync logic
// ---------------------------------------------------------------------------
(async () => {
  console.log(`⏳ Début synchronisation TVmaze – dernière mise à jour depuis ${DAYS} jour(s)`);

  const client = new MongoClient(MONGODB_URI);
  await client.connect();
  const db = client.db(DB_NAME);
  const catalogue = db.collection("catalogue");

  // 1️⃣ Récupérer les shows mis à jour sur TVmaze depuis X jours
  const sinceTimestamp = Date.now() - DAYS * 24 * 60 * 60 * 1000;
  const updatesResp = await fetch(`${TVMAZE_BASE}/updates/shows?since=${sinceTimestamp}`, {
    headers: { Accept: "application/json" },
  });
  if (!updatesResp.ok) {
    console.error(`❌ Impossible de récupérer les updates TVmaze : ${updatesResp.status}`);
    await client.close();
    return;
  }
  const updatedShows = await updatesResp.json(); // { "1": 1715000000, ... }
  console.log(`📡 TVmaze a ${Object.keys(updatedShows).length} séries mises à jour depuis ${DAYS} jour(s)`);

  // 2️⃣ Pour chaque show mis à jour, on essaie de le matcher dans notre BDD
  let processed = 0;
  for (const [tvmazeIdStr, updateTimestamp] of Object.entries(updatedShows)) {
    const tvmazeId = Number(tvmazeIdStr);
    const updateDate = new Date(Number(updateTimestamp) * 1000); // TVmaze renvoie un timestamp Unix en secondes

    let doc = await catalogue.findOne({ tvmazeId });

    // Si pas de match, on cherche par titre (on pourrait aussi utiliser le titre que TVmaze retourne)
    if (!doc) {
      // On saute pour l'instant – la prochaine itération pourrait ajouter un "search by title".
      continue;
    }

    let episodes;
    try {
      episodes = await tvmazeShowEpisodes(tvmazeId);
    } catch (e) {
      console.error(`❌ Erreur récupération épisodes pour TVmaze ${tvmazeId} : ${e.message}`);
      continue;
    }

    // Comparaison avec les épisodes déjà stockés
    const existingSeasons = doc.seasons ?? [];
    const newSeasons = [];

    const episodesBySeason = {};
    for (const ep of episodes) {
      const seasonNumber = ep.season ?? 1; // TVmaze peut mettre season 0 pour les spéciaux
      if (!episodesBySeason[seasonNumber]) episodesBySeason[seasonNumber] = [];
      episodesBySeason[seasonNumber].push({
        number: ep.number,
        title: ep.name,
        still: ep.image?.original ?? null,
        airDate: ep.airstamp ? new Date(ep.airstamp) : null,
      });
    }

    for (const [seasonNum, eps] of Object.entries(episodesBySeason)) {
      const existingSeason = existingSeasons.find((s) => s.number == seasonNum);
      if (existingSeason) {
        const existingEpNumbers = new Set(existingSeason.episodes.map((e) => e.number));
        const added = eps.filter((e) => !existingEpNumbers.has(e.number));
        if (added.length > 0) {
          newSeasons.push({ number: Number(seasonNum), episodes: [...existingSeason.episodes, ...added] });
        } else {
          newSeasons.push(existingSeason);
        }
      } else {
        newSeasons.push({ number: Number(seasonNum), episodes: eps });
      }
    }

    // Mise à jour de la fiche dans MongoDB
    const updateFields = {
      $set: {
        tvmazeUpdatedAt: updateDate,
        ...(existingSeasons.length === 0 ? { seasons: newSeasons } : {}),
      },
      $currentDate: { lastModified: true },
    };

    await catalogue.updateOne({ _id: doc._id }, updateFields);
    processed++;
    console.log(`✅ TVmaze ${tvmazeId} → mis à jour (${newSeasons.length} saison(s) nouvelle(s) / épisodes ajoutés)`);
  }

  console.log(`🚀 Synchronisation TVmaze terminée – ${processed} série(s) traitée(s)`);
  await client.close();
})();
