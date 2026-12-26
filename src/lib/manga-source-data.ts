import type { MangaEntry, MangaVariant } from "./mangas-types";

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
      entries.set(current.slug, { ...current, addedAt: previous.length ? now : current.addedAt });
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

export function mangaWatchBatch(entries: MangaEntry[], cursor: number, limit: number) {
  const targets = entries.flatMap((entry) => entry.variants.flatMap((variant) => variant.langs.map((lang) => ({
    slug: entry.slug, variant: variant.key, lang: lang.code,
  })))).sort((a, b) => `${a.slug}/${a.variant}/${a.lang}`.localeCompare(`${b.slug}/${b.variant}/${b.lang}`));
  if (!targets.length) return { targets: [], nextCursor: 0 };
  const start = Math.max(0, Math.floor(cursor || 0)) % targets.length;
  const size = Math.min(targets.length, Math.max(0, Math.floor(limit)));
  return {
    targets: Array.from({ length: size }, (_, i) => targets[(start + i) % targets.length]!),
    nextCursor: (start + size) % targets.length,
  };
}
