/**
 * Les scans (mangas) publiés par Anime-Sama.
 *
 * Le catalogue et les pages de lecture viennent d'Anime-Sama : la liste des
 * œuvres est lue dans son sitemap (qui contient les URLs `/catalogue/<slug>/scan…`),
 * les titres et affiches dans son catalogue, puis les chapitres et les pages
 * sont demandés à ses endpoints `/s2/scans/…`.
 *
 * Les réponses sont mises en cache en mémoire et dans Mongo (`veille`) pour ne
 * pas refaire les 55 requêtes du catalogue à chaque visite.
 */

import { COLLECTIONS, getDb } from "./mongodb";
import { fetchText } from "./providers/types";
import type { MangaLanguage, MangaEntry, MangaScanMeta, MangaVariant } from "./mangas-types";

export type { MangaLanguage, MangaEntry, MangaScanMeta, MangaVariant } from "./mangas-types";

const SITE = "https://anime-sama.tv";
const LIST_MEMORY_TTL = 6 * 60 * 60 * 1000;
const LIST_STORE_TTL = 12 * 60 * 60 * 1000;
const SCAN_META_TTL = 30 * 60 * 1000;
const LIST_DOC_ID = "mangas-catalogue-v2";

type CardMeta = { titre: string; affiche: string | null; scanLike: boolean };

type CacheEntry<T> = { at: number; value: T };

let listCache: CacheEntry<MangaEntry[]> | null = null;
let listInflight: Promise<MangaEntry[]> | null = null;
const scanMetaCache = new Map<string, CacheEntry<MangaScanMeta>>();
const scanMetaInflight = new Map<string, Promise<MangaScanMeta | null>>();

function decodeHtml(value: string): string {
  const named: Record<string, string> = {
    amp: "&",
    quot: '"',
    apos: "'",
    lt: "<",
    gt: ">",
    nbsp: " ",
  };
  return value.replace(/&(#x?[\da-f]+|[a-z]+);/gi, (full, code: string) => {
    if (code.startsWith("#")) {
      const number = code[1]?.toLowerCase() === "x" ? Number.parseInt(code.slice(2), 16) : Number.parseInt(code.slice(1), 10);
      return Number.isFinite(number) ? String.fromCodePoint(number) : full;
    }
    return named[code.toLowerCase()] ?? full;
  });
}

function prettifySlug(slug: string): string {
  return slug
    .replace(/[-_]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .split(" ")
    .map((word, index) => {
      if (index > 0 && /^(de|du|des|la|le|les|et|a|au|aux|en|the|of|to|in|no|vs)$/i.test(word)) return word.toLowerCase();
      return word.charAt(0).toUpperCase() + word.slice(1);
    })
    .join(" ");
}

function variantLabel(key: string): string {
  if (key === "scan") return "Scans";
  const suffix = key.replace(/^scan[_-]?/i, "").replace(/[-_]+/g, " ").trim();
  if (!suffix) return "Scans";
  return suffix
    .split(" ")
    .map((word, index) => {
      if (index > 0 && /^(et|de|du|des|la|le|les|of|the|a|to|in)$/i.test(word)) return word.toLowerCase();
      return word.charAt(0).toUpperCase() + word.slice(1);
    })
    .join(" ");
}

function langLabel(code: string): string {
  if (code === "vf") return "VF";
  if (code === "va") return "VA";
  if (code === "vo") return "VO";
  if (code === "vostfr") return "VOSTFR";
  return code.toUpperCase();
}

function thumbUrl(raw: string | undefined, slug: string): string {
  if (raw) {
    try {
      const url = new URL(raw);
      const base = url.pathname.split("/").pop()?.replace(/\.[a-z0-9]+$/i, "");
      if (base && /(?:^|\.)(?:raw\.githubusercontent\.com|cdn\.jsdelivr\.net)$/i.test(url.hostname)) {
        return `https://cdn.jsdelivr.net/gh/Anime-Sama/IMG@img/contenu/thumb/${base}.webp`;
      }
      return raw;
    } catch {
      // URL invalide : on retombe sur le nom du slug.
    }
  }
  return `https://cdn.jsdelivr.net/gh/Anime-Sama/IMG@img/contenu/thumb/${slug}.webp`;
}

function parseSitemap(xml: string): Map<string, Map<string, Set<string>>> {
  const works = new Map<string, Map<string, Set<string>>>();
  for (const match of xml.matchAll(/<loc>\s*([^<]+?)\s*<\/loc>/g)) {
    const raw = match[1]!.trim();
    let url: URL;
    try {
      url = new URL(raw);
    } catch {
      continue;
    }
    const segments = url.pathname.split("/").filter(Boolean).map((segment) => {
      try {
        return decodeURIComponent(segment).toLowerCase();
      } catch {
        return segment.toLowerCase();
      }
    });
    if (segments[0] !== "catalogue" || segments.length < 4) continue;
    const slug = segments[1];
    if (!slug) continue;
    const variantIndex = segments.findIndex((segment, index) => index >= 2 && /^scan(?:[_-]|$)/i.test(segment));
    if (variantIndex < 0) continue;
    const variant = segments[variantIndex]!;
    if (!/^[a-z0-9._-]+$/i.test(variant)) continue;
    const lang = segments.slice(variantIndex + 1).find((segment) => /^(vf|va|vo|vostfr)$/i.test(segment));
    if (!lang) continue;
    let variants = works.get(slug);
    if (!variants) {
      variants = new Map();
      works.set(slug, variants);
    }
    let langs = variants.get(variant);
    if (!langs) {
      langs = new Set();
      variants.set(variant, langs);
    }
    langs.add(lang);
  }
  return works;
}

async function fetchSitemap(): Promise<string | null> {
  const response = await fetchText(`${SITE}/sitemap.xml`, {
    timeoutMs: 20_000,
    headers: { Accept: "application/xml,text/xml,*/*" },
  });
  return response?.ok ? response.text : null;
}

function parseCards(html: string, cards: Map<string, CardMeta>) {
  for (const chunk of html.split('<div class="as-carte as-carte-oeuvre"').slice(1)) {
    const slugMatch = /data-url="\/catalogue\/([^/"?#]+)\//.exec(chunk);
    if (!slugMatch) continue;
    const slug = slugMatch[1]!.toLowerCase();
    const nameMatch = /data-nom="([^"]*)"/.exec(chunk);
    const imageMatch = /data-img="([^"]*)"/.exec(chunk);
    const titre = decodeHtml(nameMatch?.[1] ?? "").replace(/\s+/g, " ").trim() || prettifySlug(slug);
    const rawImage = imageMatch?.[1] ? decodeHtml(imageMatch[1]) : undefined;
    const scanLike = /as-badge-(?:scan|webtoon)\b/.test(chunk);
    cards.set(slug, { titre, affiche: thumbUrl(rawImage, slug), scanLike });
  }
}

async function mapLimit<T, R>(items: T[], limit: number, task: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;
  const workers = Array.from({ length: Math.min(limit, Math.max(1, items.length)) }, async () => {
    while (cursor < items.length) {
      const index = cursor;
      cursor += 1;
      results[index] = await task(items[index]!);
    }
  });
  await Promise.all(workers);
  return results;
}

async function fetchFragmentPage(page: number): Promise<{ liste?: string; total?: number } | null> {
  // `type[]=Scans` renvoie les œuvres qui ont au moins un scan ou un webtoon
  // (1219 œuvres, 26 pages) : inutile de parcourir les 55 pages du catalogue complet.
  const response = await fetchText(`${SITE}/catalogue/fragment.php?type%5B%5D=Scans&page=${page}`, {
    timeoutMs: 12_000,
    headers: { Accept: "application/json" },
  });
  if (!response?.ok) return null;
  try {
    return JSON.parse(response.text) as { liste?: string; total?: number };
  } catch {
    return null;
  }
}

async function fetchCatalogueCards(): Promise<Map<string, CardMeta>> {
  const cards = new Map<string, CardMeta>();
  const first = await fetchFragmentPage(1).catch(() => null);
  if (!first?.liste) return cards;
  parseCards(first.liste, cards);
  const total = Number(first.total) || 0;
  const pages = Math.min(90, Math.max(1, Math.ceil(total / 48)));
  if (pages <= 1) return cards;
  const pageNumbers = Array.from({ length: pages - 1 }, (_, index) => index + 2);
  const results = await mapLimit(pageNumbers, 8, (page) => fetchFragmentPage(page).catch(() => null));
  for (const result of results) {
    if (result?.liste) parseCards(result.liste, cards);
  }
  return cards;
}

async function buildMangas(): Promise<MangaEntry[]> {
  const [sitemapXml, cards] = await Promise.all([
    fetchSitemap().catch(() => null),
    fetchCatalogueCards().catch(() => new Map<string, CardMeta>()),
  ]);
  if (!sitemapXml) return [];
  const works = parseSitemap(sitemapXml);
  const slugs = new Set<string>(works.keys());
  for (const [slug, card] of cards) {
    if (card.scanLike) slugs.add(slug);
  }
  const entries: MangaEntry[] = [];
  for (const slug of slugs) {
    const card = cards.get(slug);
    const variantsMap = new Map(works.get(slug) ?? []);
    // Le sitemap d'Anime-Sama omet parfois le scan de base (ex. Solo Leveling,
    // qui n'y a que ses spin-offs) : le catalogue, lui, indique l'œuvre comme
    // scan/webtoon. On ajoute alors la version `/scan/vf/` par défaut.
    if (card?.scanLike && !variantsMap.has("scan")) {
      variantsMap.set("scan", new Set(["vf"]));
    }
    if (!variantsMap.size) continue;
    const variants: MangaVariant[] = [...variantsMap.entries()]
      .map(([key, langs]) => ({
        key,
        label: variantLabel(key),
        langs: [...langs]
          .sort((a, b) => {
            const order = (code: string) => (code === "vf" ? 0 : code === "va" ? 1 : 2);
            return order(a) - order(b) || a.localeCompare(b);
          })
          .map((code): MangaLanguage => ({ code, label: langLabel(code) })),
      }))
      .sort((a, b) => {
        if (a.key === "scan") return -1;
        if (b.key === "scan") return 1;
        return a.label.localeCompare(b.label, "fr");
      });
    entries.push({
      slug,
      titre: card?.titre || prettifySlug(slug),
      affiche: card?.affiche ?? thumbUrl(undefined, slug),
      variants,
    });
  }
  entries.sort((a, b) => a.titre.localeCompare(b.titre, "fr", { sensitivity: "base", numeric: true }));
  return entries;
}

type StoredList = { _id: string; at: number; items: MangaEntry[] };

async function readStoredList(): Promise<CacheEntry<MangaEntry[]> | null> {
  try {
    const db = await getDb();
    const doc = await db.collection<StoredList>(COLLECTIONS.freshness).findOne({ _id: LIST_DOC_ID });
    if (!doc || !Array.isArray(doc.items) || !doc.items.length) return null;
    return { at: Number(doc.at) || 0, value: doc.items };
  } catch {
    return null;
  }
}

async function writeStoredList(items: MangaEntry[], at: number): Promise<void> {
  try {
    const db = await getDb();
    await db
      .collection<StoredList>(COLLECTIONS.freshness)
      .updateOne({ _id: LIST_DOC_ID }, { $set: { at, items } }, { upsert: true });
  } catch {
    // Le cache Mongo est facultatif : la liste reste en mémoire.
  }
}

export async function listMangas(): Promise<MangaEntry[]> {
  const now = Date.now();
  if (listCache && now - listCache.at < LIST_MEMORY_TTL) return listCache.value;
  if (listInflight) return listInflight;
  listInflight = (async () => {
    const stored = await readStoredList();
    if (stored && stored.value.length && now - stored.at < LIST_STORE_TTL) {
      listCache = stored;
      return stored.value;
    }
    const built = await buildMangas().catch(() => [] as MangaEntry[]);
    if (built.length) {
      listCache = { at: Date.now(), value: built };
      void writeStoredList(built, listCache.at);
      return built;
    }
    if (stored?.value.length) {
      listCache = stored;
      return stored.value;
    }
    return [];
  })().finally(() => {
    listInflight = null;
  });
  return listInflight;
}

export async function getMangaEntry(slug: string): Promise<MangaEntry | null> {
  const entries = await listMangas();
  return entries.find((entry) => entry.slug === slug) ?? null;
}

export function selectMangaVariant(
  entry: MangaEntry,
  requestedVariant?: string | null,
  requestedLang?: string | null,
): { variant: MangaVariant; lang: MangaLanguage } | null {
  if (!entry.variants.length) return null;
  const variant =
    entry.variants.find((item) => item.key === requestedVariant) ??
    entry.variants.find((item) => item.key === "scan") ??
    entry.variants[0]!;
  if (!variant.langs.length) return null;
  const lang =
    variant.langs.find((item) => item.code === requestedLang) ??
    variant.langs.find((item) => item.code === "vf") ??
    variant.langs[0]!;
  return { variant, lang };
}

async function parseChapters(oeuvre: string): Promise<{ chapters: number[]; counts: Record<number, number> }> {
  const response = await fetchText(
    `${SITE}/s2/scans/get_nb_chap_et_img.php?oeuvre=${encodeURIComponent(oeuvre)}`,
    { timeoutMs: 12_000, headers: { Accept: "application/json" }, redirect: "follow" },
  );
  if (!response?.ok) return { chapters: [], counts: {} };
  let payload: unknown;
  try {
    payload = JSON.parse(response.text);
  } catch {
    return { chapters: [], counts: {} };
  }
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return { chapters: [], counts: {} };
  const counts: Record<number, number> = {};
  for (const [key, value] of Object.entries(payload as Record<string, unknown>)) {
    const chapter = Number.parseInt(key, 10);
    const count = Number(value);
    if (!Number.isInteger(chapter) || chapter <= 0 || !Number.isFinite(count) || count <= 0) continue;
    counts[chapter] = Math.floor(count);
  }
  const chapters = Object.keys(counts)
    .map((value) => Number(value))
    .sort((a, b) => a - b);
  return { chapters, counts };
}

function parseVariantDisplay(html: string, variant: string, lang: string): string | null {
  const wanted = `/${variant}/${lang}`.toLowerCase();
  for (const option of html.matchAll(/<option[^>]*value=["']([^"']+)["'][^>]*>([\s\S]*?)<\/option>/gi)) {
    const value = (option[1] ?? "").split(/[?#]/)[0]!.replace(/\/+$/, "").toLowerCase();
    if (!value.endsWith(wanted)) continue;
    const label = decodeHtml((option[2] ?? "").replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
    if (label) return label;
  }
  return null;
}

export async function getMangaScanMeta(slug: string, variant: string, lang: string): Promise<MangaScanMeta | null> {
  const key = `${slug}/${variant}/${lang}`;
  const cached = scanMetaCache.get(key);
  if (cached && Date.now() - cached.at < SCAN_META_TTL) return cached.value;
  const inflight = scanMetaInflight.get(key);
  if (inflight) return inflight;
  const promise = (async () => {
    const page = await fetchText(
      `${SITE}/catalogue/${encodeURIComponent(slug)}/${encodeURIComponent(variant)}/${encodeURIComponent(lang)}/`,
      { timeoutMs: 15_000, headers: { Accept: "text/html" } },
    );
    if (!page?.ok) return null;
    const html = page.text;
    const oeuvreMatch = /<h1[^>]*id=["']titreOeuvre["'][^>]*>([\s\S]*?)<\/h1>/i.exec(html);
    // Anime-Sama lit `titreOeuvre.innerHTML` tel quel pour appeler
    // `get_nb_chap_et_img.php` : certains dossiers ont des espaces finaux
    // (« Innocent  », « Kingdom »…), il faut donc ne pas les rogner ici.
    const oeuvre = decodeHtml((oeuvreMatch?.[1] ?? "").replace(/<[^>]+>/g, ""));
    if (!oeuvre.trim()) return null;
    const titleMatch = /<title>([^<]*)<\/title>/i.exec(html);
    const pageTitle = decodeHtml(titleMatch?.[1] ?? "").replace(/\s+/g, " ").trim();
    const displayedTitle = pageTitle
      .replace(/\s*-\s*Scans\b.*$/i, "")
      .replace(/\s*\|\s*Anime-Sama.*$/i, "")
      .trim();
    const descMatch = /<meta[^>]*name=["']description["'][^>]*content=["']([^"']*)["']/i.exec(html);
    const rawDescription = decodeHtml(descMatch?.[1] ?? "").replace(/\s+/g, " ").trim();
    const descriptionMarker = "sur Anime-Sama.";
    const markerIndex = rawDescription.indexOf(descriptionMarker);
    const synopsis = markerIndex >= 0 ? rawDescription.slice(markerIndex + descriptionMarker.length).trim() || null : null;
    const imageMatch = /<meta[^>]*property=["']og:image["'][^>]*content=["']([^"']*)["']/i.exec(html);
    const image = imageMatch?.[1] ? decodeHtml(imageMatch[1]) : null;
    const { chapters, counts } = await parseChapters(oeuvre);
    const value: MangaScanMeta = {
      slug,
      variant,
      lang,
      titre: displayedTitle || oeuvre.trim(),
      oeuvre,
      synopsis,
      affiche: image,
      chapters,
      counts,
      variantLabel: parseVariantDisplay(html, variant, lang),
    };
    if (chapters.length) scanMetaCache.set(key, { at: Date.now(), value });
    return value;
  })()
    .catch(() => null)
    .finally(() => {
      scanMetaInflight.delete(key);
    });
  scanMetaInflight.set(key, promise);
  return promise;
}

/** Adresse de la page de scan sur Anime-Sama (servie au navigateur via `/api/mangas/image`). */
export function mangaPageSourceUrl(oeuvre: string, chapter: number, page: number): string {
  return `${SITE}/s2/scans/${encodeURIComponent(oeuvre)}/${chapter}/${page}.jpg`;
}

export function mangaChapterCount(meta: MangaScanMeta, chapter: number): number {
  return meta.counts[chapter] ?? 0;
}

export function clearMangaCache(): void {
  listCache = null;
  scanMetaCache.clear();
}

export const __mangasInternals = { parseSitemap, parseCards, prettifySlug, variantLabel, thumbUrl };
