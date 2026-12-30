import { NextResponse } from "next/server";
import { getSessionUserDocument, toSafeUser } from "@/lib/auth";
import { progressionVersApi, utilisateurVersApi } from "@/lib/api-localization";
import { mangaProgressVersApi } from "@/lib/manga-progress";

export const dynamic = "force-dynamic";

export async function GET() {
  const doc = await getSessionUserDocument();
  // Même lecture Mongo que l'authentification : pas de deuxième aller-retour
  // pour les reprises, et aucune donnée d'un autre compte.
  const bibliotheque = doc ? {
    video: {
      progression: Object.fromEntries(Object.entries(doc.watchProgress ?? {}).map(([id, entry]) => [id, progressionVersApi(entry)])),
      progressionSupprimeeLe: doc.watchProgressClearedAt ?? {},
    },
    manga: {
      progression: Object.fromEntries(Object.entries(doc.mangaProgress ?? {}).map(([slug, entry]) => [slug, mangaProgressVersApi({ ...entry, slug })])),
      progressionSupprimeeLe: doc.mangaProgressClearedAt ?? {},
    },
  } : null;
  return NextResponse.json(
    { utilisateur: utilisateurVersApi(doc ? toSafeUser(doc) : null), bibliotheque },
    { headers: { "Cache-Control": "private, no-store, max-age=0" } },
  );
}
