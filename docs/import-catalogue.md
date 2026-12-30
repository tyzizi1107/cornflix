# Import du catalogue CornFlix

Les fiches vidéo proviennent des listes publiques Miaw (films, séries, animés, différents tris) et du catalogue Anime-Sama. Les sitemaps publics accessibles complètent la découverte, avec leurs dates de mise à jour. Les scans et webcomics sont traités séparément par la synchronisation Mangas existante. TMDB ne possède pas un catalogue complet de mangas papier : une absence de correspondance ne doit pas produire de faux rapprochement.

## Exécution

1. Démarrer CornFlix (`npm run dev`). Les variables `MONGODB_URI`, `TMDB_API_KEY` et `VEILLE_TOKEN` doivent être configurées côté serveur.
2. Dans Administration > Synchronisation, cliquer sur Actualiser le catalogue. La page enchaîne les lots tant que les sources répondent. La pause prend effet après le lot en cours.
3. En terminal, `npm run catalogue:import` enchaîne les mêmes lots. `npm run catalogue:sync` ne demande qu'un lot, et `npm run veille:boucle` permet les actualisations périodiques. Pour les mangas, utiliser le bouton Actualiser les mangas.

Le checkpoint MongoDB dans `veille` et la file `catalogueImport` permettent de reprendre après fermeture. Les identifiants TMDB de Miaw créent des fiches locales immédiatement ; l'enrichissement ajoute titres, synopsis français, posters, bannières, genres, années, notes et distribution. Les titres sans correspondance certaine restent dans la file et sont signalés, sans inventer d'identifiant. Les corrections admin et les comptes sont conservés.

En cas de 403, 429 ou de réponse non reconnue, le parcours est suspendu (le délai Retry-After est respecté). Aucune tentative de contourner un contrôle d'accès. Une source inaccessible ou une pagination répétée ne permet pas de garantir l'exhaustivité réelle du catalogue ; vérifier les compteurs lors de l'import. Aucun lien de vidéo, lecteur, manifeste HLS ou média protégé n'est importé par ce module.
