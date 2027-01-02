import { resolveCardDisplay } from "@/lib/card-display";
import type { Metadata } from "next";
import { watchSourceDetail } from "@/lib/watch-data";
import { HeroPlaceholder, MangaPlaceholders } from "@/components/page-placeholders";
import { Suspense } from "react";
import { HomeRanking } from "@/components/home-ranking";
import { getWeeklyRanking } from "@/lib/weekly-ranking-data";
import { WEEKLY_RANKING_TITLE } from "@/lib/weekly-ranking";
import { cachedHomeLayout } from "@/lib/home-layout";
import { homePins, catalogueNewReleases, homeCatalogueSample } from "@/lib/catalogue-plan";
import { emptyLayout } from "@/lib/home-editor";
import { AnimeCard } from "@/components/anime-card";
import { CalendarTeaser } from "@/components/calendar/calendar-teaser";
import { ContinueWatching } from "@/components/continue-watching";
import { MangaContinueReading } from "@/components/mangas/manga-continue-reading";
import { MangaRecommendations } from "@/components/mangas/manga-recommendations";
import { LiveRecentAdditions } from "@/components/live-recent-additions";
import { getCuratedAdditions, getLiveRecentAdditions, type LiveAddition } from "@/lib/live-additions";
import { orderRecentAdditions } from "@/lib/live-additions-parser.mjs";
import { getRecentMangaAdditions } from "@/lib/manga-recommendations";
import { HeroCarousel, type HeroItem } from "@/components/hero";
import { HomePromo, promoTiles } from "@/components/home-promo";
import { HomeSections } from "@/components/home-sections";
import { SectionRow } from "@/components/section-row";
import { classifyMediaType, isFilm, firstPlayable, watchHref, type AnimeSummary } from "@/lib/anime-types";
import { filterAvailable, getHomeData } from "@/lib/animes";
import { shelfSectionId, type HomeSectionId } from "@/lib/home-sections";
import { unstable_cache } from "next/cache";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "CornFlix · Accueil" };

const cachedPins = unstable_cache(homePins, ["home-pins"], {
  revalidate: 300, tags: ["home-layout", "home-data"],
});

// Les rubriques de l'accueil ne lisent qu'un échantillon borné du catalogue,
// mémorisé 5 minutes (et invalidé par le tag home-data).
const cachedHomeCatalogue = unstable_cache(
  (extraIds: string[]) => homeCatalogueSample(extraIds),
  ["home-catalogue-sample-v2"],
  { revalidate: 300, tags: ["home-data"] },
);

const cachedWeeklyRanking = unstable_cache(
  getWeeklyRanking,
  ["home-weekly-ranking-v2"],
  { revalidate: 1800, tags: ["home-data"] },
);

export default async function HomePage() {
  const [home, layout] = await Promise.all([
    getHomeData().catch(error => {
      console.warn("[accueil] Données générales indisponibles :", error instanceof Error ? error.message : String(error));
      return { featured: [], recent: [], trending: [], heroPool: [] } as Home;
    }),
    cachedHomeLayout().catch(() => emptyLayout),
  ]);
  // Les rubriques du compte et les nouveautés ne dépendent pas du catalogue
  // complet. Les autres disposent d'une sélection de secours immédiatement.
  const fallback = selectShelves(home, layout, [...new Map([...home.recent, ...home.heroPool].map(item => [item.id, item])).values()]);
  const pending = loadHomeShelves(home, layout, fallback);
  return (
    <main className="overflow-hidden pb-20">
      <Suspense fallback={<HeroPlaceholder />}>
        <HomeHeroWithPins home={home} layout={layout} />
      </Suspense>
      <Shelves layout={layout} pending={pending} fallback={fallback} />
    </main>
  );
}

async function HomeHeroWithPins({ home, layout }: { home: Home; layout: typeof emptyLayout }) {
  let pins = await filterAvailable(await cachedPins(layout.hero).catch(() => []));
  if (pins.length !== layout.hero.length) {
    const known = new Map([...home.heroPool, ...home.recent, ...pins].map(item => [item.id, item]));
    pins = layout.hero.flatMap(id => known.get(id) ?? []);
  }
  return <HomeHero pool={home.heroPool ?? home.featured ?? home.trending} pins={pins} />;
}

type Home = Awaited<ReturnType<typeof getHomeData>>;
type Row = { title: string; items: AnimeSummary[]; href?: string };

/** Identifiants explicitement choisis dans la mise en page de l'accueil. */
function layoutCatalogueIds(layout: typeof emptyLayout): string[] {
  const ids = new Set<string>();
  for (const section of layout.sections) for (const id of section.ids ?? []) if (id) ids.add(id);
  for (const row of layout.shelves) for (const id of row.ids ?? []) if (id) ids.add(id);
  return [...ids].sort();
}

// Seul un échantillon borné et mémorisé du catalogue est lu pour construire les
// rubriques : plus de parcours des 25 000 fiches à chaque rendu de l'accueil.
async function loadHomeShelves(home: Home, layout: typeof emptyLayout, fallback: ReturnType<typeof selectShelves>) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      cachedHomeCatalogue(layoutCatalogueIds(layout)).then((items) => filterHomeShelves(selectShelves(home, layout, items))),
      new Promise<ReturnType<typeof selectShelves>>(resolve => {
        timer = setTimeout(() => {
          console.warn("[accueil] Catalogue lent : affichage de la sélection de secours.");
          resolve(fallback);
        }, 6_000);
      }),
    ]);
  } catch (error) {
    console.warn("[accueil] Rubriques du catalogue indisponibles :", error instanceof Error ? error.message : String(error));
    return fallback;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function selectShelves(home: Home, layout: typeof emptyLayout, items: AnimeSummary[]) {
  const byId = new Map(items.map((item) => [item.id, item]));
  const resolve = (ids: string[]) => ids.flatMap((id) => byId.get(id) ?? []);
  const ranked = (items.length ? items : home.trending)
    .filter((item) => item.affiche && item.score > 0)
    .sort((a, b) => b.score - a.score);
  const kind = (item: AnimeSummary) => classifyMediaType(isFilm(item.type) ? "movie" : "tv", item.genres);
  const formats = [
    ["film", "Films"],
    ["serie", "Séries"],
    ["anime", "Animes"],
  ] as const;
  // Conserve la sélection habituelle des autres rubriques de découverte.
  const groups = [
    { label: "Tout", items: ranked.slice(0, 10) },
    ...formats.map(([type, label]) => ({
      label,
      items: ranked.filter((item) => kind(item) === type).slice(0, 10),
    })),
  ].filter((group) => group.items.length);
  const sectionMap = new Map(layout.sections.map((section) => [section.id, section]));
  const explicitTitle = (id: HomeSectionId) => sectionMap.get(id)?.title?.trim() || undefined;
  const titleFor = (id: HomeSectionId, fallback: string) => explicitTitle(id) ?? fallback;
  const customIds = (id: HomeSectionId) => sectionMap.get(id)?.ids ?? [];
  const used = new Set([...groups.flatMap((group) => group.items), ...home.recent].map((item) => item.id));
  function shelf(title: string, items: AnimeSummary[], href?: string): Row | null {
    return items.length ? { title, items, href } : null;
  }
  function discover(title: string, matches: (item: AnimeSummary) => boolean, href?: string) {
    const picks = ranked.filter((item) => !used.has(item.id) && matches(item)).slice(0, 12);
    if (picks.length < 3) return null;
    picks.forEach((item) => used.add(item.id));
    return shelf(title, picks, href);
  }
  const currentYear = new Date().getFullYear();
  const discoverDefs: Array<{
    id: HomeSectionId;
    title: string;
    matches: (item: AnimeSummary) => boolean;
    href?: string;
  }> = [
    {
      id: "topRated",
      title: "Les mieux notés",
      matches: () => true,
      href: "/catalogue?sort=note",
    },
    {
      id: "recentMovies",
      title: "Films récents",
      matches: (item) => isFilm(item.type) && Number(item.date?.slice(0, 4)) >= currentYear - 4,
      href: "/catalogue?type=film&sort=recent",
    },
    {
      id: "discoverClassics",
      title: "Les classiques du cinéma",
      matches: (item) => isFilm(item.type) && /^(19|200)/.test(item.date),
    },
    {
      id: "discoverAction",
      title: "Action et aventure",
      matches: (item) => item.genres.some((g) => /action|aventure|guerre|arts martiaux/i.test(g)),
      href: "/catalogue?genre=Action",
    },
    {
      id: "discoverSciFi",
      title: "Cap sur la science-fiction",
      matches: (item) => item.genres.some((g) => /science.fiction|sci.fi/i.test(g)),
    },
    {
      id: "discoverAnime",
      title: "L’univers des animes",
      matches: (item) => kind(item) === "anime",
      href: "/catalogue?type=anime",
    },
  ];
  const discoverSections: Record<string, Row> = {};
  for (const def of discoverDefs) {
    const title = titleFor(def.id, def.title);
    const custom = customIds(def.id);
    if (custom.length) {
      const picks = resolve(custom);
      if (picks.length) {
        discoverSections[def.id] = shelf(title, picks, def.href);
        continue;
      }
    }
    if (ranked.length <= 30) continue;
    const content = discover(title, def.matches, def.href);
    if (content) discoverSections[def.id] = content;
  }
  const shelfSections: Record<string, Row> = {};
  for (const row of layout.shelves) {
    const items = resolve(row.ids);
    const content = row.enabled ? shelf(row.title, items) : null;
    if (content) shelfSections[shelfSectionId(row.id)] = content;
  }
  const promoCustom = resolve(customIds("promo"));
  const calendarCustom = resolve(customIds("calendar"));
  return { promoCustom, calendarCustom, tiles: promoTiles(ranked),
    rows: { ...discoverSections, ...shelfSections } };
}

/** Le cache des rubriques peut précéder un changement de disponibilité. */
async function filterHomeShelves(data: Awaited<ReturnType<typeof selectShelves>>) {
  const [promoCustom, calendarCustom, rowEntries] = await Promise.all([
    filterAvailable(data.promoCustom),
    filterAvailable(data.calendarCustom),
    Promise.all(Object.entries(data.rows).map(async ([id, row]) => [
      id,
      { ...row, items: await filterAvailable(row.items) },
    ] as const)),
  ]);
  const rows = Object.fromEntries(rowEntries.filter(([, row]) => row.items.length > 0));
  return {
    ...data,
    promoCustom,
    calendarCustom,
    rows,
  };
}

function Shelves({ layout, pending, fallback }: {
  layout: typeof emptyLayout;
  pending: ReturnType<typeof loadHomeShelves>;
  fallback: ReturnType<typeof selectShelves>;
}) {
  const explicitTitle = (id: HomeSectionId) => layout.sections.find(section => section.id === id)?.title?.trim() || undefined;
  const titleFor = (id: HomeSectionId, fallback: string) => explicitTitle(id) ?? fallback;
  const specialSections = new Set([
    "continueWatching",
    "continueMangaReading",
    "mangaRecommendations",
    "recentAnime",
    "trending",
  ]);
  const catalogueSections = Object.fromEntries(layout.sections.filter(({ id, enabled }) => enabled &&
    !specialSections.has(id)).map(({ id }) => [id,
      <Suspense key={id} fallback={<CatalogueShelf id={id} data={fallback} layout={layout} />}>
        <DeferredCatalogueShelf id={id} pending={pending} layout={layout} />
      </Suspense>,
  ]));
  return (
      <HomeSections
        layoutSections={layout.sections}
        sections={{
          ...catalogueSections,
          trending: layout.sections.some(section => section.id === "trending" && section.enabled) ? (
            <Suspense fallback={null}>
              <WeeklyRanking title={titleFor("trending", WEEKLY_RANKING_TITLE)} />
            </Suspense>
          ) : null,
          recentAnime: (
            <Suspense fallback={null}>
              <RecentAdditions title={titleFor("recentAnime", "Ajouts récents")} />
            </Suspense>
          ),
          continueWatching: <ContinueWatching title={titleFor("continueWatching", "Reprendre le visionnage")} />,
          continueMangaReading: <MangaContinueReading title={titleFor("continueMangaReading", "Reprendre la lecture")} />,
          mangaRecommendations: (
            <Suspense
              key="mangaRecommendations"
              fallback={
                <MangaPlaceholders
                  title={titleFor("mangaRecommendations", "Recommandations mangas")}
                  count={5}
                />
              }
            >
              <MangaRecommendations title={titleFor("mangaRecommendations", "Recommandations mangas")} />
            </Suspense>
          ),
        }}
      />
  );
}

const RECENT_ADDITIONS_TIMEOUT_MS = 4_000;

/** Derniers ajouts déjà connus du catalogue, utilisés si les sources en direct
 * ou TMDB dépassent le délai maximal. */
async function catalogueRecentAdditions(): Promise<LiveAddition[]> {
  const [videos, mangas, curated] = await Promise.all([
    catalogueNewReleases(12).catch(() => []),
    getRecentMangaAdditions(12).catch(() => []),
    getCuratedAdditions().catch(() => []),
  ]);
  const entries = [
    ...curated.map(entry => ({ source: entry.source, detectedAt: entry.detectedAt, entry: entry.addition })),
    ...videos.map(item => ({ source: `video:${item.type}`, detectedAt: item.sourceUpdatedAt ?? 0, entry: { kind: "video", item } as LiveAddition })),
    ...mangas.map(item => ({ source: "manga", detectedAt: item.activityAt ?? 0, entry: { kind: "manga", item } as LiveAddition })),
  ];
  const seen = new Set<string>();
  const unique = entries.filter(({ entry }) => {
    const key = entry.kind === "video" ? `video:${entry.item.id}` : `manga:${entry.item.slug}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  return orderRecentAdditions(unique, 16).map(entry => entry.entry);
}

/** Mélange les derniers ajouts vidéo (films, séries, animes) et mangas.
 * La rubrique attend les sources en direct au plus quelques secondes, puis se
 * replie sur les derniers ajouts du catalogue déjà enregistrés. */
async function RecentAdditions({ title }: { title: string }) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const live = await Promise.race([
    getLiveRecentAdditions().then(result => result.items).catch(() => null),
    new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), RECENT_ADDITIONS_TIMEOUT_MS); }),
  ]).finally(() => { if (timer) clearTimeout(timer); });
  const items = live?.length ? live : await catalogueRecentAdditions();
  return <LiveRecentAdditions title={title} initial={items} />;
}

async function WeeklyRanking({ title }: { title: string }) {
  const groups = await cachedWeeklyRanking().catch(() => []);
  return <HomeRanking groups={groups} title={title} />;
}

function Shelf({ title, items, href }: Row) {
  if (!items.length) return null;
  return <SectionRow title={title} href={href}>{items.map(anime => <AnimeCard key={anime.id} anime={anime} />)}</SectionRow>;
}

function CatalogueShelf({ id, data, layout }: { id: HomeSectionId; data: ReturnType<typeof selectShelves>; layout: typeof emptyLayout }) {
  const title = layout.sections.find(section => section.id === id)?.title?.trim() || undefined;
  if (id === "promo") return data.promoCustom.length
    ? <Shelf title={title ?? "Explorer par genre"} items={data.promoCustom} />
    : <HomePromo tiles={data.tiles} title={title} display={resolveCardDisplay(id, layout.sections.find(section => section.id === id)?.display)} />;
  if (id === "calendar") return data.calendarCustom.length
    ? <Shelf title={title ?? "Calendrier du jour"} items={data.calendarCustom} />
    : <CalendarTeaser title={title} />;
  const row = data.rows[id];
  return row ? <Shelf {...row} /> : null;
}

async function DeferredCatalogueShelf({ id, pending, layout }: { id: HomeSectionId; pending: ReturnType<typeof loadHomeShelves>; layout: typeof emptyLayout }) {
  return <CatalogueShelf id={id} data={await pending} layout={layout} />;
}

async function HomeHero({ pool, pins }: { pool: AnimeSummary[]; pins: AnimeSummary[] }) {
  const shuffled = [...pool];
  for (let i = shuffled.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  const minimum = Math.max(3, pins.length);
  const featured = [...pins, ...shuffled.filter((item) => !pins.some((pin) => pin.id === item.id))].slice(
    0,
    minimum,
  );
  const items = await Promise.all(
    featured.map((anime) => heroItem(anime).catch((): HeroItem => ({ anime }))),
  );
  return <HeroCarousel items={items} />;
}

// Les données de reprise sont lues côté client. Le cache ne contient que les fiches publiques.
const heroItem = unstable_cache(
  async (anime: AnimeSummary): Promise<HeroItem> => {
    const detail = await watchSourceDetail(anime.id);
    const playable = detail ? firstPlayable(detail) : null;
    return {
      anime: detail
        ? {
            ...anime,
            type: detail.type,
            logo: detail.logo || anime.logo,
            score: detail.score || anime.score,
            date: detail.date || anime.date,
            status: detail.status ?? anime.status ?? null,
            genres: detail.genres.length ? detail.genres : anime.genres,
            languages: detail.languages,
            synopsis: detail.synopsis || anime.synopsis,
            affiche: anime.affiche || detail.affiche,
            banniere: detail.banniere || anime.banniere,
          }
        : anime,
      // Les saisons voyagent avec l'élément : le hero retrouve ainsi
      // l'épisode déjà commencé pour proposer « Reprendre ».
      seasons: detail?.index.map(({ name, slug, episodes }) => ({
        name, slug, episodes: episodes.map(({ number, hasVo, hasVf }) => ({ number, hasVo, hasVf })),
      })) ?? [],
      playHref:
        playable && detail
          ? watchHref(detail.id, playable.season.slug, playable.episode.number, playable.language, detail.type)
          : undefined,
    };
  },
  ["home-hero-item-v2"],
  { revalidate: 300, tags: ["home-data"] },
);
