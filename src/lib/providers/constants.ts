/**
 * Constantes partagées client/serveur des providers (aucun module Node ici :
 * le lecteur importe `BROWSER_UA` pour les requêtes de sous-titres).
 */

// Version de Chrome volontairement « ancienne » : certains CDN (Vidzy) servent
// une playlist de variantes à la place de la playlist de segments dès que le
// User-Agent annonce une version de navigateur récente, et le lecteur échoue
// alors sur « Missing Target Duration ».
export const BROWSER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

export const BASE_HEADERS: Record<string, string> = {
  "User-Agent": BROWSER_UA,
  Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
  "Accept-Language": "fr-FR,fr;q=0.9,en-US;q=0.8,en;q=0.7",
};
