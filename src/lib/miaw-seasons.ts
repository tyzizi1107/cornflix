import type { AnimeSeason } from "./anime-types";
import type { CatalogueEntry } from "./miaw-plan";
import { readPageData } from "./miaw-page";
import { catalogueCollection } from "./catalogue-db";
import { fetchText } from "./providers/types";

export type SeasonCopy = { checked: number; season: AnimeSeason };
type Series = Pick<CatalogueEntry, "id" | "slug" | "tmdbId">;

function image(path: unknown) {
  return typeof path === "string" && /^\/[\w.-]+$/.test(path) ? "https://image.tmdb.org/t/p/w500" + path : null;
}

export function parseSeason(html: string, series: Series, requested?: number) {
  const data = readPageData(html);
  const match = /"seriesId":(\d+),"initial":\{"season":(\d+),"episodes":(\[(?:[^"\]]|"(?:[^"\\]|\\.)*")*\])/.exec(data);
  if (!match || +match[1] !== series.tmdbId) return null;
  const number = +match[2];
  if (!number || (requested && requested !== number)) return null;
  const index = /"seasons":(\[(?:[^"\]]|"(?:[^"\\]|\\.)*")*\])(?:,"hrefBase":"\/series\/([\w-]+)")?/.exec(data);
  if (!index || (index[2] && index[2] !== series.slug)) return null;
  const seasons = (JSON.parse(index[1]) as {number:number; name:string; poster:string; upcoming:boolean}[])
    .filter(s => Number.isSafeInteger(s.number) && s.number > 0 && !s.upcoming);
  const info = seasons.find(s => s.number === number);
  if (!info) return null;
  const season: AnimeSeason = { slug: "saison-" + number, name: info.name || "Saison " + number, affiche: image(info.poster), episodes: [] };
  const seen = new Set<number>();
  for (const ep of JSON.parse(match[3])) {
    if (ep.season !== number || ep.available !== true || !Number.isSafeInteger(ep.episode) || ep.episode < 1 || seen.has(ep.episode)) continue;
    if (ep.href !== "/series/" + series.slug + "/episode/" + ep.episode + "/saison/" + number) continue;
    seen.add(ep.episode);
    season.episodes.push({ number: ep.episode, titre: ep.name || undefined, airDate: ep.airDate || undefined,
      still: image(ep.stillPath), runtime: ep.runtime || null, vo: [], vf: [] });
  }
  return { season, number, numbers: seasons.map(s => s.number) };
}

// Ne pas ajouter de numéro relatif à un arc dont la fiche utilise une numérotation absolue.
export function mergeSeasons(base: AnimeSeason[], copies?: Record<string, SeasonCopy>) {
  if (!copies) return base;
  const bySlug = new Map(base.map(s => [s.slug, s]));
  for (const { season } of Object.values(copies)) {
    const current = bySlug.get(season.slug);
    if (!current) {
      if (season.episodes.length) bySlug.set(season.slug, season);
      continue;
    }
    const numbers = new Set(current.episodes.map(e => e.number));
    if (current.episodes[0]?.number > 1 && !season.episodes.some(e => numbers.has(e.number))) continue;
    const extra = season.episodes.filter(e => !numbers.has(e.number));
    if (extra.length) bySlug.set(season.slug, { ...current, episodes: [...current.episodes, ...extra].sort((a,b) => a.number-b.number) });
  }
  return [...bySlug.values()].sort((a,b) => a.slug.localeCompare(b.slug, "fr", { numeric: true }));
}

export async function collectSeasons(site: string, series: CatalogueEntry, preferred: number | undefined, signal: AbortSignal) {
  if (!/^[\w-]+$/.test(series.slug)) return 0;
  const collection = await catalogueCollection();
  const doc = await collection.findOne({ id: series.id }, { projection: { miawSeasons: 1 } });
  if (!doc) {
    const { documentFromPlan } = await import("./miaw-fiches");
    const detail = await documentFromPlan(series);
    if (!detail) throw new Error("Fiche absente");
    await collection.updateOne({ id: series.id }, { $setOnInsert: detail }, { upsert: true });
  }
  const copies = doc?.miawSeasons ?? {};
  const read = async (n?: number) => {
    const url = new URL("/series/" + series.slug, site);
    if (n) url.searchParams.set("saison", String(n));
    const response = await fetchText(url.href, { redirect: "follow", signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]), timeoutMs: 12_000 });
    if (!response?.ok) return null;
    return parseSeason(response.text, series, n);
  };
  let added = 0;
  const save = async (page: ReturnType<typeof parseSeason>) => {
    if (!page?.season.episodes.length) return;
    const key = String(page.number);
    const previous = copies[key]?.season.episodes ?? [];
    const episodes = new Map(previous.map(ep => [ep.number, ep]));
    for (const ep of page.season.episodes) episodes.set(ep.number, ep);
    const merged = { ...page.season, episodes: [...episodes.values()].sort((a,b) => a.number - b.number) };
    const copy = { checked: Date.now(), season: merged };
    await collection.updateOne({ id: series.id }, { $set: { ["miawSeasons." + key]: copy } });
    added += merged.episodes.length - previous.length;
  };
  const page = await read(preferred);
  if (!page) throw new Error("Fiche de série illisible");
  await save(page);
  // Une deuxième page au maximum par fiche. Les saisons non lues passent en premier.
  const next = page.numbers.filter(n => n !== page.number)
    .sort((a,b) => (copies[a]?.checked ?? 0) - (copies[b]?.checked ?? 0) || b-a)[0];
  if (next && (!copies[next] || Date.now() - copies[next].checked > 86400000)) await save(await read(next));
  return added;
}
