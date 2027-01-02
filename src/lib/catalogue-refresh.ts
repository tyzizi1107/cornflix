import { revalidatePath, revalidateTag } from "next/cache";
import { clearAnimeCaches } from "./animes";
import { clearLiveAdditionsCache } from "./live-additions";

/**
 * À appeler après un ajout, une restauration ou un retrait de fiche.
 * Purge les caches du catalogue et du rail « Ajouts récents », puis prévient
 * Next pour l'accueil et la fiche concernée.
 */
export function refreshCatalogueViews(href?: string | null): void {
  clearAnimeCaches();
  clearLiveAdditionsCache();
  revalidateTag("home-data");
  revalidatePath("/");
  if (href) revalidatePath(href);
}
