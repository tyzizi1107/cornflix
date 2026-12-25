import { watchSourceDetail } from "@/lib/watch-data";
import { HeroPlaceholder } from "@/components/page-placeholders";
import { Suspense } from "react";
import { HomeRanking } from "@/components/home-ranking";
import { cachedHomeLayout } from "@/lib/home-layout";
import { homePins } from "@/lib/miaw-plan";
import { emptyLayout } from "@/lib/home-editor";
import { AnimeCard } from "@/components/anime-card";
import { CalendarTeaser } from "@/components/calendar/calendar-teaser";
import { ContinueWatching } from "@/components/continue-watching";
import { MangaContinueReading } from "@/components/mangas/manga-continue-reading";
import { HeroCarousel, type HeroItem } from "@/components/hero";
import { HomePromo, promoTiles } from "@/components/home-promo";
import { HomeSections } from "@/components/home-sections";
import { SectionRow } from "@/components/section-row";
import { classifyMediaType, isFilm, firstPlayable, watchHref, type AnimeSummary } from "@/lib/anime-types";
import { catalogueBrowserData, filterAvailable, getHomeData } from "@/lib/animes";
import { shelfSectionId, type HomeSectionId } from "@/lib/home-sections";
import { unstable_cache } from "next/cache";

export const dynamic = "force-dynamic";

const cachedPins = unstable_cache(homePins, ["home-pins"], {
  revalidate: 300, tags: ["home-layout", "home-data"],
});

export default async function HomePage() {
  const [home, layout] = await Promise.all([getHomeData(), cachedHomeLayout().catch(() => emptyLayout)]);
  const pending = cachedShelves(home, layout).then(filterHomeShelves);
  let pins = await filterAvailable(await cachedPins(layout.hero).catch(() => []));
  if (pins.length !== layout.hero.length) {
    const { items } = await catalogueBrowserData().catch(() => ({ items: [] as AnimeSummary[] }));
    pins = layout.hero.flatMap(id => items.find(item => item.id === id) ?? []);
  }
  return (
    <main className="overflow-hidden pb-20">
      <Suspense fallback={<HeroPlaceholder />}>
        <HomeHero pool={home.heroPool ?? home.featured ?? home.trending} pins={pins} />
      </Suspense>
      <Suspense fallback={<div className="mx-auto mt-8 h-48 w-[92%] rounded-xl bg-black" />}>
        <Shelves home={home} layout={layout} pending={pending} />
      </Suspense>
    </main>
  );
}

type Home = Awaited<ReturnType<typeof getHomeData>>;
type Row = { title: string; items: AnimeSummary[]; href?: string };

// Seules les cartes visibles sont conservées dans le cache disque de Next.
// Les données du compte et la reprise de lecture restent côté client.
const cachedShelves = unstable_cache(selectShelves, ["home-shelves-v1"], {
  revalidate: 300, tags: ["home-layout", "home-data"],
});

async function selectShelves(home: Home, layout: typeof emptyLayout) {
  const catalogue = await catalogueBrowserData();
  const byId = new Map(catalogue.items.map((item) => [item.id, item]));
  const resolve = (ids: string[]) => ids.flatMap((id) => byId.get(id) ?? []);
  const ranked = (catalogue.items.length ? catalogue.items : home.trending)
    .filter((item) => item.affiche && item.score > 0)
    .sort((a, b) => b.score - a.score);
  const kind = (item: AnimeSummary) => classifyMediaType(isFilm(item.type) ? "movie" : "tv", item.genres);
  const formats = [
    ["film", "Films"],
    ["serie", "Séries"],
    ["anime", "Animés"],
  ] as const;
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
  const discoverDefs: Array<{
    id: HomeSectionId;
    title: string;
    matches: (item: AnimeSummary) => boolean;
    href?: string;
  }> = [
    {
      id: "discoverClassics",
      title: "Les classiques du cinéma",
      matches: (item) => isFilm(item.type) && /^(19|200)/.test(item.date),
    },
    {
      id: "discoverThriller",
      title: "Séries à suspense",
      matches: (item) =>
        kind(item) === "serie" && item.genres.some((g) => /crime|mystère|thriller/i.test(g)),
      href: "/catalogue?type=serie",
    },
    {
      id: "discoverAnime",
      title: "L’univers des animés",
      matches: (item) => kind(item) === "anime",
      href: "/catalogue?type=anime",
    },
    {
      id: "discoverComedy",
      title: "Soirée comédie",
      matches: (item) => isFilm(item.type) && item.genres.includes("Comédie"),
      href: "/catalogue?type=film&genre=Com%C3%A9die",
    },
    {
      id: "discoverSciFi",
      title: "Cap sur la science-fiction",
      matches: (item) => item.genres.some((g) => /science.fiction|sci.fi/i.test(g)),
    },
    {
      id: "discoverFamily",
      title: "À regarder en famille",
      matches: (item) => item.genres.some((g) => /famil/i.test(g)),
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
  const trendingCustom = resolve(customIds("trending"));
  const promoCustom = resolve(customIds("promo"));
  const calendarCustom = resolve(customIds("calendar"));
  return { groups, trendingCustom, promoCustom, calendarCustom, tiles: promoTiles(ranked),
    rows: { ...discoverSections, ...shelfSections } };
}

/** Le cache des rubriques peut précéder un changement de disponibilité. */
async function filterHomeShelves(data: Awaited<ReturnType<typeof selectShelves>>) {
  const [groups, trendingCustom, promoCustom, calendarCustom, rowEntries] = await Promise.all([
    Promise.all(data.groups.map(async (group) => ({ ...group, items: await filterAvailable(group.items) }))),
    filterAvailable(data.trendingCustom),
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
    groups: groups.filter((group) => group.items.length > 0),
    trendingCustom,
    promoCustom,
    calendarCustom,
    rows,
  };
}

async function Shelves({ home, layout, pending }: {
  home: Home;
  layout: typeof emptyLayout;
  pending: ReturnType<typeof selectShelves>;
}) {
  const { groups, trendingCustom, promoCustom, calendarCustom, tiles, rows } = await pending;
  const explicitTitle = (id: HomeSectionId) => layout.sections.find(section => section.id === id)?.title?.trim() || undefined;
  const titleFor = (id: HomeSectionId, fallback: string) => explicitTitle(id) ?? fallback;
  function shelf(title: string, items: AnimeSummary[], href?: string) {
    if (!items.length) return null;
    return (
      <SectionRow title={title} href={href}>
        {items.map((anime) => (
          <AnimeCard key={anime.id} anime={anime} />
        ))}
      </SectionRow>
    );
  }
  return (
      <HomeSections
        layoutSections={layout.sections}
        sections={{
          trending: trendingCustom.length
            ? shelf(titleFor("trending", "Top 10 des mieux notés"), trendingCustom)
            : <HomeRanking groups={groups} title={titleFor("trending", "Top 10 des mieux notés")} />,
          promo: promoCustom.length
            ? shelf(titleFor("promo", "Explorer par genre"), promoCustom)
            : <HomePromo tiles={tiles} title={titleFor("promo", "Explorer par genre")} />,
          calendar: calendarCustom.length
            ? shelf(titleFor("calendar", "Calendrier du jour"), calendarCustom)
            : <CalendarTeaser title={explicitTitle("calendar")} />,
          recentAnime: shelf(titleFor("recentAnime", "Derniers ajouts"), home.recent, "/catalogue?sort=recent"),
          continueWatching: <ContinueWatching title={titleFor("continueWatching", "Reprendre le visionnage")} />,
          continueMangaReading: <MangaContinueReading title={titleFor("continueMangaReading", "Reprendre la lecture")} />,
          ...Object.fromEntries(Object.entries(rows).map(([id, row]) => [id, shelf(row.title, row.items, row.href)])),
        }}
      />
  );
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
          ? watchHref(detail.id, playable.season.slug, playable.episode.number, playable.language)
          : undefined,
    };
  },
  ["home-hero-item-v2"],
  { revalidate: 300, tags: ["home-data"] },
);
