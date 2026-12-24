import { readPageData } from "./miaw-page";
import { COLLECTIONS, getDb } from "./mongodb";
import type { CatalogueEntry } from "./miaw-plan";
import { getProviderConfig } from "./providers/config";
import { fetchText } from "./providers/types";

type Episode = {
  id: string;
  slug?: string;
  season: number;
  number: number;
  name: string;
  image: string | null;
  type: "anime" | "serie";
};

/** Objet `{...}` englobant un marqueur RSC, en tenant compte des chaînes. */
function enclosingObject(data: string, marker: string): string {
  const markerIndex = data.indexOf(marker);
  if (markerIndex < 0) return "";
  const start = data.lastIndexOf("{", markerIndex);
  if (start < 0) return "";
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < data.length; i += 1) {
    const char = data[i]!;
    if (inString) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') inString = true;
    else if (char === "{") depth += 1;
    else if (char === "}") {
      depth -= 1;
      if (depth === 0) return data.slice(start, i + 1);
    }
  }
  return data.slice(start);
}

export function parseHomeUpdates(html: string) {
  const data = readPageData(html);
  const titles = new Map<string, CatalogueEntry>();
  const itemPattern = /"item":(\{"kind":"(?:series|movie)","id":\d+,[^{}]{1,1800}\})/g;
  for (const match of data.matchAll(itemPattern)) {
    try {
      const row = JSON.parse(match[1]);
      if (!Number.isSafeInteger(row.id) || row.id <= 0 || !/^[\w-]+$/.test(row.slug) || typeof row.title !== "string") continue;
      const mediaType = row.kind === "movie" ? "movie" : "tv";
      const id = mediaType + "-" + row.id;
      titles.set(id, { id, mediaType, tmdbId: row.id, slug: row.slug, title: row.title,
        posterPath: row.posterPath ?? null, year: row.year ?? null, voteAverage: row.voteAverage ?? null });
    } catch { /* carte mal formée */ }
  }
  // Le rail « Ajoutés récemment » de Miaw est la référence des nouveautés.
  // Les autres cartes de la page (hero, collections, classiques…) ne doivent
  // pas s'y mélanger : on ne garde que les enfants de ce rail, dans l'ordre.
  const recent: CatalogueEntry[] = [];
  const addedBlock = enclosingObject(data, '"id":"added"');
  if (addedBlock) {
    const seenRecent = new Set<string>();
    for (const match of addedBlock.matchAll(itemPattern)) {
      try {
        const row = JSON.parse(match[1]);
        const id = (row.kind === "movie" ? "movie-" : "tv-") + row.id;
        const entry = titles.get(id);
        if (!entry || seenRecent.has(id)) continue;
        seenRecent.add(id);
        recent.push(entry);
      } catch { /* carte mal formée */ }
    }
  }
  const episodes: Episode[] = [];
  const cards = /"(\d+):(\d+):(\d+)",\{"href":"\/series\/([\w-]+)\/episode\/(\d+)\/saison\/(\d+)","aria-label":("(?:[^"\\]|\\.)*")/g;
  for (const match of data.matchAll(cards)) {
    const [, tmdb, s, e, slug, episode, season, label] = match;
    if (s !== season || e !== episode || !+s || !+e || !+tmdb) continue;
    const info = /^(Animé|Série), (.+), Saison \d+ · Épisode \d+(?:, (.*))?$/.exec(JSON.parse(label));
    if (!info) continue;
    const id = "tv-" + tmdb;
    if (!titles.has(id)) titles.set(id, { id, mediaType: "tv", tmdbId: +tmdb, slug, title: info[2],
      posterPath: null, year: null, voteAverage: null });
    const body = data.slice(match.index, match.index + 1000).split('"group/ep')[1] ?? "";
    const image = /"src":"(https:\/\/image\.tmdb\.org\/t\/p\/w\d+\/[\w.-]+)"/.exec(body)?.[1] ?? null;
    episodes.push({ id, slug, season: +s, number: +e, image, type: info[1] === "Animé" ? "anime" : "serie",
      name: info[3] && !/^Épisode \d+$/i.test(info[3]) ? info[3] : "" });
  }
  return { titles: [...titles.values()], recent, episodes };
}

type Updates = ReturnType<typeof parseHomeUpdates>;
type Snapshot = { at: number; site: string; data: Updates };
let last: Snapshot | undefined;
async function snapshots() {
  return (await getDb()).collection<Snapshot & { _id: string }>(COLLECTIONS.freshness);
}
let loading: Promise<Updates> | undefined;
export async function homeUpdates(refresh = false): Promise<Updates> {
  const config = await getProviderConfig("miaw");
  const empty: Updates = { titles: [], recent: [], episodes: [] };
  if (config?.enabled === false) return empty;
  const site = config?.site || "https://miaw.tv";
  if (last?.site === site && Date.now() - last.at < 600_000) return last.data;
  return loading ??= (async () => {
    try {
      if (!last || last.site !== site) {
        const saved = await snapshots().then(col => col.findOne({ _id: "home-episodes", site })).catch(() => null);
        if (saved?.data.episodes.length && saved.data.recent?.length) last = saved;
      }
      // La veille rafraîchit le classement. Les visiteurs peuvent utiliser la
      // dernière copie même si la source ne répond plus, pendant une journée.
      const ttl = refresh ? 600_000 : 3_600_000;
      if (last?.site === site && Date.now() - last.at < ttl) return last.data;
      const response = await fetchText(site, { redirect: "follow", timeoutMs: 15_000 });
      if (!response?.ok) throw new Error(String(response?.status ?? 0));
      const data = parseHomeUpdates(response.text);
      if (!data.episodes.length && !data.recent.length) throw new Error("Contenu d’accueil absent");
      const snapshot = { at: Date.now(), site, data };
      last = snapshot;
      await snapshots().then(col => col.updateOne(
        { _id: "home-episodes" }, { $set: snapshot }, { upsert: true },
      )).catch(() => console.warn("[nouveautés] Copie locale indisponible"));
      return data;
    } catch (error) {
      console.warn("[nouveautés] Lecture impossible", error);
      return last?.site === site && Date.now() - last.at < 86400000 ? last.data : empty;
    } finally { loading = undefined; }
  })();
}
