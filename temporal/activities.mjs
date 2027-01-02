// Activités Temporal : ré-exportent les vraies fonctions de l'import manuel TMDB.
// Le projet est en TypeScript : on importe les sources par leur chemin `.ts`,
// et `tsx` (utilisé par temporal:worker / temporal:start) exécute le tout.
// Les entrées et sorties ne contiennent aucun secret (type, titre, page, identifiant TMDB).
export {
  searchManualTmdb,
  enrichManualTmdb,
  importManualTmdb,
} from '../src/lib/manual-tmdb-import.ts';
