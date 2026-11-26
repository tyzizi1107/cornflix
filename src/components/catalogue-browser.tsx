/**
 * Le catalogue, d'après la maquette Figma (frame 269-711, capture du 26/11).
 *
 * Repris de la maquette, au pixel près :
 * - fond `#0d0b12`, page centrée de 1100 px de large, marges de 72 px ;
 * - titre « Le catalogue » (48 px, gras) et, à droite, la barre de recherche
 *   (380 × 54, fond `#1b1822`, rayon 10, loupe à gauche) ;
 * - rangée de filtres : segmenté « Tous / Films / Séries / Animés » (bordure,
 *   l'actif en `#41009A`), puis trois menus (genre, année, langue) et le bouton
 *   « Plus de filtres » en `#1b1822` ;
 * - pastilles de genres, « Tout » actif en blanc sur fond clair ;
 * - « Tout le catalogue » + « N résultats », puis « Trier par : » et son menu ;
 * - grille de 5 colonnes : affiche 202 × 240 (rayon 6), badge « NOUVEAUTÉ »
 *   violet en haut à droite, titre 15 px, « Série • 2026 » en gris.
 *
 * Le tri, le filtre par type, par genre, par année et par langue se font dans
 * le navigateur : rien à recharger. La « langue » d'une fiche est celle de ses
 * sources (VF / VOSTFR), lue avec la fiche quand elle existe.
 */

"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";

import { CheckIcon, ChevronDownIcon, SearchIcon } from "@/components/icons";
import { PosterImage } from "@/components/poster-image";
import { detailHref, isFilm, type AnimeSummary } from "@/lib/anime-types";
import { useLibrary } from "@/lib/library";
import { cn } from "@/lib/utils";

type Kind = "tout" | "film" | "serie" | "anime";

const KINDS: Array<{ value: Kind; label: string }> = [
  { value: "tout", label: "Tous" },
  { value: "film", label: "Films" },
  { value: "serie", label: "Séries" },
  { value: "anime", label: "Animés" },
];

const SORTS = [
  { value: "populaire", label: "Popularité" },
  { value: "note", label: "Les mieux notés" },
  { value: "recent", label: "Les plus récents" },
  { value: "az", label: "De A à Z" },
] as const;

const PAGE_SIZE = 30;

function yearOf(item: AnimeSummary): number | null {
  const match = /^(\d{4})/.exec(item.date ?? "");
  return match ? Number(match[1]) : null;
}

function isAnimated(item: AnimeSummary): boolean {
  return item.genres.some((genre) => /animation|anime|animé/i.test(genre));
}

export function CatalogueBrowser({
  items,
  genres,
  languages,
  initialQuery,
  initialGenre,
  initialKind,
  initialSort,
}: {
  items: AnimeSummary[];
  genres: Array<{ name: string; count: number }>;
  languages: string[];
  initialQuery: string;
  initialGenre: string;
  initialKind: Kind;
  initialSort: string;
}) {
  const [query, setQuery] = useState(initialQuery);
  const [kind, setKind] = useState<Kind>(initialKind);
  const [genre, setGenre] = useState(initialGenre);
  const [year, setYear] = useState("");
  const [language, setLanguage] = useState("");
  const [sort, setSort] = useState(initialSort);
  const [visible, setVisible] = useState(PAGE_SIZE);
  const [sortOpen, setSortOpen] = useState(false);
  const sortRef = useRef<HTMLDivElement>(null);
  const { progress } = useLibrary();

  // Fermeture du menu de tri au clic dehors ou sur Échap.
  useEffect(() => {
    if (!sortOpen) return;
    const onDown = (event: MouseEvent) => {
      if (!sortRef.current?.contains(event.target as Node)) setSortOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setSortOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [sortOpen]);

  const years = useMemo(() => {
    const counts = new Map<number, number>();
    for (const item of items) {
      const value = yearOf(item);
      if (value) counts.set(value, (counts.get(value) ?? 0) + 1);
    }
    return [...counts.keys()].sort((a, b) => b - a);
  }, [items]);

  // Les genres les plus fréquents, comme la rangée de pastilles de la maquette.
  const topGenres = genres.slice(0, 7);

  const filtered = useMemo(() => {
    const words = query
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean);
    let list = items;
    if (kind === "film") list = list.filter((item) => isFilm(item.type));
    else if (kind === "serie") list = list.filter((item) => !isFilm(item.type));
    else if (kind === "anime") list = list.filter((item) => !isFilm(item.type) && isAnimated(item));
    if (genre) list = list.filter((item) => item.genres.includes(genre));
    if (year) list = list.filter((item) => String(yearOf(item)) === year);
    if (language) list = list.filter((item) => item.languages?.includes(language));
    if (words.length > 0) {
      list = list.filter((item) => {
        const haystack = `${item.titre} ${item.autresNoms.join(" ")}`
          .normalize("NFD")
          .replace(/[\u0300-\u036f]/g, "")
          .toLowerCase();
        return words.every((word) => haystack.includes(word));
      });
    }
    const sorted = [...list];
    if (sort === "az") sorted.sort((a, b) => a.titre.localeCompare(b.titre, "fr"));
    else if (sort === "recent") sorted.sort((a, b) => (b.date ?? "").localeCompare(a.date ?? ""));
    else if (sort === "note") sorted.sort((a, b) => (Number(b.score) || 0) - (Number(a.score) || 0));
    else {
      // « Popularité » : la note, puis la nouveauté (le plan Miaw n'a pas de
      // compteur de vues).
      sorted.sort((a, b) => {
        const byScore = (Number(b.score) || 0) - (Number(a.score) || 0);
        return byScore !== 0 ? byScore : (b.date ?? "").localeCompare(a.date ?? "");
      });
    }
    return sorted;
  }, [items, kind, genre, year, language, query, sort]);

  const hasFilters = Boolean(query || genre || year || language || kind !== "tout" || sort !== "populaire");

  const reset = () => {
    setQuery("");
    setKind("tout");
    setGenre("");
    setYear("");
    setLanguage("");
    setSort("populaire");
    setVisible(PAGE_SIZE);
  };

  return (
    <div className="mx-auto w-full max-w-[1100px] px-4 pb-24 pt-16 sm:px-8 lg:px-0">
      {/* Titre + recherche */}
      <div className="flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between">
        <h1 className="text-[34px] font-bold tracking-tight text-white sm:text-[42px] lg:text-[48px]">
          Le catalogue
        </h1>
        <div className="relative w-full lg:w-[380px]">
          <SearchIcon className="pointer-events-none absolute left-5 top-1/2 h-[18px] w-[18px] -translate-y-1/2 text-muted" />
          <input
            type="text"
            inputMode="search"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setVisible(PAGE_SIZE);
            }}
            placeholder="Rechercher un film, une série, un animé..."
            aria-label="Rechercher un film, une série, un animé"
            className="h-[54px] w-full rounded-[10px] border border-white/[0.06] bg-[#1b1822] pl-12 pr-4 text-[15px] text-white placeholder:text-muted/80 focus:border-brand/60 focus:outline-none"
          />
        </div>
      </div>

      {/* Filtres : type, genre, année, langue */}
      <div className="mt-8 flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center rounded-[8px] border border-white/[0.08] bg-[#12101a] p-1">
            {KINDS.map((entry) => (
              <button
                key={entry.value}
                type="button"
                onClick={() => {
                  setKind(entry.value);
                  setVisible(PAGE_SIZE);
                }}
                aria-pressed={kind === entry.value}
                className={cn(
                  "rounded-[6px] px-4 py-1.5 text-[13px] font-semibold transition",
                  kind === entry.value
                    ? "bg-brand text-white"
                    : "text-muted hover:text-white",
                )}
              >
                {entry.label}
              </button>
            ))}
          </div>
          <Select
            label="Tous les genres"
            value={genre}
            onChange={(value) => {
              setGenre(value);
              setVisible(PAGE_SIZE);
            }}
            options={[{ value: "", label: "Tous les genres" }, ...genres.map((item) => ({ value: item.name, label: item.name }))]}
          />
          <Select
            label="Toutes les années"
            value={year}
            onChange={(value) => {
              setYear(value);
              setVisible(PAGE_SIZE);
            }}
            options={[
              { value: "", label: "Toutes les années" },
              ...years.map((value) => ({ value: String(value), label: String(value) })),
            ]}
          />
          <Select
            label="Toutes les langues"
            value={language}
            onChange={(value) => {
              setLanguage(value);
              setVisible(PAGE_SIZE);
            }}
            options={[
              { value: "", label: "Toutes les langues" },
              ...languages.map((value) => ({ value, label: value })),
            ]}
          />
        </div>
        <div className="flex items-center gap-2">
          {hasFilters && (
            <button
              type="button"
              onClick={reset}
              className="h-[38px] rounded-[8px] px-3 text-[13px] font-medium text-muted transition hover:text-white"
            >
              Réinitialiser
            </button>
          )}
          <span className="flex h-[38px] items-center gap-2 rounded-[8px] bg-[#1b1822] px-4 text-[13px] font-medium text-white/90">
            <FilterGlyph />
            Plus de filtres
          </span>
        </div>
      </div>

      {/* Pastilles de genres */}
      <div className="mt-4 flex flex-wrap gap-2">
        <Chip active={!genre} onClick={() => setGenre("")}>
          Tout
        </Chip>
        {topGenres.map((item) => (
          <Chip
            key={item.name}
            active={genre === item.name}
            onClick={() => {
              setGenre(item.name);
              setVisible(PAGE_SIZE);
            }}
          >
            {item.name}
          </Chip>
        ))}
      </div>

      {/* Compteur et tri */}
      <div className="mt-10 flex flex-wrap items-end justify-between gap-4 border-t border-white/[0.06] pt-6">
        <div>
          <h2 className="text-[26px] font-semibold tracking-tight text-white">
            {genre || (kind === "film" ? "Films" : kind === "serie" ? "Séries" : kind === "anime" ? "Animés" : "Tout le catalogue")}
          </h2>
          <p className="mt-1 text-[13px] text-muted">
            {filtered.length.toLocaleString("fr-FR")} résultat{filtered.length > 1 ? "s" : ""}
            {query.trim() ? ` trouvé${filtered.length > 1 ? "s" : ""} pour « ${query.trim()} »` : ""}
          </p>
        </div>
        <div className="flex items-center gap-2 text-[13px] text-muted">
          <span>Trier par :</span>
          <div ref={sortRef} className="relative">
            <button
              type="button"
              onClick={() => setSortOpen((open) => !open)}
              aria-haspopup="listbox"
              aria-expanded={sortOpen}
              className="flex h-[34px] min-w-[132px] items-center justify-between gap-3 rounded-[6px] bg-[#1b1822] px-3 text-[13px] font-medium text-white/90"
            >
              {SORTS.find((entry) => entry.value === sort)?.label ?? "Popularité"}
              <ChevronDownIcon className={cn("h-3.5 w-3.5 transition-transform", sortOpen && "rotate-180")} />
            </button>
            {sortOpen && (
              <div
                role="listbox"
                aria-label="Options de tri"
                className="absolute right-0 top-full z-20 mt-2 w-[180px] rounded-lg border border-line bg-[#1b1822] p-1.5 shadow-[0_18px_45px_-15px_rgba(0,0,0,.9)]"
              >
                {SORTS.map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    role="option"
                    aria-selected={sort === option.value}
                    onClick={() => {
                      setSort(option.value);
                      setSortOpen(false);
                    }}
                    className={cn(
                      "flex min-h-9 w-full items-center justify-between gap-2 rounded-md px-2.5 text-left text-[13px] transition",
                      sort === option.value ? "bg-brand text-white" : "text-white/80 hover:bg-white/[0.07]",
                    )}
                  >
                    {option.label}
                    {sort === option.value && <CheckIcon className="h-3.5 w-3.5" />}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Grille */}
      {filtered.length === 0 ? (
        <div className="mt-10 rounded-xl border border-dashed border-white/[0.08] px-6 py-16 text-center">
          <p className="text-[15px] font-semibold text-white">Aucun résultat</p>
          <p className="mt-1.5 text-[13px] text-muted">
            Aucune fiche ne correspond à ces filtres. Essayez un autre titre ou réinitialisez.
          </p>
          <button
            type="button"
            onClick={reset}
            className="mt-5 rounded-[8px] bg-brand px-4 py-2 text-[13px] font-semibold text-white transition hover:brightness-110"
          >
            Réinitialiser
          </button>
        </div>
      ) : (
        <>
          <ul className="mt-8 grid grid-cols-2 gap-x-4 gap-y-8 sm:grid-cols-3 lg:grid-cols-5">
            {filtered.slice(0, visible).map((item) => (
              <CatalogueTile key={item.id} item={item} entry={progress[item.id]} />
            ))}
          </ul>
          {visible < filtered.length && (
            <div className="mt-12 flex justify-center">
              <button
                type="button"
                onClick={() => setVisible((count) => count + PAGE_SIZE)}
                aria-label="Afficher plus de fiches"
                className="grid h-12 w-12 place-items-center rounded-full bg-white text-brand shadow-[0_16px_40px_-16px_rgba(0,0,0,0.9)] transition hover:bg-brand hover:text-white"
              >
                <ChevronDownIcon className="h-5 w-5" />
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}

function CatalogueTile({
  item,
  entry,
}: {
  item: AnimeSummary;
  entry?: { seasonName?: string; season?: string | number; episode: number };
}) {
  const year = yearOf(item);
  const isNew = year !== null && year >= new Date().getFullYear();
  return (
    <li>
      <Link href={detailHref(item.id)} className="group block">
        <div className="relative aspect-[202/240] overflow-hidden rounded-[6px] bg-[#1b1822]">
          <PosterImage src={item.affiche} alt={item.titre} className="object-cover" />
          {isNew && (
            <span className="absolute right-2.5 top-3 rounded-[3px] bg-brand px-2.5 py-[3px] text-[9px] font-bold uppercase tracking-wide text-white">
              Nouveauté
            </span>
          )}
          {entry && (
            <span className="absolute inset-x-0 bottom-0 bg-black/75 px-2 py-1 text-center text-[10px] font-medium text-white/85">
              {entry.seasonName ?? `Saison ${entry.season ?? 1}`} · Ép. {entry.episode}
            </span>
          )}
        </div>
        <h3 className="mt-3 truncate text-[15px] font-semibold text-white transition group-hover:text-brand-2">
          {item.titre}
        </h3>
        <p className="mt-0.5 truncate text-[13px] text-muted">
          {isFilm(item.type) ? "Film" : "Série"}
          {year ? ` • ${year}` : ""}
          {Number(item.score) > 0 ? ` • ★ ${Number(item.score).toFixed(1)}` : ""}
        </p>
      </Link>
    </li>
  );
}

function Chip({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        "rounded-full px-4 py-1.5 text-[13px] font-medium transition",
        active ? "bg-[#f2f0f7] text-[#141019]" : "bg-[#1b1822] text-muted hover:text-white",
      )}
    >
      {children}
    </button>
  );
}

function Select({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: Array<{ value: string; label: string }>;
}) {
  return (
    <div className="relative">
      <select
        aria-label={label}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="h-[38px] appearance-none rounded-[8px] border border-white/[0.08] bg-[#1b1822] pl-3.5 pr-9 text-[13px] font-medium text-white/90 focus:border-brand/60 focus:outline-none"
      >
        {options.map((option) => (
          <option key={option.value} value={option.value} className="bg-[#1b1822]">
            {option.label}
          </option>
        ))}
      </select>
      <ChevronDownIcon className="pointer-events-none absolute right-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted" />
    </div>
  );
}

function FilterGlyph() {
  return (
    <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.8">
      <path d="M3 6h18M6 12h12M10 18h4" strokeLinecap="round" />
    </svg>
  );
}
