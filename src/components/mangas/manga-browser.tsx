"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";

import { ChevronDownIcon, CloseIcon, SearchIcon } from "@/components/icons";
import { TitlePoster } from "@/components/title-poster";
import { SearchSelect } from "@/components/search-select";
import { useMangaProgress } from "@/lib/manga-library";
import { normalizeTitle } from "@/lib/title-search";
import { mangaCoverDisplayUrl, mangaTmdbPoster } from "@/lib/manga-pages";
import { getClientCached } from "@/lib/client-cache";
import type { MangaEntry, MangaInfo } from "@/lib/mangas-types";

const PAGE_SIZE = 36;
type Artwork = { slug: string; titre: string; firstChapterImage: string | null; affiche: string | null; info?: MangaInfo | null };

type Sort = "recent" | "az" | "za";
const SORTS = [
  { value: "recent", label: "Derniers ajouts" },
  { value: "az", label: "De A à Z" },
  { value: "za", label: "De Z à A" },
];

function entryLanguages(entry: MangaEntry): string[] {
  const codes = new Set<string>();
  for (const variant of entry.variants) {
    for (const lang of variant.langs) codes.add(lang.code);
  }
  const order = (code: string) => (code === "vf" ? 0 : code === "va" ? 1 : code === "vo" ? 2 : 3);
  return [...codes].sort((a, b) => order(a) - order(b) || a.localeCompare(b)).map((code) => code.toUpperCase());
}

export function MangaBrowser({ entries, covers = {}, initialQuery = "", initialLang = "", initialSort = "recent" }: {
  entries: MangaEntry[]; covers?: Record<string, string>; initialQuery?: string; initialLang?: string; initialSort?: string;
}) {
  const [query, setQuery] = useState(initialQuery);
  const [lang, setLang] = useState(initialLang);
  const [sort, setSort] = useState<Sort>(initialSort === "az" || initialSort === "za" ? initialSort : "recent");
  const { progress } = useMangaProgress();
  const recentThreshold = Date.now() - 7 * 24 * 3600_000;
  const [visible, setVisible] = useState(PAGE_SIZE);
  const [artwork, setArtwork] = useState<Record<string, Artwork>>({});

  const indexed = useMemo(
    () =>
      entries.map((entry) => ({
        entry,
        title: normalizeTitle(entry.titre),
        scanTitle: normalizeTitle(entry.titreScan ?? ""),
        slug: normalizeTitle(entry.slug.replace(/[-_]+/g, " ")),
      })),
    [entries],
  );

  const languages = useMemo(() => {
    const counts = new Map<string, { code: string; label: string; count: number }>();
    for (const entry of entries) {
      const seen = new Set<string>();
      for (const variant of entry.variants) {
        for (const item of variant.langs) {
          if (seen.has(item.code)) continue;
          seen.add(item.code);
          const current = counts.get(item.code) ?? { code: item.code, label: item.label, count: 0 };
          current.count += 1;
          counts.set(item.code, current);
        }
      }
    }
    const order = (code: string) => (code === "vf" ? 0 : code === "va" ? 1 : code === "vo" ? 2 : 3);
    return [...counts.values()].sort((a, b) => order(a.code) - order(b.code) || a.code.localeCompare(b.code));
  }, [entries]);

  const filtered = useMemo(() => {
    const needle = normalizeTitle(query);
    const terms = needle.split(" ").filter(Boolean);
    const out: MangaEntry[] = [];
    for (const item of indexed) {
      const haystack = `${item.title} ${item.scanTitle} ${item.slug}`;
      if (terms.length && !terms.every((term) => haystack.includes(term))) continue;
      if (lang && !item.entry.variants.some((variant) => variant.langs.some((code) => code.code === lang))) continue;
      out.push(item.entry);
    }
    out.sort((a, b) => {
      const result = a.titre.localeCompare(b.titre, "fr", { sensitivity: "base", numeric: true });
      if (sort === "recent") return (b.addedAt ?? 0) - (a.addedAt ?? 0) || result;
      return sort === "az" ? result : -result;
    });
    return out;
  }, [indexed, query, lang, sort]);

  useEffect(() => {
    setVisible(PAGE_SIZE);
    const url = new URL(location.href);
    for (const [key, value] of Object.entries({ q: query.trim(), lang, sort: sort === "recent" ? "" : sort })) {
      if (value) url.searchParams.set(key, value);
      else url.searchParams.delete(key);
    }
    if (url.href !== location.href) window.history.replaceState(null, "", url);
  }, [query, lang, sort]);

  const visibleKey = filtered.slice(0, visible).map(entry => entry.slug).join(",");
  useEffect(() => {
    let active = true;
    const slugs = visibleKey.split(",").filter(Boolean);
    // Priorité aux premiers titres visibles, pas aux milliers de fiches du catalogue.
    void (async () => {
      for (let i = 0; active && i < slugs.length; i += 8) {
        const key = slugs.slice(i, i + 8).join(",");
        const result = await getClientCached(`manga-artwork-v5:${key}`, 60_000, async () => {
          const response = await fetch(`/api/mangas/progress-details?slugs=${encodeURIComponent(key)}&cover=first-v5`);
          if (!response.ok) throw new Error("Couvertures indisponibles");
          return await response.json() as { items: Artwork[] };
        }).catch(() => null);
        if (active && result) setArtwork(previous => ({ ...previous, ...Object.fromEntries(result.items.map(item => [item.slug, item])) }));
      }
    })();
    return () => { active = false; };
  }, [visibleKey]);

  const hasFilters = Boolean(query.trim() || lang || sort !== "recent");
  const reset = () => {
    setQuery("");
    setLang("");
    setSort("recent");
  };

  return (
    <div className="relative mx-auto max-w-[1480px] px-4 pb-24 pt-24 sm:px-6 lg:px-10 lg:pt-28">
      <h1 className="mb-6 font-display text-4xl font-bold tracking-tight text-ink sm:text-5xl">Mangas</h1>

      {!entries.length ? (
        <div className="rounded-3xl border border-line bg-bg-soft px-6 py-16 text-center">
          <p className="font-semibold text-ink">Le catalogue de mangas est momentanément indisponible.</p>
          <p className="mt-2 text-sm text-muted">Réessayez dans quelques instants.</p>
          <a
            href="/mangas"
            className="mt-6 inline-flex h-11 items-center rounded-full bg-brand px-5 text-sm font-semibold text-white"
          >
            Réessayer
          </a>
        </div>
      ) : (
        <>
          <section aria-label="Recherche et filtres" className="rounded-3xl border border-line bg-bg-soft shadow-xl shadow-black/10">
            <div className="relative flex items-center gap-3 border-b border-line px-4 py-4 focus-within:border-brand/70 sm:px-7 sm:py-5">
              <SearchIcon className="size-6 shrink-0 text-brand-2" />
              <input
                type="search"
                aria-label="Rechercher un manga"
                placeholder="Rechercher un manga…"
                maxLength={120}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                className="h-10 min-w-0 flex-1 bg-transparent text-lg font-semibold text-ink outline-none placeholder:text-muted/70 sm:text-2xl [&::-webkit-search-cancel-button]:hidden"
              />
              {query && (
                <button
                  type="button"
                  aria-label="Effacer la recherche"
                  onClick={() => setQuery("")}
                  className="grid size-9 place-items-center rounded-full bg-panel text-muted hover:bg-panel-2"
                >
                  <CloseIcon className="size-5" />
                </button>
              )}
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-4 sm:px-7">
              <div className="flex max-w-full flex-wrap rounded-full bg-panel p-1">
                <button
                  type="button"
                  onClick={() => setLang("")}
                  aria-pressed={lang === ""}
                  className="rounded-full px-3.5 py-2 text-sm font-semibold text-muted transition hover:text-ink aria-pressed:bg-brand aria-pressed:text-white sm:px-5"
                >
                  Tous
                </button>
                {languages.map((item) => (
                  <button
                    key={item.code}
                    type="button"
                    onClick={() => setLang(item.code)}
                    aria-pressed={lang === item.code}
                    className="rounded-full px-3.5 py-2 text-sm font-semibold text-muted transition hover:text-ink aria-pressed:bg-brand aria-pressed:text-white sm:px-5"
                  >
                    {item.label}
                  </button>
                ))}
              </div>
              <div className="min-w-0 max-sm:w-full sm:w-56">
                <SearchSelect
                  label="Trier par"
                  icon={<svg className="size-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M7 20V4m-4 4 4-4 4 4M17 4v16m-4-4 4 4 4-4" /></svg>}
                  value={sort}
                  onChange={(value) => setSort(value as Sort)}
                  options={SORTS}
                />
              </div>
            </div>
          </section>

          <div className="mt-8 flex items-baseline justify-between gap-3">
            <h2 aria-live="polite" className="font-display text-xl font-semibold tracking-tight sm:text-2xl">
              {filtered.length.toLocaleString("fr-FR")} manga{filtered.length > 1 ? "s" : ""}
            </h2>
            {hasFilters && (
              <button type="button" onClick={reset} className="text-sm font-semibold text-brand-2 hover:underline">
                Tout effacer
              </button>
            )}
          </div>

          {!filtered.length ? (
            <div className="py-16 text-center">
              <p className="font-semibold">Aucun manga ne correspond à ces critères.</p>
              <button
                type="button"
                onClick={reset}
                className="mt-4 rounded-full bg-brand px-5 py-3 text-sm font-semibold text-white"
              >
                Réinitialiser les filtres
              </button>
            </div>
          ) : (
            <ul className="mt-5 grid grid-cols-2 gap-x-4 gap-y-7 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 xl:gap-x-5">
              {filtered.slice(0, visible).map((entry, index) => {
                const langs = entryLanguages(entry);
                const art = artwork[entry.slug];
                const info = art?.info ?? entry.info;
                const fallbackPoster = art?.affiche ?? mangaTmdbPoster(info, entry.affiche);
                const titre = art?.titre || entry.titre;
                const format = entry.variants.some((variant) => /webtoon/i.test(variant.label)) ? "Webtoon" : "Manga";
                return (
                  <li key={entry.slug} className="min-w-0">
                    <Link href={`/mangas/${entry.slug}${lang ? `?lang=${encodeURIComponent(lang)}` : ""}`} prefetch={false} className="group block" aria-label={titre}>
                      <TitlePoster
                        priority={index < 6}
                        title={titre}
                        poster={art?.firstChapterImage ?? mangaCoverDisplayUrl(covers[entry.slug]) ?? fallbackPoster}
                        fallbackPoster={fallbackPoster}
                        type={[format, ...langs.slice(0, 2)].join(" · ")}
                        year={info?.year ?? null}
                        score={info?.score ?? null}
                        started={Boolean(progress[entry.slug])}
                        fresh={Boolean(entry.addedAt && entry.addedAt >= recentThreshold)}
                      />
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}

          {visible < filtered.length && (
            <div className="mt-10 flex justify-center">
              <button
                type="button"
                onClick={() => setVisible((count) => count + PAGE_SIZE)}
                aria-label="Afficher plus de mangas"
                title="Afficher plus"
                className="grid size-12 place-items-center rounded-full bg-brand text-white hover:bg-white hover:text-brand"
              >
                <ChevronDownIcon className="size-6" />
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
