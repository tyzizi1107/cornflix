import type { CalendarEntry } from "./calendar";

export type PlanningCalendarItem = { dayIndex: number; entry: CalendarEntry; isVf: boolean };

function decode(value: string): string {
  const entities: Record<string, string> = { amp: "&", quot: '"', apos: "'", lt: "<", gt: ">", nbsp: " ", rsquo: "’", eacute: "é", egrave: "è", oelig: "œ" };
  return value.replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (whole, code: string) => {
    if (code[0] === "#") {
      const n = code[1].toLowerCase() === "x" ? parseInt(code.slice(2), 16) : Number(code.slice(1));
      return n >= 0 && n <= 0x10ffff ? String.fromCodePoint(n) : whole;
    }
    return entities[code.toLowerCase()] ?? whole;
  });
}
function attrs(tag: string): Record<string, string> {
  return Object.fromEntries([...tag.matchAll(/\s([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g)]
    .map(m => [m[1].toLowerCase(), decode(m[2] ?? m[3] ?? m[4] ?? "")]));
}
/** Parse uniquement les cartes datées du planning hebdomadaire, sans demander les pages des chapitres. */
export function parseAnimeSamaPlanning(html: string, weekStart: string): PlanningCalendarItem[] {
  const tags = [...html.matchAll(/<div\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi)];
  const rows = new Set<number>();
  const items: PlanningCalendarItem[] = [];
  const seen = new Set<string>();
  let dayIndex = -1;
  let dateMatches = false;
  let datedRows = 0;
  let scanCards = 0;
  const end = html.search(/<h[1-4]\b[^>]*>\s*(?:Œ|&OElig;|Oe)uvres en cours sans jours fixes/i);
  for (let i = 0; i < tags.length; i++) {
    const match = tags[i];
    if (end >= 0 && match.index! > end) break;
    const a = attrs(match[0]);
    const classes = new Set((a.class ?? "").split(/\s+/));
    if (classes.has("selectedRow") && /^[0-6]$/.test(a.id ?? "")) {
      dayIndex = Number(a.id);
      rows.add(dayIndex);
      // Certains chapitres sans heure utilisent un data-debut de la veille.
      // La date affichée dans la colonne est la seule référence fiable.
      const date = new Date(`${weekStart}T12:00:00Z`);
      date.setUTCDate(date.getUTCDate() + dayIndex);
      const header = html.slice(match.index! + match[0].length, match.index! + match[0].length + 1500);
      const label = /<p\b[^>]*>\s*(\d{1,2})\/(\d{1,2})\s*<\/p>/i.exec(header);
      dateMatches = Boolean(label && Number(label[1]) === date.getUTCDate() && Number(label[2]) === date.getUTCMonth() + 1);
      if (dateMatches) datedRows++;
      continue;
    }
    const isScan = classes.has("as-carte-scan") || a["data-card-type"]?.toLowerCase() === "scan";
    const isAnime = classes.has("as-carte-anime") || a["data-card-type"]?.toLowerCase() === "anime";
    if (dayIndex < 0 || !dateMatches || (!isScan && !isAnime)) continue;
    scanCards++;
    const path = /^\/catalogue\/([a-z0-9._-]+)\/([a-z0-9_-]+)\/(vf|va|vo|vostfr|vcn|vastfr)\/?$/i.exec(a["data-lien"] ?? "");
    if (!path || !a["data-nom"]?.trim()) continue;
    const [, slug, variant, rawLang] = path;
    if (isScan && !/^scan(?:[-_]|$)/i.test(variant)) continue;
    let lang = (a["data-carte-langue"] || rawLang).toLowerCase();
    const isPostponed = classes.has("pl-reporte") || /reporté/i.test(a["data-etat-db"] ?? "");
    const released = /^sorti$/i.test(a["data-etat-db"] ?? "");
    // Le premier lien contient toutes les informations de la carte. Ne pas lire les badges d'une autre carte.
    const linkEnd = html.indexOf("</a>", match.index! + match[0].length);
    if (linkEnd < 0) continue;
    const card = html.slice(match.index!, linkEnd);
    if (!a["data-carte-langue"]) {
      const flag = [...card.matchAll(/<img\b[^>]*>/gi)].map(m => attrs(m[0]).alt).find(v => /^(VF|VA|VO|VOSTFR|VCN|VASTFR)$/i.test(v ?? ""));
      if (flag) lang = flag.toLowerCase();
    }
    const labels = [...card.matchAll(/<span\b([^>]*)>([^<]*)<\/span>/gi)]
      .map(m => attrs(`<span ${m[1]}>`)["data-long"] ?? decode(m[2].trim()))
      .filter(Boolean);
    if (isAnime && !isScan) {
      // La saison visible n'est pas forcément le numéro technique du chemin.
      const label = labels.find(s => /^(?:s(?:aison)?\.?\s*\d+|p(?:artie)?\.?\s*\d+)/i.test(s ?? ""));
      const parts = label?.match(/^(s(?:aison)?|p(?:artie)?)\.?\s*(\d+)\s*[·•:\-]\s*(?:(?:épisode|episode|ép|ep)\.?\s*)?(\d+(?:[.,]\d+)?(?:\s*[-–]\s*\d+)?)/i);
      if (!parts) continue;
      const season = `${parts[1].toLowerCase().startsWith("p") ? "Partie" : "Saison"} ${parts[2]}`;
      const episode = parts[3];
      const id = `planning-${slug}-${variant}-${lang}`;
      const key = `${dayIndex}:${id}:${episode}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const poster = [...card.matchAll(/<img\b[^>]*>/gi)].map(m => attrs(m[0]).src)
        .find(src => /^https:\/\//i.test(src ?? ""));
      items.push({ dayIndex, isVf: lang === "vf", entry: {
        id, titre: a["data-nom"].trim(), affiche: poster ?? null, mediaType: "anime", eventType: "episode",
        genres: ["Anime"], synopsis: "", season, episode, episodeTitle: null, episodeStill: null,
        time: null, startMinutes: Number.MAX_SAFE_INTEGER, planningSource: "anime-sama", planningSlug: slug,
        releaseLang: lang, ...(released && !isPostponed ? { disponible: true } : {}),
        ...(isPostponed ? { reporte: true } : {}),
      } });
      continue;
    }
    const info = labels.find(s => /^chapitres?\s+/i.test(s ?? ""));
    const chapter = info?.replace(/^chapitres?\s+/i, "").trim();
    if (!chapter || !/^\d/.test(chapter)) continue;
    const mediaType = a["data-webtoon"] === "1" || /\bas-badge-webtoon\b/.test(card) ? "webcomic" : "scan";
    const id = `manga-${slug}/${variant}/${lang}`;
    const key = `${dayIndex}:${id}:${chapter}`;
    if (seen.has(key)) continue;
    seen.add(key);
    items.push({ dayIndex, isVf: lang === "vf", entry: {
      id, titre: a["data-nom"].trim(), affiche: null, mediaType, eventType: "chapter",
      genres: [mediaType === "webcomic" ? "Webcomic" : "Scan"], synopsis: "", season: null, episode: chapter,
      episodeTitle: null, episodeStill: null, time: null, startMinutes: Number.MAX_SAFE_INTEGER,
      mangaSlug: slug, mangaVariant: variant, mangaLang: lang, planningSource: "anime-sama",
      disponible: classes.has("pl-sorti") ? true : undefined,
      ...(isPostponed ? { reporte: true } : {}),
    } });
  }
  if (rows.size !== 7) throw new Error("Planning Anime-Sama incomplet (jours manquants).");
  if (!items.length) throw new Error(`Aucune sortie du planning reconnue (${datedRows}/7 dates, ${scanCards} cartes)`);
  return items;
}

/** Compatibilité avec les tests et les consommateurs exclusivement manga. */
export function parseMangaPlanning(html: string, weekStart: string): PlanningCalendarItem[] {
  return parseAnimeSamaPlanning(html, weekStart).filter(({ entry }) => entry.eventType === "chapter");
}
