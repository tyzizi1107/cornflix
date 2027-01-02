// Workflow déterministe : aucun appel réseau, fichier ou base ici.
// Tout le travail non déterministe passe par les activités ci-dessous.
import { proxyActivities } from '@temporalio/workflow';

const { searchManualTmdb, enrichManualTmdb, importManualTmdb } = proxyActivities({
  startToCloseTimeout: '1 minute',
  retry: {
    initialInterval: '1 second',
    backoffCoefficient: 2,
    maximumAttempts: 5,
  },
});

/**
 * Import manuel d'une fiche TMDB, en trois étapes :
 * 1. recherche (ou fiche par identifiant/lien),
 * 2. enrichissement de la fiche,
 * 3. import dans le catalogue.
 */
export async function importTmdbTitle(input) {
  const kind = input?.kind ?? 'film';
  const query = String(input?.query ?? '').trim();
  const mode = input?.mode === 'id' ? 'id' : 'title';
  const page = Number.isInteger(input?.page) && input.page > 0 ? input.page : 1;
  if (!query) throw new Error('Titre ou identifiant TMDB requis.');

  const search = await searchManualTmdb(kind, query, mode, page);
  const first = Array.isArray(search?.items) ? search.items[0] : null;
  if (!first) throw new Error(`Aucune fiche TMDB trouvée pour « ${query} ».`);

  const enrichment = await enrichManualTmdb(kind, query, mode);
  const imported = await importManualTmdb(kind, first.tmdbId);
  return {
    tmdbId: first.tmdbId,
    title: enrichment.titre,
    href: imported.item.href,
    added: imported.item.added,
    created: imported.created,
    enrichment,
  };
}
