"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { TmdbImportPanel } from "./tmdb-import-panel";
import { SearchIcon, ShieldIcon, SparklesIcon } from "@/components/icons";
import type { ManualTmdbEnrichment } from "@/lib/manual-tmdb-import";
import type { AnimeDetail, AnimeEpisode, AnimeSeason, AnimeSummary } from "@/lib/anime-types";
import { cn } from "@/lib/utils";

type EpisodeDraft = {
  number: number;
  titre: string;
  airDate: string;
  overview: string;
  still: string;
  runtime: string;
};
type SeasonDraft = { slug: string; name: string; affiche: string; episodes: EpisodeDraft[] };
type AnimeDraft = {
  id: string;
  titre: string;
  synopsis: string;
  affiche: string;
  banniere: string;
  logo: string;
  genres: string;
  autresNoms: string;
  date: string;
  seasons: SeasonDraft[];
};

function episodeDraft(episode: AnimeEpisode): EpisodeDraft {
  return {
    number: episode.number,
    titre: episode.titre ?? "",
    airDate: episode.airDate ?? "",
    overview: episode.overview ?? "",
    still: episode.still ?? "",
    runtime: episode.runtime ? String(episode.runtime) : "",
  };
}

function draftFromAnime(anime: AnimeDetail): AnimeDraft {
  return {
    id: anime.id,
    titre: anime.titre,
    synopsis: anime.synopsis,
    affiche: anime.affiche ?? "",
    banniere: anime.banniere ?? "",
    logo: anime.logo ?? "",
    genres: anime.genres.join(", "),
    autresNoms: anime.autresNoms.join(", "),
    date: anime.date.slice(0, 10),
    seasons: anime.seasons.map((season: AnimeSeason) => ({
      slug: season.slug,
      name: season.name,
      affiche: season.affiche ?? "",
      episodes: season.episodes.map(episodeDraft),
    })),
  };
}

const inputClass =
  "h-11 w-full rounded-xl border border-line bg-bg px-3.5 text-sm text-white outline-none placeholder:text-muted/55 transition focus:border-brand/60";
const labelClass = "mb-1.5 block text-[11px] font-bold uppercase tracking-[0.1em] text-muted";

export function AnimeManager({ initialAnimeId, onRemoved }: { initialAnimeId?: string; onRemoved?: () => void } = {}) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [items, setItems] = useState<AnimeSummary[]>([]);
  const [draft, setDraft] = useState<AnimeDraft | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [message, setMessage] = useState("");
  const [notice, setNotice] = useState("");
  const [enrichQuery, setEnrichQuery] = useState("");
  const [enriching, setEnriching] = useState(false);
  const [enrichMessage, setEnrichMessage] = useState("");
  const [pendingEnrichment, setPendingEnrichment] = useState<{
    item: ManualTmdbEnrichment;
    proposed: Partial<AnimeDraft>;
    conflicts: string[];
  } | null>(null);
  const enrichController = useRef<AbortController | null>(null);
  const busy = saving || removing || resetting;

  const loadList = async (search = "") => {
    setLoading(true);
    setMessage("");
    try {
      const response = await fetch(`/api/administration/catalogue?q=${encodeURIComponent(search)}`, { cache: "no-store" });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "Impossible de charger le catalogue.");
      setItems(payload.animes ?? []);
      if (payload.notice) setNotice(String(payload.notice));
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Erreur de chargement.");
    } finally {
      setLoading(false);
    }
  };

  const selectAnime = async (anime: Pick<AnimeSummary, "id">) => {
    setLoading(true);
    setMessage("");
    try {
      const response = await fetch(`/api/administration/catalogue?id=${encodeURIComponent(anime.id)}`, { cache: "no-store" });
      const payload = await response.json();
      if (!response.ok || !payload.anime) throw new Error(payload.error || "Impossible d'ouvrir cette fiche.");
      setDraft(draftFromAnime(payload.anime));
      enrichController.current?.abort();
      enrichController.current = null;
      setEnrichQuery("");
      setEnrichMessage("");
      setEnriching(false);
      setPendingEnrichment(null);
      if (payload.notice) setNotice(String(payload.notice));
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Erreur de chargement.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (initialAnimeId) void selectAnime({ id: initialAnimeId });
    else void loadList();
    // La fiche demandée est chargée une seule fois à l'ouverture de l'éditeur.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialAnimeId]);

  const save = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!draft || busy) return;
    setMessage("");
    setSaving(true);
    // Les saisons/épisodes ne sont pas modifiées ici : on ne les envoie pas,
    // pour ne pas écraser les corrections existantes ni créer de gros overrides.
    const { seasons: _seasons, ...fields } = draft;
    const payload = {
      ...fields,
      genres: draft.genres.split(",").map((item) => item.trim()).filter(Boolean),
      autresNoms: draft.autresNoms.split(",").map((item) => item.trim()).filter(Boolean),
    };
    try {
      const response = await fetch("/api/administration/catalogue", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const result = await response.json();
      if (!response.ok || !result.anime) throw new Error(result.error || "La fiche n'a pas pu être enregistrée.");
      setDraft(draftFromAnime(result.anime));
      setItems((current) => current.map((item) => item.id === result.anime.id ? result.anime : item));
      setMessage("Fiche enregistrée.");
      router.refresh();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Erreur pendant l'enregistrement.");
    } finally {
      setSaving(false);
    }
  };

  const resetOverride = async () => {
    if (!draft || busy || !window.confirm("Annuler toutes les modifications de cette fiche et revenir aux données TMDB ?")) return;
    setMessage("");
    setResetting(true);
    try {
      const response = await fetch(`/api/administration/catalogue?id=${encodeURIComponent(draft.id)}`, { method: "DELETE" });
      const result = await response.json();
      if (!response.ok || !result.anime) throw new Error(result.error || "Impossible d'annuler les modifications.");
      setDraft(draftFromAnime(result.anime));
      setMessage("Fiche remise aux données TMDB.");
      router.refresh();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Erreur.");
    } finally {
      setResetting(false);
    }
  };

  const removeFromCatalogue = async () => {
    if (!draft || busy) return;
    if (!window.confirm(`Retirer « ${draft.titre} » du catalogue ? La veille et le scrap ne le rajouteront plus.`)) return;
    setMessage("");
    setRemoving(true);
    try {
      const response = await fetch(`/api/administration/catalogue?id=${encodeURIComponent(draft.id)}&remove=1`, { method: "DELETE" });
      const result = await response.json();
      if (!response.ok || result.removed !== true) throw new Error(result.error || "Impossible de retirer cette fiche.");
      const removedId = draft.id;
      setItems((current) => current.filter((item) => item.id !== removedId));
      setDraft(null);
      setMessage(`« ${result.title || "Fiche"} » retiré du catalogue. La veille et le scrap l’ignoreront.`);
      onRemoved?.();
      if (initialAnimeId) router.replace("/catalogue");
      router.refresh();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Erreur pendant le retrait.");
    } finally {
      setRemoving(false);
    }
  };

  const updateDraft = (change: Partial<AnimeDraft>) => setDraft((current) => current ? { ...current, ...change } : current);

  const enrichmentLabels: Record<keyof AnimeDraft, string> = {
    id: "Identifiant",
    titre: "Titre",
    synopsis: "Synopsis",
    affiche: "Affiche",
    banniere: "Bannière",
    logo: "Logo",
    genres: "Genres",
    autresNoms: "Autres titres",
    date: "Date de parution",
    seasons: "Saisons",
  };

  function applyEnrichment(item: ManualTmdbEnrichment, replaceExisting: boolean) {
    if (!draft) return;
    const proposed: Partial<AnimeDraft> = {};
    const fields: Array<[keyof AnimeDraft, string]> = [
      ["titre", item.titre],
      ["date", item.date ? item.date.slice(0, 10) : ""],
      ["affiche", item.affiche ?? ""],
      ["banniere", item.banniere ?? ""],
      ["logo", item.logo ?? ""],
      ["genres", item.genres.join(", ")],
      ["autresNoms", item.autresNoms.join(", ")],
      ["synopsis", item.synopsis ?? ""],
    ];
    const emptyFields: Partial<AnimeDraft> = {};
    const conflicts: string[] = [];
    for (const [key, value] of fields) {
      const next = value.trim();
      if (!next) continue;
      const current = String(draft[key] ?? "").trim();
      if (replaceExisting || !current) {
        (proposed as Record<string, string>)[key] = value;
        if (!current) (emptyFields as Record<string, string>)[key] = value;
      } else if (current !== next) {
        conflicts.push(enrichmentLabels[key]);
      }
    }
    if (Object.keys(emptyFields).length) updateDraft(emptyFields);
    if (replaceExisting) {
      updateDraft(proposed);
      setPendingEnrichment(null);
      setEnrichMessage(`Fiche enrichie depuis TMDB : « ${item.titre} ».`);
      return;
    }
    if (conflicts.length) {
      setPendingEnrichment({ item, proposed, conflicts });
      setEnrichMessage(
        Object.keys(emptyFields).length
          ? `Champs vides complétés depuis TMDB. ${conflicts.length} champ(s) déjà rempli(s) attendent votre confirmation.`
          : `TMDB propose d’autres valeurs pour ${conflicts.length} champ(s) déjà rempli(s).`,
      );
    } else {
      setPendingEnrichment(null);
      setEnrichMessage(
        Object.keys(emptyFields).length
          ? `Champs vides complétés depuis TMDB : « ${item.titre} ».`
          : "Tous les champs sont déjà remplis : rien n’a été modifié.",
      );
    }
  }

  async function runEnrichment() {
    if (!draft) return;
    const query = enrichQuery.trim();
    const idLike = /^[1-9]\d{0,8}$/.test(query) || /themoviedb\.org/i.test(query);
    if (!idLike && query.length < 3) {
      if (query) setEnrichMessage("Saisissez au moins 3 caractères, un ID TMDB ou un lien.");
      return;
    }
    // Une seule requête à la fois : on ignore les demandes suivantes tant que celle-ci répond.
    if (enrichController.current) return;
    const controller = new AbortController();
    enrichController.current = controller;
    setEnriching(true);
    setEnrichMessage("");
    setPendingEnrichment(null);
    try {
      const kind = /^(movie|film)[-:/]/i.test(draft.id) ? "film" : "serie";
      const params = new URLSearchParams({ q: query, type: kind, mode: idLike ? "id" : "title", enrich: "1" });
      const response = await fetch(`/api/administration/catalogue/tmdb?${params}`, { signal: controller.signal, cache: "no-store" });
      const result = await response.json();
      if (!response.ok || !result.item) throw new Error(result.error || "Aucune correspondance TMDB.");
      if (controller.signal.aborted) return;
      applyEnrichment(result.item as ManualTmdbEnrichment, false);
    } catch (error) {
      if ((error as Error).name === "AbortError") return;
      setEnrichMessage(error instanceof Error ? error.message : "Enrichissement impossible.");
    } finally {
      if (enrichController.current === controller) {
        enrichController.current = null;
        setEnriching(false);
      }
    }
  }
  const episodeCount = draft ? draft.seasons.reduce((sum, season) => sum + season.episodes.length, 0) : 0;
  const removeButton = (
    <button
      type="button"
      disabled={busy}
      onClick={() => void removeFromCatalogue()}
      className="h-10 rounded-full border border-red-500/50 bg-red-500/15 px-4 text-xs font-bold text-red-100 transition hover:bg-red-500/25 disabled:cursor-wait disabled:opacity-50"
    >
      {removing ? "Retrait…" : "Retirer du catalogue"}
    </button>
  );

  return (
    <div className="space-y-5">
      <section className="flex items-start gap-3 rounded-2xl border border-brand/20 bg-brand/[0.06] px-4 py-3.5 text-xs leading-relaxed text-muted">
        <ShieldIcon className="mt-0.5 h-4 w-4 shrink-0 text-brand-2" />
        <div>
          <p className="font-bold text-white">Corrections locales sécurisées</p>
          <p className="mt-0.5">
            {notice || "Les données sources restent intactes : vos modifications sont enregistrées à part, remplacent l’affichage public et peuvent être annulées à tout moment."}
          </p>
        </div>
      </section>

      {!initialAnimeId && <TmdbImportPanel onImported={item=>{
        setItems(current=>[{id:item.id,titre:item.titre,type:item.type,affiche:item.affiche,date:item.date,synopsis:item.synopsis,genres:[],autresNoms:[],banniere:null,logo:null,score:0},...current.filter(row=>row.id!==item.id)].slice(0,100));
      }}/>}

      {!initialAnimeId && (
        <section className="rounded-[28px] border border-line bg-panel/55 p-5 sm:p-6">
          <div className="flex flex-wrap items-end justify-between gap-2">
            <div>
              <p className="text-[10px] font-bold uppercase tracking-[0.17em] text-brand-2">Catalogue</p>
              <h2 className="mt-1 text-lg font-black text-white">Choisir une fiche</h2>
            </div>
            <span className="text-[11px] text-muted">
              {items.length >= 100 ? "100 résultats maximum — affinez la recherche" : `${items.length} résultat${items.length === 1 ? "" : "s"}`}
            </span>
          </div>
          <div className="mt-4 flex flex-col gap-2.5 sm:flex-row">
            <label htmlFor="admin-anime-search" className="sr-only">Rechercher une fiche du catalogue</label>
            <input
              id="admin-anime-search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); void loadList(query); } }}
              placeholder="Titre, alias ou identifiant…"
              className="h-11 min-w-0 flex-1 rounded-xl border border-line bg-bg px-4 text-sm text-white outline-none transition placeholder:text-muted/50 focus:border-brand/60"
            />
            <button
              type="button"
              onClick={() => void loadList(query)}
              className="inline-flex h-11 shrink-0 items-center justify-center gap-2 rounded-xl bg-brand px-5 text-sm font-bold text-white transition hover:brightness-110"
            >
              <SearchIcon className="h-4 w-4" />
              Rechercher
            </button>
          </div>
          <div className="mt-4 grid max-h-80 gap-2 overflow-y-auto pr-1 sm:grid-cols-2 xl:grid-cols-3">
            {items.map((anime) => (
              <button
                type="button"
                key={anime.id}
                onClick={() => void selectAnime(anime)}
                className={cn(
                  "flex min-w-0 items-center gap-3 rounded-2xl border p-2.5 text-left transition",
                  draft?.id === anime.id
                    ? "border-brand bg-brand/15 text-white"
                    : "border-line bg-bg/45 text-muted hover:border-brand/35 hover:text-white",
                )}
              >
                <span className="relative block h-16 w-11 shrink-0 overflow-hidden rounded-lg bg-black/30">
                  {anime.affiche ? (
                    <img src={anime.affiche} alt="" className="h-full w-full object-cover" loading="lazy" />
                  ) : null}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-bold">{anime.titre}</span>
                  <span className="mt-1 block text-[10px] uppercase tracking-wide text-muted">
                    {anime.type}{anime.date ? ` · ${anime.date.slice(0, 4)}` : ""}
                  </span>
                </span>
              </button>
            ))}
            {!items.length && (
              <p className="col-span-full rounded-2xl border border-dashed border-line px-4 py-8 text-center text-sm text-muted">
                {loading ? "Chargement du catalogue…" : "Aucune fiche ne correspond à cette recherche."}
              </p>
            )}
          </div>
        </section>
      )}

      {message && (!initialAnimeId || !draft) && (
        <p role="status" className="rounded-2xl border border-brand/30 bg-brand/10 px-4 py-3 text-sm text-white">
          {message}
        </p>
      )}
      {initialAnimeId && loading && !draft && (
        <p role="status" className="rounded-2xl border border-line bg-panel/50 px-4 py-6 text-center text-sm text-muted">
          Chargement de la fiche…
        </p>
      )}

      {draft && (
        <form onSubmit={save} className="space-y-5">
          <section className="rounded-2xl border border-brand/25 bg-brand/[0.06] p-4 sm:p-5">
            <div className="flex items-start gap-3">
              <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-brand/15 text-brand-2">
                <SparklesIcon className="size-4" />
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-bold text-white">Enrichissement automatique TMDB</p>
                <p className="mt-0.5 text-xs leading-relaxed text-muted">
                  Saisissez un titre, un ID TMDB ou un lien themoviedb.org puis validez : les champs vides se complètent. Les champs déjà remplis ne sont remplacés qu’après confirmation.
                </p>
                <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-center">
                  <input
                    value={enrichQuery}
                    onChange={(event) => {
                      setEnrichQuery(event.target.value);
                      setEnrichMessage("");
                      setPendingEnrichment(null);
                    }}
                    onBlur={() => { if (enrichQuery.trim() && !pendingEnrichment) void runEnrichment(); }}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") {
                        event.preventDefault();
                        void runEnrichment();
                      }
                    }}
                    placeholder="Titre, ID TMDB ou lien…"
                    aria-label="Enrichir depuis TMDB"
                    className={cn(inputClass, "sm:flex-1")}
                  />
                  <button
                    type="button"
                    disabled={enriching || !enrichQuery.trim()}
                    onClick={() => void runEnrichment()}
                    className="inline-flex h-11 shrink-0 items-center justify-center gap-2 rounded-xl bg-brand px-4 text-sm font-bold text-white disabled:cursor-wait disabled:opacity-50"
                  >
                    <SparklesIcon className="size-4" />
                    {enriching ? "Recherche…" : "Enrichir"}
                  </button>
                  <span role="status" className="text-xs text-muted sm:max-w-[45%]">
                    {enriching ? "Recherche TMDB…" : enrichMessage}
                  </span>
                </div>
                {pendingEnrichment && (
                  <div role="alertdialog" aria-label="Confirmer le remplacement des champs" className="mt-3 rounded-xl border border-amber-400/30 bg-amber-500/10 p-3">
                    <p className="text-xs leading-relaxed text-amber-100">
                      TMDB propose d’autres valeurs pour : {pendingEnrichment.conflicts.join(", ")}. Les champs vides ont déjà été complétés.
                    </p>
                    <div className="mt-2 flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => applyEnrichment(pendingEnrichment.item, true)}
                        className="rounded-lg bg-brand px-3 py-1.5 text-xs font-bold text-white"
                      >
                        Remplacer les champs existants
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setPendingEnrichment(null);
                          setEnrichMessage("Champs existants conservés.");
                        }}
                        className="rounded-lg border border-line px-3 py-1.5 text-xs font-semibold text-ink"
                      >
                        Garder mes champs
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </section>

          <section className="overflow-hidden rounded-[28px] border border-line bg-panel/55">
            <div className="relative border-b border-line bg-gradient-to-r from-panel-2/80 via-panel to-bg p-5 sm:p-6">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="flex min-w-0 items-center gap-4">
                  {draft.affiche ? (
                    <img src={draft.affiche} alt="" className="h-24 w-16 shrink-0 rounded-xl border border-white/10 object-cover shadow-xl" />
                  ) : (
                    <span className="grid h-24 w-16 shrink-0 place-items-center rounded-xl border border-dashed border-line bg-black/20 text-[10px] text-muted">Sans visuel</span>
                  )}
                  <div className="min-w-0">
                    <p className="text-[10px] font-bold uppercase tracking-[0.17em] text-brand-2">Fiche locale</p>
                    <h2 className="mt-1 truncate text-xl font-black text-white">{draft.titre || "Sans titre"}</h2>
                    <p className="mt-1 font-mono text-[11px] text-muted">{draft.id}</p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void resetOverride()}
                    className="h-10 rounded-full border border-red-400/25 px-4 text-xs font-semibold text-red-200 transition hover:bg-red-500/10 disabled:opacity-50"
                  >
                    {resetting ? "Réinitialisation…" : "Revenir aux données TMDB"}
                  </button>
                  {!initialAnimeId && removeButton}
                </div>
              </div>
            </div>

            <div className="grid gap-4 p-5 sm:grid-cols-2 sm:p-6">
              <Field label="Titre">
                <input value={draft.titre} onChange={(e) => updateDraft({ titre: e.target.value })} required className={inputClass} />
              </Field>
              <Field label="Date de parution">
                <input value={draft.date} onChange={(e) => updateDraft({ date: e.target.value })} placeholder="AAAA-MM-JJ" className={inputClass} />
              </Field>
              <Field label="Affiche / poster (URL)" wide>
                <input value={draft.affiche} onChange={(e) => updateDraft({ affiche: e.target.value })} className={inputClass} />
              </Field>
              <Field label="Bannière (URL)" wide>
                <input value={draft.banniere} onChange={(e) => updateDraft({ banniere: e.target.value })} className={inputClass} />
              </Field>
              {draft.banniere && (
                <div className="sm:col-span-2 overflow-hidden rounded-2xl border border-line bg-black/25 p-3">
                  <p className="mb-2 text-[10px] font-bold uppercase tracking-wide text-muted">Aperçu de la bannière</p>
                  <img src={draft.banniere} alt={`Bannière de ${draft.titre}`} className="aspect-[16/6] w-full max-w-3xl rounded-xl object-cover" />
                </div>
              )}
              <Field label="Logo (URL)" wide>
                <input value={draft.logo} onChange={(e) => updateDraft({ logo: e.target.value })} placeholder="https://… (facultatif)" className={inputClass} />
              </Field>
              {draft.logo && (
                <div className="sm:col-span-2 rounded-2xl border border-line bg-black/25 p-4">
                  <p className="mb-2 text-[10px] font-bold uppercase tracking-wide text-muted">Aperçu du logo</p>
                  <img src={draft.logo} alt={`Logo de ${draft.titre}`} className="max-h-20 max-w-full object-contain object-left" />
                </div>
              )}
              <Field label="Genres (séparés par des virgules)">
                <input value={draft.genres} onChange={(e) => updateDraft({ genres: e.target.value })} className={inputClass} />
              </Field>
              <Field label="Autres titres (séparés par des virgules)">
                <input value={draft.autresNoms} onChange={(e) => updateDraft({ autresNoms: e.target.value })} className={inputClass} />
              </Field>
              <Field label="Synopsis" wide>
                <textarea value={draft.synopsis} onChange={(e) => updateDraft({ synopsis: e.target.value })} rows={5} className={cn(inputClass, "h-auto py-3 leading-relaxed")} />
              </Field>
            </div>
          </section>

          <section className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-panel/45 px-5 py-4 text-sm text-muted">
            <p>
              Saisons et épisodes suivent leurs sources et ne sont pas modifiables ici.
            </p>
            <p className="text-xs text-white/75">
              {draft.seasons.length} saison{draft.seasons.length > 1 ? "s" : ""} · {episodeCount} épisode{episodeCount > 1 ? "s" : ""}
            </p>
          </section>

          <div className={cn("sticky z-10 flex flex-wrap items-center gap-3", initialAnimeId ? "-bottom-4 justify-between border-t border-line bg-bg py-3 sm:-bottom-7" : "bottom-4 justify-end")}>
            {initialAnimeId && message && (
              <p role="status" className="w-full rounded-xl border border-brand/30 bg-brand/10 px-4 py-3 text-sm text-white">
                {message}
              </p>
            )}
            {initialAnimeId && removeButton}
            <button
              type="submit"
              disabled={busy}
              className="inline-flex h-12 items-center rounded-full bg-brand px-7 text-sm font-bold text-white shadow-2xl shadow-brand/25 transition hover:brightness-110 disabled:cursor-wait disabled:opacity-60"
            >
              {saving ? "Enregistrement…" : "Enregistrer la fiche"}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}

function Field({ label, wide, children }: { label: string; wide?: boolean; children: React.ReactNode }) {
  return (
    <label className={cn("block min-w-0 flex-1", wide && "sm:col-span-2")}>
      <span className={labelClass}>{label}</span>
      {children}
    </label>
  );
}
