/**
 * Démarrage du serveur.
 *
 * ⚠ Ce fichier ne doit contenir AUCUN import vers `lib/` : Next compile son
 * contenu dans le bundle de l'instrumentation, y compris les `import()`
 * dynamiques, et embarquait donc `mongodb` (« Can't resolve 'net' », `crypto`,
 * `os` dans `next dev`).
 *
 * La veille des nouveautés (Franime / Anime-Sama) démarre à la place depuis
 * `src/lib/mongodb.ts`, au premier accès à la base : ce module-là est compilé
 * pour Node. Voir `ensureWatchLoop()` dans `src/lib/freshness.ts`.
 *
 * Désactivable avec `VEILLE_AUTO=0` ; l'intervalle se règle avec
 * `VEILLE_MINUTES` (10 par défaut).
 */
export async function register() {
  if (process.env.NODE_ENV !== "development" || process.env.NEXT_RUNTIME !== "nodejs") return;
  const port = Number(process.env.PORT);
  if (!Number.isInteger(port) || port < 1 || port > 65535) return;
  const host = globalThis as typeof globalThis & { cornHomeWarmed?: boolean };
  if (host.cornHomeWarmed) return;
  host.cornHomeWarmed = true;
  // Compiler l’accueil dès que Next écoute, sans bloquer le démarrage ni importer Mongo.
  setTimeout(() => {
    void fetch(`http://127.0.0.1:${port}/`, {
      redirect: "error", signal: AbortSignal.timeout(90_000),
    }).then(response => response.arrayBuffer()).catch(() => undefined);
  }, 200);
}
