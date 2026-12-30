/** Cache local des seules métadonnées publiques des cartes de reprise.
 * La progression et l'autorisation restent fournies par le compte connecté. */
const PREFIX = "cornflix.resume-display.v1";
const storageKey = (account: string, area: Area) => `${PREFIX}:${account}:${area}${area === "video" ? "" : "-v4"}`;
const MAX_AGE = 24 * 60 * 60_000;
type Area = "video" | "episode" | "manga";
export function readResumeMetadata<T>(account: string, area: Area): Record<string, T> {
  if (!account || typeof window === "undefined") return {};
  try {
    const raw = JSON.parse(localStorage.getItem(storageKey(account, area)) ?? "null");
    return raw && Date.now() - raw.at < MAX_AGE && raw.items && typeof raw.items === "object" && !Array.isArray(raw.items) ? raw.items : {};
  } catch { return {}; }
}
export function writeResumeMetadata<T>(account: string, area: Area, items: Record<string, T>) {
  if (!account || typeof window === "undefined") return;
  try {
    const bounded = Object.fromEntries(Object.entries(items).slice(0, 24));
    localStorage.setItem(storageKey(account, area), JSON.stringify({ at: Date.now(), items: bounded }));
  } catch { /* Cache facultatif. */ }
}
