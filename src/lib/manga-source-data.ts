import type { MangaEntry, MangaVariant, MangaSweepState } from "./mangas-types";

/** Chapitres classiques, prologues et chapitres intermédiaires (ex. 12.5). */
export function parseMangaChapterNumber(value: unknown): number | null {
  if (typeof value !== "string" && typeof value !== "number") return null;
  if (!/^\d{1,6}(?:\.\d{1,4})?$/.test(String(value))) return null;
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 && number <= 20_000 ? number : null;
}

/** Les chapitres invalides ne doivent pas devenir des liens vers un autre chapitre. */
export function parseMangaChapterCounts(raw: unknown) {
  const counts: Record<number, number> = {};
  const chapterPaths: Record<number, string> = {};
  if (!raw || typeof raw !== "object") return { chapters: [], counts, chapterPaths };
  const data = raw as Record<string, unknown>;
  const source = data.counts && typeof data.counts === "object"
    ? data.counts as Record<string, unknown> : data;
  for (const [key, value] of Object.entries(source)) {
    const chapter = parseMangaChapterNumber(key);
    if (chapter === null || !["number", "string"].includes(typeof value)) continue;
    const count = Number(value);
    if (!Number.isSafeInteger(count) || count < 1 || count > 5_000) continue;
    counts[chapter] = count;
    if (String(chapter) !== key) chapterPaths[chapter] = key;
  }
  return { chapters: Object.keys(counts).map(Number).sort((a, b) => a - b), counts, chapterPaths };
}

/** Une source partielle ne supprime jamais les titres, langues ou versions déjà connus. */
export function mergeMangaCatalogue(previous: MangaEntry[], incoming: MangaEntry[], now: number): MangaEntry[] {
  const entries = new Map(previous.map((entry) => [entry.slug, entry]));
  for (const current of incoming) {
    const old = entries.get(current.slug);
    if (!old) {
      entries.set(current.slug, { ...current, addedAt: previous.length ? now : current.addedAt ?? now });
      continue;
    }
    const variants = new Map<string, MangaVariant>(old.variants.map((variant) => [variant.key, variant]));
    for (const variant of current.variants) {
      const known = variants.get(variant.key);
      const langs = new Map(known?.langs.map((lang) => [lang.code, lang]) ?? []);
      for (const lang of variant.langs) langs.set(lang.code, lang);
      variants.set(variant.key, { ...variant, langs: [...langs.values()] });
    }
    entries.set(current.slug, {
      ...old,
      titre: old.info || old.titreScan ? old.titre : current.titre,
      affiche: old.info || old.titreScan ? old.affiche ?? current.affiche : current.affiche ?? old.affiche,
      variants: [...variants.values()],
    });
  }
  return [...entries.values()].sort((a, b) => a.titre.localeCompare(b.titre, "fr", { sensitivity: "base", numeric: true }));
}

export function mangaWatchTargets(entries: MangaEntry[]) {
  return entries.flatMap((entry) => entry.variants.flatMap((variant) => variant.langs.map((lang) => ({
    slug: entry.slug, variant: variant.key, lang: lang.code,
  })))).sort((a, b) => `${a.slug}/${a.variant}/${a.lang}`.localeCompare(`${b.slug}/${b.variant}/${b.lang}`));
}

export function mangaWatchBatch(entries: MangaEntry[], cursor: number, limit: number) {
  const targets = mangaWatchTargets(entries);
  if (!targets.length) return { targets: [], nextCursor: 0 };
  const start = Math.max(0, Math.floor(cursor || 0)) % targets.length;
  const size = Math.min(targets.length, Math.max(0, Math.floor(limit)));
  return {
    targets: Array.from({ length: size }, (_, i) => targets[(start + i) % targets.length]!),
    nextCursor: (start + size) % targets.length,
  };
}

/** Parcourt tous les sous-sitemaps du même site, y compris les index imbriqués. */
export async function collectMangaSitemaps(
  root: string,
  load: (url: string) => Promise<{ url: string; text: string } | null>,
  locations: (xml: string) => string[],
) {
  const documents: string[] = [];
  const visited = new Set<string>();
  const pending = [root];
  let failed = 0;
  let origin = new URL(root).origin;
  while (pending.length) {
    const group = pending.splice(0, 3).filter((url) => {
      if (visited.has(url)) return false;
      visited.add(url);
      return true;
    });
    const results = await Promise.all(group.map((url) => load(url).catch(() => null)));
    for (let i = 0; i < results.length; i++) {
      const result = results[i];
      if (!result) { failed++; continue; }
      if (group[i] === root) origin = new URL(result.url).origin;
      if (/<sitemapindex\b/i.test(result.text)) {
        const children = locations(result.text);
        if (!children.length) failed++;
        for (const raw of children) {
          try {
            const url = new URL(raw, result.url);
            if (url.origin === origin && url.protocol === "https:") {
              if (!visited.has(url.href)) pending.push(url.href);
            } else failed++;
          } catch { failed++; }
        }
      } else if (/<urlset\b/i.test(result.text)) documents.push(result.text);
      else failed++;
    }
  }
  return { xml: documents.join("\n"), documents: documents.length, failed };
}

/** La taille de page est observée, et non supposée constante à 48. */
export function mangaCataloguePageCount(total: unknown, firstPageSize: number): number | null {
  if (typeof total !== "number" && (typeof total !== "string" || !total.trim())) return null;
  const count = Number(total);
  if (!Number.isSafeInteger(count) || count < 0 || count < firstPageSize) return null;
  if (count === 0) return 1;
  return firstPageSize > 0 ? Math.ceil(count / firstPageSize) : null;
}

/** Une file stable, sans doublons, avec les versions manquantes en premier. */
export function createMangaSweep(keys: string[], known: ReadonlySet<string>, now: number): MangaSweepState {
  const unique = [...new Set(keys)];
  const pending = [...unique.filter(key => !known.has(key)), ...unique.filter(key => known.has(key))];
  return { pending, total: pending.length, checked: 0, cached: 0, failed: 0, newChapters: 0, startedAt: now, nextBatchAt: now };
}

export const MANGA_SWEEP_DELAY_MS = 15_000;

/** Ne retire que les versions réellement traitées; une interruption ne perd aucun titre. */
export function advanceMangaSweep(
  sweep: MangaSweepState,
  outcomes: Map<string, "checked" | "cached" | "failed">,
  newChapters: number,
  now: number,
  pause?: { reason: string; until: number },
): MangaSweepState {
  const handled = sweep.pending.filter(key => outcomes.has(key));
  const pending = sweep.pending.filter(key => !outcomes.has(key));
  return {
    ...sweep, pending,
    checked: sweep.checked + handled.filter(key => outcomes.get(key) === "checked").length,
    cached: sweep.cached + handled.filter(key => outcomes.get(key) === "cached").length,
    failed: sweep.failed + handled.filter(key => outcomes.get(key) === "failed").length,
    newChapters: sweep.newChapters + newChapters,
    nextBatchAt: pending.length ? Math.max(now + MANGA_SWEEP_DELAY_MS, pause?.until ?? 0) : now,
    pausedReason: pause?.reason,
  };
}

/** Seuls les nouveaux chapitres d'une version déjà connue comptent comme activité. */
export function newlyDetectedChapters(previous: { counts: Record<number, number> } | undefined, current: { chapters: number[] }): number[] {
  return previous ? current.chapters.filter(chapter => !previous.counts[chapter]) : [];
}

/** Derniers titres ou chapitres connus, sans confondre vérification et ajout. */
export function recentMangaEntries(entries: MangaEntry[], chapterDates: ReadonlyMap<string, number>, limit = 12, now = Date.now()) {
  const valid = (value: number | undefined) => typeof value === "number" && Number.isFinite(value) && value > 0 && value <= now ? value : 0;
  return entries.filter(entry => entry.variants.length > 0)
    .map(entry => ({ entry, activityAt: Math.max(valid(entry.addedAt), valid(chapterDates.get(entry.slug))) }))
    .filter(item => item.activityAt > 0)
    .sort((a, b) => b.activityAt - a.activityAt || a.entry.slug.localeCompare(b.entry.slug))
    .slice(0, limit);
}
