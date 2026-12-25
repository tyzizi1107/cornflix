"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";

import { ChevronDownIcon, CloseIcon, SearchIcon } from "@/components/icons";
import { PosterImage } from "@/components/poster-image";
import { normalizeTitle } from "@/lib/title-search";
import type { MangaEntry } from "@/lib/mangas-types";

const PAGE_SIZE = 36;

type Sort = "az" | "za";

function entryLanguages(entry: MangaEntry): string[] {
  const codes = new Set<string>();
  for (const variant of entry.variants) {
    for (const lang of variant.langs) codes.add(lang.code);
  }
  const order = (code: string) => (code === "vf" ? 0 : code === "va" ? 1 : code === "vo" ? 2 : 3);
  return [...codes].sort((a, b) => order(a) - order(b) || a.localeCompare(b)).map((code) => code.toUpperCase());
}

export function MangaBrowser({ entries }: { entries: MangaEntry[] }) {
  const [query, setQuery] = useState("");
  const [lang, setLang] = useState("");
  const [sort, setSort] = useState<Sort>("az");
  const [visible, setVisible] = useState(PAGE_SIZE);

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
      return sort === "az" ? result : -result;
    });
    return out;
  }, [indexed, query, lang, sort]);

  useEffect(() => {
    setVisible(PAGE_SIZE);
  }, [query, lang, sort]);

  const hasFilters = Boolean(query.trim() || lang || sort !== "az");
  const reset = () => {
    setQuery("");
    setLang("");
    setSort("az");
  };

  return (
    <div className="relative mx-auto max-w-[1480px] px-4 pb-24 pt-24 sm:px-6 lg:px-10 lg:pt-28">
      <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.3em] text-brand-2">Lecture</p>
          <h1 className="mt-1 font-display text-4xl font-bold tracking-tight text-ink sm:text-5xl">Mangas</h1>
          <p className="mt-2 max-w-2xl text-sm text-muted">
            Les scans et webtoons des animes, à lire chapitre par chapitre.
          </p>
        </div>
        <span className="rounded-full border border-line bg-panel px-3.5 py-1.5 text-xs font-semibold text-muted">
          {entries.length.toLocaleString("fr-FR")} série{entries.length > 1 ? "s" : ""}
        </span>
      </div>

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
              <div className="flex items-center gap-2">
                <span className="hidden text-xs font-semibold uppercase tracking-wider text-muted sm:inline">Tri</span>
                <button
                  type="button"
                  onClick={() => setSort((current) => (current === "az" ? "za" : "az"))}
                  aria-label={sort === "az" ? "Trier de Z à A" : "Trier de A à Z"}
                  className="flex h-11 items-center gap-2 rounded-xl border border-line bg-panel px-4 text-sm font-semibold text-ink transition hover:border-brand/60"
                >
                  {sort === "az" ? "A → Z" : "Z → A"}
                  <ChevronDownIcon className="size-4 text-brand-2" />
                </button>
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
              {filtered.slice(0, visible).map((entry) => {
                const langs = entryLanguages(entry);
                const versions = entry.variants.length > 1 ? `${entry.variants.length} versions` : entry.variants[0]?.label ?? "Scans";
                return (
                  <li key={entry.slug} className="min-w-0">
                    <Link href={`/mangas/${entry.slug}`} prefetch={false} className="group block" aria-label={entry.titre}>
                      <div className="relative aspect-[2/3] overflow-hidden rounded-xl border border-line bg-panel transition group-hover:border-brand/70 sm:rounded-2xl">
                        <PosterImage
                          src={entry.affiche}
                          alt={entry.titre}
                          className="motion-safe:transition-transform motion-safe:duration-300 group-hover:scale-105"
                        />
                        <span className="absolute left-2 top-2 rounded-lg cf-tag px-2 py-1 text-[10px] font-semibold uppercase text-white">
                          {langs.slice(0, 2).join(" · ") || "Scan"}
                        </span>
                      </div>
                      <p className="mt-2.5 truncate text-sm font-bold text-ink transition group-hover:text-brand-2" title={entry.titre}>
                        {entry.titre}
                      </p>
                      <p className="mt-1 truncate text-xs text-muted">{versions}</p>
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
