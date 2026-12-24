/**
 * Synchronisation automatique des nouvelles séries via TVmaze.
 *
 * Appelée par la veille (`runWatch`) pour que les séries (live‑action) aient
 * aussi leur `tvmazeUpdatedAt` et leurs `seasons` mis à jour.
 *
 * Utilise la même logique que `scripts/sync-tvmaze-new-episodes.mjs`, mais
 * directement sur la connexion Mongo déjà ouverte.
 */
import type { Db } from "mongodb";

const TVMAZE_BASE = "https://api.tvmaze.com";

async function tvmazeShowEpisodes(showId: number): Promise<Array<{ number: number; name: string; image?: { original: string } | null; airdat?: string }>> {
  const resp = await fetch(`${TVMAZE_BASE}/shows/${showId}/episodes?specials=1`, { headers: { Accept: "application/json" } });
  if (!resp.ok) throw new Error(`TVmaze episodes error ${resp.status}`);
  return await resp.json();
}

export async function syncTvmazeNewEpisodes(
  db: Db,
  days = 7,
): Promise<{ processed: number; errors: string[] }> {
  const errors: string[] = [];
  const processed = { count: 0 };
  try {
    // 1️⃣ Récupère les shows mis à jour sur TVmaze depuis `days`
    const sinceTimestamp = Date.now() - days * 24 * 60 * 60 * 1000;
    const updatesResp = await fetch(`${TVMAZE_BASE}/updates/shows?since=${sinceTimestamp}`, { headers: { Accept: "application/json" } });
    if (!updatesResp.ok) throw new Error(`TVmaze updates error ${updatesResp.status}`);
    const updatedShows = await updatesResp.json();

    // 2️⃣ Pour chaque show, trouve la doc catalogue (par tvmazeId ou par titre)
    for (const [showIdStr, ts] of Object.entries(updatedShows)) {
      const showId = Number(showIdStr);
      let doc = await db.collection("catalogue").findOne({ tvmazeId: showId });
      if (!doc) {
        // Recherche par titre (si on a le titre – on ne l'a pas ici, on passe)
        continue;
      }
      // 3️⃣ Récupère les épisodes
      let episodes;
      try {
        episodes = await tvmazeShowEpisodes(showId);
      } catch (e) {
        errors.push(`TVmaze ${showId} : ${e instanceof Error ? e.message : String(e)}`);
        continue;
      }
      // 4️⃣ Compare et met à jour
      const existingSeasons = doc.seasons ?? [];
      const newSeasons = [];
      const bySeason: Record<number, any[]> = {};
      for (const ep of episodes) {
        const season = ep.season ?? 1;
        (bySeason[season] ??= []).push({
          number: ep.number,
          title: ep.name,
          still: ep.image?.original ?? null,
          airDate: ep.airstat ? new Date(ep.airstat) : null,
        });
      }
      for (const [season, eps] of Object.entries(bySeason)) {
        const existing = existingSeasons.find((s: any) => s.number == Number(season));
        if (existing) {
          const existingNumbers = new Set(existing.episodes.map((e: any) => e.number));
          const added = eps.filter((e: any) => !existingNumbers.has(e.number));
          if (added.length > 0) newSeasons.push({ number: Number(season), episodes: [...existing.episodes, ...added] });
          else newSeasons.push(existing);
        } else {
          newSeasons.push({ number: Number(season), episodes: eps });
        }
      }
      await db.collection("catalogue").updateOne(
        { _id: doc._id },
        {
          $set: {
            tvmazeUpdatedAt: new Date(Number(ts) * 1000),
            ...(existingSeasons.length === 0 ? { seasons: newSeasons } : {}),
          },
        },
      );
      processed.count++;
    }
  } catch (error) {
    errors.push(`TVmaze sync : ${error instanceof Error ? error.message : String(error)}`);
  }
  return { processed: processed.count, errors };
}
