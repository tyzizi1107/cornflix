/**
 * Fabrication d'une URL de proxy pour un flux.
 *
 * Module À PART de `providers/index.ts` : celui-ci importe MongoDB (catalogue,
 * disponibilité) et ne peut pas être chargé par le navigateur. Le lecteur a
 * pourtant besoin de la même règle d'URL — et surtout du même encodage des
 * en-têtes de source. Une seule implémentation, deux appelants.
 */

import { encodeProxyHeadersValue, encodeProxyTarget } from "@/lib/proxy-headers";

export type ProxyStreamLike = {
  url: string;
  headers?: Record<string, string>;
};

/**
 * URL `/api/proxy` prête pour `<video>` ou hls.js.
 *
 * - l'URL cible est encodée COMPOSANT PAR COMPOSANT : `URLSearchParams`
 *   laisserait ses `&` bruts, tout ce qui suit deviendrait un paramètre de
 *   l'URL du CDN et le proxy répondrait 404 ;
 * - `Referer` et `Origin` partent encodés dans un seul paramètre `h` : à plat,
 *   le nom du site source apparaissait dans chaque requête de segment ;
 * - `User-Agent` reste lisible : il ne dit rien de la provenance.
 */
export function proxyUrlFor(
  stream: ProxyStreamLike,
  options: { raw?: boolean; master?: boolean; mp4?: boolean; abyss?: boolean; abyssChunk?: boolean } = {},
): string {
  const params = new URLSearchParams();
  // La cible part encodée dans `u` : l'URL du proxy ne nomme plus le site.
  // `url` reste accepté par le proxy pour les anciennes URLs déjà en cache.
  params.set("u", encodeProxyTarget(stream.url));
  const headers = stream.headers;
  if (headers) {
    const header = (name: string) =>
      Object.entries(headers).find(([key]) => key.toLowerCase() === name)?.[1];
    const packed = encodeProxyHeadersValue({ referer: header("referer"), origin: header("origin") });
    if (packed) params.set("h", packed);
    const userAgent = header("user-agent");
    if (userAgent) params.set("user-agent", userAgent);
  }
  if (options.mp4) params.set("format", "mp4");
  if (options.abyss) params.set("abyss", "1");
  if (options.abyssChunk) params.set("abyss", "chunk");
  if (options.raw) params.set("raw", "1");
  // Un master servi intact garde ses URI relatives : le navigateur les résout.
  if (options.master) params.set("raw", "1");
  // `params.toString()` ré-encoderait `%` en `%25` : l'URL cible doit arriver
  // telle quelle au proxy.
  return `/api/proxy?${params.toString().replace(/%25/g, "%")}`;
}
