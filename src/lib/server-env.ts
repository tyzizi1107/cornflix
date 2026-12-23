import "server-only";

// Les identifiants sont lus à l’exécution, uniquement par les modules serveur.
type PrivateVariable =
  | "MONGODB_URI"
  | "TMDB_API_KEY"
  | "OMDB_API_KEY"
  | "MYMEMORY_EMAIL"
  | "VEILLE_TOKEN"
  | "CINESTREAM_EMAIL"
  | "CINESTREAM_PASSWORD";

export function serverEnv(name: PrivateVariable): string | undefined {
  return process.env[name];
}
