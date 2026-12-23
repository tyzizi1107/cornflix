import { NextResponse } from "next/server";

import type { AnimeLanguage } from "@/lib/anime-types";
import { fetchText } from "@/lib/providers/types";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 40;

/**
 * GET /api/miaw/master?url=<master HLS de Miaw>
 *   → { languages, qualities }
 *
 * Miaw n'a qu'un lecteur par épisode, et ce lecteur sert un master HLS dont les
 * variantes portent la résolution (`RESOLUTION=1280x720`) et les pistes audio
 * (`NAME="Français"`, `NAME="日本語"`). C'est tout ce dont le lecteur a besoin :
 * la langue n'est pas une autre source, c'est une piste du même fichier, et la
 * « source » devient un choix de qualité.
 *
 * Le master est lu ici (le CDN exige le Referer de Miaw) puis mis en cache :
 * une seule requête par épisode.
 */

type MasterInfo = {
  /** Langues réellement proposées par le fichier. */
  languages: AnimeLanguage[];
  /** Qualités disponibles, de la meilleure à la moins bonne. */
  qualities: Array<{ label: string; height: number; bandwidth: number }>;
};

const cache = new Map<string, { at: number; info: MasterInfo }>();
const TTL = 30 * 60_000;

/** `1280x720` → 720 ; `640x360` → 360. */
function heightOf(resolution: string): number {
  const match = /(\d+)x(\d+)/.exec(resolution);
  return match ? Number(match[2]) : 0;
}

/** `Français` / `日本語` / code `fr` → langue du site. */
function languageOf(name: string, lang: string): AnimeLanguage | null {
  const label = `${name} ${lang}`.toLowerCase();
  if (/\bja\b|japon|日本/.test(label)) return "vostfr";
  if (/\bfr\b|français|francais/.test(label)) return "vf";
  return null;
}

function parseMaster(body: string): MasterInfo {
  const languages = new Set<AnimeLanguage>();
  for (const line of body.split("\n")) {
    if (!line.startsWith("#EXT-X-MEDIA:TYPE=AUDIO")) continue;
    const name = /NAME="([^"]*)"/.exec(line)?.[1] ?? "";
    const lang = /LANGUAGE="([^"]*)"/.exec(line)?.[1] ?? "";
    const value = languageOf(name, lang);
    if (value) languages.add(value);
  }
  const byHeight = new Map<number, { label: string; height: number; bandwidth: number }>();
  const lines = body.split("\n");
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!;
    if (!line.startsWith("#EXT-X-STREAM-INF")) continue;
    const resolution = /RESOLUTION=(\d+x\d+)/.exec(line)?.[1] ?? "";
    const bandwidth = Number(/BANDWIDTH=(\d+)/.exec(line)?.[1] ?? 0);
    const height = heightOf(resolution);
    if (!height) continue;
    // Une variante audio seule (BANDWIDTH ~70 kb/s) n'est pas une qualité vidéo.
    if (bandwidth > 0 && bandwidth < 150_000) continue;
    // Libellés ronds : un encodage « 864x488 » est du 480p, pas du 488p.
    const label = height >= 1080 ? "1080p" : height >= 720 ? "720p" : height >= 480 ? "480p" : "360p";
    const current = byHeight.get(height);
    if (!current || bandwidth > current.bandwidth) byHeight.set(height, { label, height, bandwidth });
  }
  return {
    languages: [...languages],
    qualities: [...byHeight.values()].sort((a, b) => b.height - a.height),
  };
}

export async function GET(request: Request) {
  const target = new URL(request.url).searchParams.get("url");
  if (!target || !/^https?:\/\//i.test(target)) {
    return NextResponse.json({ error: "Paramètre « url » requis." }, { status: 400 });
  }
  const hit = cache.get(target);
  if (hit && Date.now() - hit.at < TTL) return NextResponse.json(hit.info);

  try {
    const response = await fetchText(target, {
      // Le CDN de Miaw refuse de servir un master sans le Referer du site.
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
        Referer: "https://miaw.tv/",
        Accept: "*/*",
      },
      redirect: "follow",
      timeoutMs: 12_000,
    });
    if (!response?.ok) return NextResponse.json({ languages: [], qualities: [] } satisfies MasterInfo);
    const info = parseMaster(response.text);
    // Un fichier sans variante de qualité reste jouable : on ne met en cache
    // que ce qui a du sens.
    if (info.qualities.length > 0 || info.languages.length > 0) cache.set(target, { at: Date.now(), info });
    return NextResponse.json(info);
  } catch {
    return NextResponse.json({ languages: [], qualities: [] } satisfies MasterInfo);
  }
}
