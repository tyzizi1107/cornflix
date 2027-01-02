# Temporal — import manuel d'une fiche TMDB

## Processus choisi

Processus multi-étapes existant : **l'import manuel d'une fiche TMDB dans le catalogue**,
utilisé par l'administration (`src/app/api/admin/catalogue/tmdb/route.ts`).
Fonctions réelles exportées par `src/lib/manual-tmdb-import.ts`.

Étapes (activités Temporal), avec les pannes qui peuvent être réessayées :

1. `searchManualTmdb(kind, query, mode, page)` — recherche TMDB (ou fiche par identifiant/lien)
   et vérifie si la fiche est déjà dans le catalogue. Panne réessayable : TMDB indisponible,
   limite de débit (429), coupure réseau, MongoDB momentanément indisponible.
2. `enrichManualTmdb(kind, query, mode)` — récupère la fiche complète TMDB (titre, affiche,
   bannière, logo, genres, autres noms). Panne réessayable : TMDB indisponible, réponse
   incomplète, coupure réseau.
3. `importManualTmdb(kind, tmdbId)` — écrit la fiche dans la collection `catalogue`
   (upsert par `id`, restaure une fiche retirée par l'admin). Panne réessayable : MongoDB
   indisponible, conflit d'écriture concurrente.

Le workflow `importTmdbTitle` enchaîne ces trois activités dans `temporal/workflows.mjs`.
Il reste déterministe : aucun appel réseau, fichier ou base de données dans le workflow ;
tout est dans les activités.

## What Temporal does

When a step fails, Temporal retries it. When the process crashes, the workflow resumes from the last saved step instead of starting over. Temporal calls this durable execution, and it is open source (MIT).

## Fichiers

- `temporal/README.md` — ce plan et le guide.
- `temporal/activities.mjs` — activités qui ré-exportent les vraies fonctions de
  `src/lib/manual-tmdb-import.ts` (import TypeScript par son chemin `.ts`, exécuté par `tsx`).
  Les données passées aux activités ne contiennent ni secret, ni jeton, ni mot de passe :
  seulement le type (`film`/`serie`/`anime`), le titre recherché, la page et l'identifiant TMDB.
- `temporal/workflows.mjs` — le workflow `importTmdbTitle`, avec `proxyActivities` et sa
  politique de retry (`initialInterval: '1 second'`, `backoffCoefficient: 2`,
  `maximumAttempts: 5`, `startToCloseTimeout: '1 minute'`).
- `temporal/worker.mjs` — le worker (`NativeConnection.connect` + `Worker.create`) qui écoute
  la file `cornflix-tmdb-import` et exécute les activités réelles.
- `temporal/starter.mjs` — le starter (`Client` + `workflow.execute`) qui lance le workflow.
- `temporal/server.mjs` — serveur Temporal local avec Web UI (développement seulement,
  historique en mémoire).
- `temporal/check.mjs` — test isolé (`node:test`) avec `TestWorkflowEnvironment.createLocal`
  et des activités factices aux vrais noms ; aucune vraie activité, aucun vrai service.

Tous les fichiers de `temporal/` sont du JavaScript pur (`.mjs`), même dans ce projet
TypeScript : `tsconfig.json` n'inclut que `**/*.ts` et `**/*.tsx`, donc `temporal/` n'entre
pas dans le build `tsc`.

## Commandes développeur

- `npm run temporal:test` — lance le test isolé (`node temporal/check.mjs`) sur un serveur
  Temporal local téléchargé par le SDK. Il ne touche ni TMDB, ni MongoDB, ni les activités
  réelles.
- `npm run temporal:server` — démarre le serveur Temporal local et sa Web UI sur
  http://localhost:8233 (à laisser tourner dans un terminal).
- `npm run temporal:worker` — démarre le worker qui exécute les activités réelles.
- `npm run temporal:start` — lance un workflow d'import. **Attention : le starter exécute de
  vrais appels** (TMDB et MongoDB) via les activités réelles.

Exemple dans trois terminaux :

```bash
# terminal 1
npm run temporal:server
# terminal 2
npm run temporal:worker
# terminal 3
npm run temporal:start -- film "Mon film" title 1
```

La Web UI du serveur local : http://localhost:8233

## Effets réels du starter

Le starter ne fait pas de simulation : avec le worker lancé, il exécute
`searchManualTmdb`, `enrichManualTmdb` et `importManualTmdb`, donc des appels réels à TMDB
(nécessite la clé TMDB déjà configurée pour l'application) et une écriture réelle dans la
collection `catalogue` de MongoDB. Il peut créer une fiche visible sur le site.

## Idempotence

`importManualTmdb` fait un upsert par `id` de fiche (`catalogue_import_id`, index unique) :
réessayer l'activité après une panne ne crée pas de doublon. L'API TMDB n'accepte pas de clé
d'idempotence ; les activités de recherche et d'enrichissement sont en lecture seule.
Les entrées et résultats enregistrés dans l'historique Temporal ne contiennent aucun secret.

## Application inchangée

Aucun fichier de l'application (`src/`, `scripts/`, `tests/`, configuration Next.js) n'est
modifié. Le workflow et les activités vivent dans `temporal/` et ne sont pas encore branchés
dans les routes de l'application ; pour les utiliser dans le produit, il faudra relier une
route à `temporal/starter.mjs` ou au client Temporal.

## Pour aller plus loin

Tutoriels TypeScript officiels : https://learn.temporal.io/getting_started/typescript/
