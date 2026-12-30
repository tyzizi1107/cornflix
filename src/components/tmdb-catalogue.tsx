import Link from "next/link";
import { TitlePoster } from "@/components/title-poster";
import { detailHref } from "@/lib/anime-types";
import { browseTmdbCatalogue, tmdbGenres } from "@/lib/catalogue-tmdb";

export async function TmdbCatalogue({ params }: { params: { q?: string; type?: string; page?: string; sort?: string; genre?: string } }) {
  const q = (params.q ?? "").trim().slice(0, 120);
  const mediaType = params.type === "tv" ? "tv" : "movie";
  const page = Math.max(1, Math.min(500, Number.parseInt(params.page ?? "1", 10) || 1));
  const sort = ["note", "recent"].includes(params.sort ?? "") ? params.sort! : "populaire";
  const genreId = !q && /^\d{1,5}$/.test(params.genre ?? "") ? Number(params.genre) : undefined;
  const [result, genres] = await Promise.all([
    browseTmdbCatalogue({ mediaType, q, page, sort, genreId }),
    tmdbGenres(),
  ]);
  const href = (nextPage: number) => `/catalogue?${new URLSearchParams({ source: "tmdb", type: mediaType, q, sort, ...(genreId ? { genre: String(genreId) } : {}), page: String(nextPage) })}`;
  const fieldClass = "min-w-0 rounded-xl border border-line bg-panel px-4 py-3 text-sm text-ink";
  return (
    <div className="relative mx-auto max-w-[1480px] px-4 pb-24 pt-24 sm:px-6 lg:px-10 lg:pt-28">
      <h1 className="mb-4 font-display text-4xl font-bold tracking-tight text-ink sm:text-5xl">Catalogue TMDB</h1>
      <div className="mb-6 flex items-center gap-3 text-sm font-semibold">
        <Link href="/catalogue" className="rounded-full border border-line px-5 py-2.5 hover:border-brand">Catalogue CornFlix</Link>
        <span className="rounded-full bg-brand px-5 py-2.5 text-white">TMDB</span>
      </div>
      <form method="get" action="/catalogue" className="flex flex-wrap gap-3 rounded-3xl border border-line bg-bg-soft p-4 sm:p-6">
        <input type="hidden" name="source" value="tmdb" />
        <input type="search" name="q" defaultValue={q} maxLength={120} placeholder="Rechercher un film ou une série…" aria-label="Titre" className={`${fieldClass} basis-full sm:flex-1`} />
        <select name="type" defaultValue={mediaType} aria-label="Type" className={fieldClass}>
          <option value="movie">Films</option><option value="tv">Séries et animes</option>
        </select>
        <select name="genre" defaultValue={genreId ?? ""} aria-label="Genre (hors recherche par titre)" className={fieldClass}>
          <option value="">Tous les genres</option>
          {[...genres].sort((a, b) => a.name.localeCompare(b.name, "fr")).map(genre => <option key={genre.id} value={genre.id}>{genre.name}</option>)}
        </select>
        <select name="sort" defaultValue={sort} aria-label="Tri (hors recherche par titre)" className={fieldClass}>
          <option value="populaire">Popularité</option><option value="recent">Sorties récentes</option><option value="note">Mieux notés</option>
        </select>
        <button className="rounded-xl bg-brand px-6 py-3 text-sm font-semibold text-white">Rechercher</button>
      </form>
      <p className="mt-4 text-sm text-muted">Fiches issues de TMDB. La présence d'un titre ne garantit pas sa disponibilité en lecture.{q && " La recherche par titre utilise la pertinence TMDB, sans filtre de genre ni tri personnalisé."}</p>
      {!result ? <p role="alert" className="mt-8 rounded-xl border border-line p-6">TMDB est momentanément indisponible. Réessaie plus tard.</p> : <>
        <h2 className="mt-8 text-xl font-semibold">{result.total.toLocaleString("fr-FR")} titres</h2>
        {result.items.length === 0 && <p className="py-12 text-center text-muted">Aucun résultat sur cette page.</p>}
        <ul className="mt-5 grid grid-cols-2 gap-x-4 gap-y-7 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
          {result.items.map(item => <li key={item.id} className="min-w-0"><Link href={detailHref(item.id, item.type)} prefetch={false} className="group block">
            <TitlePoster title={item.titre} poster={item.affiche} year={Number(item.date.slice(0, 4)) || null} type={item.type} score={item.score} />
          </Link></li>)}
        </ul>
        <nav aria-label="Pagination TMDB" className="mt-10 flex items-center justify-center gap-4 text-sm">
          {page > 1 && <Link href={href(page - 1)} className="rounded-full border border-line px-4 py-2 hover:border-brand">Précédent</Link>}
          <span>Page {page} / {Math.max(1, result.pages)}</span>
          {page < result.pages && <Link href={href(page + 1)} className="rounded-full border border-line px-4 py-2 hover:border-brand">Suivant</Link>}
        </nav>
        {result.pages === 500 && <p className="mt-4 text-center text-xs text-muted">TMDB limite chaque recherche à 500 pages. Affine les critères pour explorer davantage.</p>}
      </>}
    </div>
  );
}
