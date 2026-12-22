/**
 * En-têtes de source encodés dans UN paramètre d'URL (`h`).
 *
 * Pourquoi : les URLs du proxy portaient `referer=https%3A%2F%2F<site source>`
 * en clair, donc le nom du site apparaissait dans chaque requête de segment.
 * On l'encode dans un seul paramètre opaque.
 *
 * Ce n'est PAS un chiffrement : c'est un encodage base64 + inversion, sans
 * aucune prétention de secret. Il ne protège rien — il évite seulement
 * d'écrire le nom du site dans les URLs. Le proxy sait le relire.
 *
 * Module sans dépendance Node (`Buffer` n'existe pas dans le navigateur) :
 * il est appelé aussi bien par le serveur que par le lecteur.
 */

const KEY = "animevision-headers-v1";

/** Base64url sans `Buffer`, identique dans Node et dans le navigateur. */
function toBase64Url(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(value: string): string {
  const padded = value.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(padded + "=".repeat((4 - (padded.length % 4)) % 4));
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

/**
 * Encode `{referer, origin}` pour le paramètre `h`.
 * `null` quand il n'y a rien à transmettre.
 */
export function encodeProxyHeadersValue(headers: {
  referer?: string | null;
  origin?: string | null;
}): string | null {
  const entries: Array<[string, string]> = [];
  if (headers.referer) entries.push(["r", headers.referer]);
  if (headers.origin) entries.push(["o", headers.origin]);
  if (entries.length === 0) return null;
  const json = JSON.stringify(entries);
  const base64 = toBase64Url(json);
  return toBase64Url(`${KEY}|${base64.split("").reverse().join("")}`);
}

/** Relit ce qu'`encodeProxyHeadersValue` a écrit ; `{}` si la valeur est illisible. */
export function decodeProxyHeadersValue(value: string): { referer?: string; origin?: string } {
  try {
    const outer = fromBase64Url(value);
    if (!outer.startsWith(`${KEY}|`)) return {};
    const base64 = outer.slice(KEY.length + 1).split("").reverse().join("");
    const entries = JSON.parse(fromBase64Url(base64)) as Array<[string, string]>;
    const out: { referer?: string; origin?: string } = {};
    for (const [key, item] of entries) {
      if (key === "r") out.referer = item;
      if (key === "o") out.origin = item;
    }
    return out;
  } catch {
    return {};
  }
}

/**
 * Adresse cible rendue OPAQUE dans l'URL du proxy.
 *
 * Pourquoi : même proxifiée, l'adresse nommait le site source
 * (`…%2F%2F<site>.studio%2Fapi%2F…`, `…vidzy.org…`). Le proxy a maintenant
 * besoin d'une table pour savoir où aller, mais l'URL publique ne doit plus
 * rien dire.
 *
 * `u` est le jeton : base64url du chemin+query, inversé, précédé de la clé.
 * Il n'est pas déchiffrable sans savoir le lire — ce qui ne protège rien (le
 * code est ici), mais aucun nom de site n'est lisible à l'œil dans les logs ou
 * le panneau réseau.
 */
export function encodeProxyTarget(target: string): string {
  const parsed = (() => {
    try {
      const url = new URL(target);
      return `${url.host}${url.pathname}${url.search}`;
    } catch {
      return target;
    }
  })();
  const base64 = toBase64Url(parsed);
  return toBase64Url(`${KEY}|${base64.split("").reverse().join("")}`);
}

/** Relit une cible encodée ; `null` si le jeton est illisible. */
export function decodeProxyTarget(token: string): string | null {
  try {
    const outer = fromBase64Url(token);
    if (!outer.startsWith(`${KEY}|`)) return null;
    const base64 = outer.slice(KEY.length + 1).split("").reverse().join("");
    const value = fromBase64Url(base64);
    // Le protocole est décidé par le proxy (https par défaut, http si le CDN
    // n'en a pas), le jeton ne porte que `hôte/chemin?query`.
    return value;
  } catch {
    return null;
  }
}
