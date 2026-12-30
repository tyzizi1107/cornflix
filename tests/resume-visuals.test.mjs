import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resumeEpisodeNumber, resumeCatalogueEpisodeNumber, resumeAbsoluteEpisodeNumber, resumeFilmBackdrop } from '../src/lib/resume-visuals.mjs';
const episodes = Array.from({ length: 25 }, (_, i) => ({ episode_number: i + 1 }));
const counts = (...sizes) => sizes.map((episode_count, i) => ({ season_number: i + 1, episode_count }));
test('la reprise retrouve les images des épisodes numérotés depuis le début de la série', () => {
  assert.equal(resumeEpisodeNumber(episodes.slice(0, 20), 21, 2, counts(20)), 1);
  assert.equal(resumeEpisodeNumber(episodes, 77, 2, counts(76)), 1);
  assert.equal(resumeEpisodeNumber(episodes, 161, 8, counts(13, 25, 25, 25, 25, 25, 21)), 2);
  assert.equal(resumeEpisodeNumber(episodes, 2, 8, counts(13, 25, 25, 25, 25, 25, 21)), 2);
  assert.equal(resumeEpisodeNumber([{ episode_number: 161 }], 161, 8), 161);
});
test('n’invente pas de correspondance quand les saisons ne sont pas connues', () => {
  assert.equal(resumeEpisodeNumber(episodes, 161, 8, counts(13, 25)), null);
  assert.equal(resumeEpisodeNumber(episodes, 99, 2, counts(20)), null);
  assert.equal(resumeEpisodeNumber(episodes, 77, 2, [{ season_number: 0, episode_count: 76 }]), null);
});
test('le film utilise un véritable arrière-plan plutôt que son affiche redimensionnée', () => {
  const poster = 'https://image.tmdb.org/t/p/w500/poster.jpg';
  assert.equal(resumeFilmBackdrop('https://image.tmdb.org/t/p/original/poster.jpg', poster), null);
  assert.equal(resumeFilmBackdrop(poster, poster), null);
  assert.equal(resumeFilmBackdrop(null, poster), null);
  assert.equal(resumeFilmBackdrop('https://image.tmdb.org/t/p/w780/scene.jpg', poster), 'https://image.tmdb.org/t/p/w780/scene.jpg');
});
test('les cartes utilisent le premier chapitre ou son affiche de secours, jamais le poster pour un épisode', () => {
  const code = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
  assert.match(code('src/components/continue-watching.tsx'), /image=\{detail\?\.still \|\| \(isFilm\(anime.type\) \? resumeFilmBackdrop\(anime.banniere, anime.affiche\) : null\)\}/);
  assert.match(code('src/components/mangas/manga-continue-reading.tsx'), /image=\{manga.firstChapterImage \|\| manga.affiche \|\| null\}/);
  assert.match(code('src/components/mangas/manga-continue-reading.tsx'), /fallbackImage=\{manga.affiche/);
  assert.match(code('src/app/api/mangas/progress-details/route.ts'), /loadMangaCovers\(slugs, true\)/);
});

test('la reprise manga privilégie la première page et utilise uniquement une vraie affiche TMDB en repli', () => {
  const code = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
  const route = code('src/app/api/mangas/progress-details/route.ts');
  assert.match(route, /resolveMangaCover\(entry/);
  assert.match(route, /affiche: mangaTmdbPoster\(info, entry\?\.affiche\)/);
  assert.match(code('src/components/mangas/manga-continue-reading.tsx'), /cover=first-v5/);
  assert.match(code('src/lib/resume-metadata-cache.ts'), /area === "video" \? "" : "-v4"/);
  assert.match(code('src/components/mangas/manga-browser.tsx'), /fallbackPoster=\{fallbackPoster\}/);
  assert.match(code('src/app/mangas/[slug]/page.tsx'), /fallbackSrc=\{fallbackPoster\}/);
});

test('la reprise convertit un ancien rang relatif en numéro canonique et inversement', () => {
  const arc = Array.from({length: 25}, (_, i) => ({episode_number: 77 + i}));
  assert.equal(resumeEpisodeNumber(arc, 1, 2), 77);
  assert.equal(resumeEpisodeNumber(arc, 2, 2), 78);
  assert.equal(resumeEpisodeNumber(arc, 77, 2), 77);
  assert.equal(resumeEpisodeNumber(arc, 26, 2), null);
  assert.equal(resumeCatalogueEpisodeNumber(arc.map(ep => ({number: ep.episode_number})), 1), 77);
  assert.equal(resumeCatalogueEpisodeNumber([{number: 1, absoluteNumber: 77}], 77), 1);
  const code = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
  assert.match(code('src/components/continue-watching.tsx'), /entry.watchEpisode \?\? detail\?\.watchEpisode/);
  assert.match(code('src/components/embed-player.tsx'), /saveEpisode\(animeId, seasonSlug, seasonName, episodeNumber, played, seasonEpisodeNumber, legacyEpisode\)/);
  assert.match(code('src/app/watch/[...segments]/page.tsx'), /resumeCatalogueEpisodeNumber\(season.episodes, episodeNumber\)/);
});

test('la reprise anime produit le numéro absolu 77 même quand TMDB utilise le numéro 1', () => {
  assert.equal(resumeAbsoluteEpisodeNumber(episodes, 1, 2, counts(76)), 77);
  assert.equal(resumeAbsoluteEpisodeNumber(episodes, 2, 2, counts(76)), 78);
  assert.equal(resumeAbsoluteEpisodeNumber(episodes, 1, 2), null);
  assert.equal(resumeAbsoluteEpisodeNumber([{episode_number: 77}], 77, 2), 77);
});
