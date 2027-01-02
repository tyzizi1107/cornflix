/**
 * Démarre la veille automatique (catalogue, mangas, calendrier) au démarrage
 * du serveur. Désactivable avec CORNFLIX_AUTO_VEILLE=0.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  if (process.env.NEXT_PHASE === "phase-production-build") return;
  try {
    const { startAutoVeille } = await import("./lib/auto-veille");
    startAutoVeille();
  } catch (error) {
    console.error("[veille auto] démarrage impossible :", error instanceof Error ? error.message : error);
  }
}
