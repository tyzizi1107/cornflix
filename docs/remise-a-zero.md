# Remise à zéro du contenu CornFlix

Les importateurs vidéo et le système de résolution/relayage HLS ont été retirés. Le répertoire `cornflix old` est une ancienne copie distincte et n'a pas été modifié. La synchronisation « Catalogue » importe les métadonnées publiques de Miaw et Anime-Sama, puis enrichit avec TMDB sans importer les flux vidéo. « Mangas » conserve le système de scans et la synchronisation manuelle ; les pages publiques lisent le catalogue manga enregistré sans le remplir automatiquement. Le calendrier conserve les métadonnées via TMDB et le catalogue local.

Pour purger les collections de contenu MongoDB, arrêter d'abord le serveur et les tâches de veille (et ne pas lancer l'ancienne copie). Puis, depuis le projet :

    npm run donnees:reset
    npm run donnees:reset -- --confirm

La base n'utilise que cinq collections : `accueil`, `catalogue`, `comptes`, `mangas` et `watchParties`. La première commande simule, la deuxième supprime les documents de contenu listés dans `scripts/reset-content.mjs` (champ `kind`), puis contrôle le nombre de documents restant. La commande ne supprime pas la base, les comptes, les sessions, les annonces, les avatars ni les préférences. Les progressions personnelles sont préservées par défaut ; si leur effacement est également souhaité, ajouter `--progress` à la commande confirmée. Ne pas relancer une synchronisation Manga avant d'avoir effectué la purge si vous souhaitez un catalogue vide.

Redémarrer ensuite avec `npm run dev` afin d'éliminer les anciennes données mises en mémoire.
