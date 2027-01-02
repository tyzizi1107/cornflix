export type PartyPlayback = {
  position: number;
  playing: boolean;
  rate: number;
};

export type PartyItem = { media: string; title: string; language?: "vf" | "vostfr" | "vo" };
export type PartyMember = {
  id: string;
  name: string;
  role: "host" | "cohost" | "guest";
  muted: boolean;
  online: boolean;
};
export type PartyMessage = { id: string; name: string; text: string; at: number };

export type PartySnapshot = PartyPlayback & PartyItem & {
  id: string;
  updatedAt: number;
  serverTime: number;
  me: string;
  controller: string;
  locked: boolean;
  members: PartyMember[];
  messages: PartyMessage[];
  queue: PartyItem[];
};

export const PARTY_ID = /^[a-f0-9]{32}$/;
export const PARTY_CODE = /^[a-f0-9]{10}$/i;
export const PARTY_CAPACITY = 10;

export function partyMediaPath(media: string) {
  try {
    const value: unknown = JSON.parse(media);
    if (!Array.isArray(value) || value.length !== 3) return null;
    const [id, season, episode] = value;
    if (typeof id !== "string" || !/^[\w-]{1,120}$/.test(id)) return null;
    if (typeof season !== "string" || !/^[\p{L}\p{M}\d_-]{1,120}$/u.test(season)) return null;
    if (!Number.isSafeInteger(episode) || episode < 1) return null;
    return `/regarder/${encodeURIComponent(id)}/${encodeURIComponent(season)}/${episode}`;
  } catch {
    return null;
  }
}

export function partyWatchHref(item: PartyItem, id: string) {
  const path = partyMediaPath(item.media);
  if (!path || !PARTY_ID.test(id)) return null;
  const query = new URLSearchParams({ party: id });
  if (item.language) query.set("lang", item.language);
  return `${path}?${query}`;
}

/** Ne jamais naviguer vers l’adresse collée. Seul l’identifiant sert à retrouver le salon. */
export function invitationCode(input: string) {
  let value = input.trim();
  if (value.includes("?")) {
    try {
      const url = new URL(value, "https://cornflix.invalid");
      value = url.searchParams.get("party") ?? url.searchParams.get("code") ?? "";
    } catch { return null; }
  }
  value = value.replace(/[\s-]/g, "").toLowerCase();
  return PARTY_CODE.test(value) || PARTY_ID.test(value) ? value : null;
}

export function partyItemFromHref(href: string, title: string, language?: PartyItem["language"]): PartyItem | null {
  try {
    const url = new URL(href, window.location.origin);
    const parts = url.pathname.split("/").map(decodeURIComponent);
    if (url.origin !== window.location.origin) return null;
    let media: string | null = null;
    if (parts.length === 5 && parts[1] === "regarder") {
      media = JSON.stringify([parts[2], parts[3], Number(parts[4])]);
    } else if (parts.length === 6 && parts[1] === "watch" && ["anime", "serie", "film"].includes(parts[2]!)) {
      const kind = parts[2]!;
      const season = kind === "film" ? "film" : `saison-${parts[4]}`;
      media = JSON.stringify([`${kind === "film" ? "movie" : "tv"}-${parts[3]}`, season, Number(parts[5])]);
    }
    if (!media || !partyMediaPath(media)) return null;
    const lang = url.searchParams.get("lang");
    return { media, title: title.trim().slice(0, 200), language: lang === "vf" || lang === "vostfr" || lang === "vo" ? lang : language };
  } catch { return null; }
}
