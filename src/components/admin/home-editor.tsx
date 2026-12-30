"use client";

import { useEffect, useState } from "react";
import { cn } from "@/lib/utils";
import {
  MAX_HOME_ITEMS,
  MAX_HOME_SHELVES,
  parseLayout,
  type HomeLayout,
  type HomeSectionSetting,
  type Shelf,
} from "@/lib/home-editor";
import {
  HOME_SECTION_OPTIONS,
  canCustomizeSectionContent,
  isShelfSectionId,
  shelfIdFromSectionId,
  shelfSectionId,
} from "@/lib/home-sections";

type Title = { id: string; title: string; poster: string | null; year?: number };
const button = "rounded-full bg-brand px-4 py-2 text-sm font-bold text-white disabled:opacity-40";
const input = "w-full rounded-xl border border-line bg-bg px-4 py-3 text-sm focus:border-brand";
const small =
  "rounded-full border border-line px-3 py-2 text-xs font-semibold hover:bg-white hover:text-brand disabled:opacity-30";

const BUILTIN_OPTIONS = new Map(HOME_SECTION_OPTIONS.map((option) => [option.id, option]));

function move<T>(items: T[], index: number, by: number) {
  const next = [...items];
  next.splice(index + by, 0, ...next.splice(index, 1));
  return next;
}

function sectionLabel(layout: HomeLayout, section: HomeSectionSetting) {
  if (isShelfSectionId(section.id)) {
    const shelf = layout.shelves.find((row) => shelfSectionId(row.id) === section.id);
    return (shelf?.title.trim() || "Sans titre") + (shelf?.enabled === false ? " · Masquée" : "");
  }
  const option = BUILTIN_OPTIONS.get(section.id);
  const title = section.title?.trim() || option?.label || section.id;
  return title + (section.enabled ? "" : " · Masquée");
}

export function HomeEditor({ initial, titles }: { initial: HomeLayout; titles: Title[] }) {
  const [layout, setLayout] = useState(initial);
  const [lookup, setLookup] = useState(() => new Map(titles.map((t) => [t.id, t])));
  const [active, select] = useState(-1);
  const [query, search] = useState("");
  const [hits, results] = useState<Title[]>([]);
  const [hint, setHint] = useState("");
  const [message, status] = useState("");
  const [busy, saving] = useState(false);
  const [draggingSection, setDraggingSection] = useState<string | null>(null);
  const [dragOverSection, setDragOverSection] = useState<string | null>(null);

  const sections = layout.sections;
  const activeSection = active >= 0 ? sections[active] : undefined;
  const shelf = activeSection && isShelfSectionId(activeSection.id)
    ? layout.shelves.find((row) => shelfSectionId(row.id) === activeSection.id)
    : undefined;
  const builtin = activeSection && !isShelfSectionId(activeSection.id)
    ? BUILTIN_OPTIONS.get(activeSection.id)
    : undefined;
  const customBuiltin = Boolean(
    activeSection && !isShelfSectionId(activeSection.id) && canCustomizeSectionContent(activeSection.id),
  );
  const contentEditable = active < 0 || Boolean(shelf) || customBuiltin;
  const ids =
    active < 0 ? layout.hero : shelf ? shelf.ids : activeSection && customBuiltin ? activeSection.ids ?? [] : [];
  const limit = MAX_HOME_ITEMS;

  function update(change: Partial<HomeLayout>) {
    setLayout({ ...layout, ...change });
    status("Modifications non publiées");
  }
  function editShelf(change: Partial<Shelf>) {
    if (!shelf) return;
    const current = shelf;
    const shelves = layout.shelves.map((row) => (row.id === current.id ? { ...row, ...change } : row));
    const nextSections = change.enabled === undefined
      ? layout.sections
      : layout.sections.map((section) =>
          isShelfSectionId(section.id) && shelfIdFromSectionId(section.id) === current.id
            ? { ...section, enabled: change.enabled! }
            : section,
        );
    update({ shelves, sections: nextSections });
  }
  function editSection(change: Partial<HomeSectionSetting>) {
    if (active < 0) return;
    update({
      sections: sections.map((section, index) => {
        if (index !== active) return section;
        const next = { ...section, ...change };
        if (next.title === undefined) delete next.title;
        if (next.ids === undefined) delete next.ids;
        return next;
      }),
    });
  }
  function toggleVisibility() {
    if (shelf) editShelf({ enabled: !shelf.enabled });
    else if (activeSection) editSection({ enabled: !activeSection.enabled });
  }
  function moveActive(by: number) {
    const target = active + by;
    if (target < 0 || target >= sections.length) return;
    update({ sections: move(sections, active, by) });
    select(target);
  }
  function dropSection(sourceId: string, targetId: string) {
    if (sourceId === targetId) return;
    const from = sections.findIndex((section) => section.id === sourceId);
    const to = sections.findIndex((section) => section.id === targetId);
    if (from < 0 || to < 0) return;
    const activeId = active >= 0 ? sections[active]?.id : undefined;
    const reordered = [...sections];
    const [moved] = reordered.splice(from, 1);
    reordered.splice(to, 0, moved!);
    update({ sections: reordered });
    if (activeId) select(reordered.findIndex((section) => section.id === activeId));
  }
  function changeIds(nextIds: string[]) {
    if (shelf) editShelf({ ids: nextIds });
    else if (active < 0) update({ hero: nextIds });
    else if (activeSection && customBuiltin) {
      editSection({ ids: nextIds.length ? nextIds : undefined });
    }
  }

  useEffect(() => {
    results([]);
    if (query.trim().length < 2) {
      setHint("");
      return;
    }
    const controller = new AbortController();
    setHint("Recherche…");
    const timer = setTimeout(async () => {
      try {
        const response = await fetch("/api/recherche?limit=8&q=" + encodeURIComponent(query.trim()), {
          signal: controller.signal,
        });
        if (!response.ok) throw Error();
        const data = await response.json();
        if (controller.signal.aborted) return;
        results(data.hits);
        setHint(data.hits.length ? "" : "Aucun résultat");
      } catch {
        if (!controller.signal.aborted) setHint("Recherche indisponible");
      }
    }, 300);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [query]);

  async function publish() {
    const clean = parseLayout(layout);
    if (!clean) return status("Donnez un nom et ajoutez au moins un programme à chaque sélection.");
    saving(true);
    try {
      const response = await fetch("/api/administration/accueil", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(clean),
      });
      if (!response.ok) return status((await response.json()).error || "Publication impossible.");
      setLayout(clean);
      status("Accueil publié");
    } catch {
      status("Publication impossible. Réessayez.");
    } finally {
      saving(false);
    }
  }

  return (
    <fieldset disabled={busy} className="min-w-0 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-[28px] border border-line bg-panel/55 px-5 py-4 sm:px-6">
        <div>
          <p className="text-[10px] font-bold uppercase tracking-[0.17em] text-brand-2">Édition</p>
          <h2 className="mt-1 text-lg font-black text-white">Mise en page de l’accueil</h2>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <span role="status" className="text-xs text-muted">
            {message}
          </span>
          <button className={cn(button, "inline-flex h-10 items-center shadow-lg shadow-brand/20 transition hover:brightness-110")} onClick={publish}>
            Publier les modifications
          </button>
        </div>
      </div>
      <div className="grid items-start gap-5 lg:grid-cols-[300px_1fr]">
        <div className="grid min-w-0 gap-2 rounded-[28px] border border-line bg-panel/70 p-4">
          <button
            onClick={() => select(-1)}
            aria-pressed={active === -1}
            className={
              "truncate rounded-xl px-4 py-3 text-left text-sm font-semibold " +
              (active === -1 ? "bg-brand text-white" : "hover:bg-panel-2")
            }
          >
            À la une
          </button>
          <p className="px-1 text-xs text-muted">
            Glissez-déposez les rubriques pour modifier leur ordre.
          </p>
          {sections.map((section, index) => {
            const isDragging = draggingSection === section.id;
            const isTarget = dragOverSection === section.id && !isDragging;
            return (
              <div
                key={section.id}
                data-admin-section-card
                onDragOver={(event) => {
                  if (!draggingSection || draggingSection === section.id) return;
                  event.preventDefault();
                  event.dataTransfer.dropEffect = "move";
                  if (dragOverSection !== section.id) setDragOverSection(section.id);
                }}
                onDragLeave={(event) => {
                  if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
                  if (dragOverSection === section.id) setDragOverSection(null);
                }}
                onDrop={(event) => {
                  event.preventDefault();
                  const source =
                    draggingSection ?? event.dataTransfer.getData("text/plain");
                  if (source) dropSection(source, section.id);
                  setDraggingSection(null);
                  setDragOverSection(null);
                }}
                className={
                  "flex min-w-0 items-center gap-1 rounded-xl transition " +
                  (isDragging ? "opacity-45" : "") +
                  (isTarget ? " ring-2 ring-brand/45" : "")
                }
              >
                <span
                  draggable
                  title="Glisser pour déplacer"
                  aria-hidden="true"
                  onDragStart={(event) => {
                    event.dataTransfer.effectAllowed = "move";
                    event.dataTransfer.setData("text/plain", section.id);
                    const card = event.currentTarget.closest<HTMLElement>("[data-admin-section-card]");
                    if (card) event.dataTransfer.setDragImage(card, 24, 24);
                    setDraggingSection(section.id);
                  }}
                  onDragEnd={() => {
                    setDraggingSection(null);
                    setDragOverSection(null);
                  }}
                  className="grid h-9 w-6 shrink-0 cursor-grab place-items-center rounded-lg text-muted transition hover:bg-panel-2 hover:text-ink active:cursor-grabbing"
                >
                  <svg className="size-4" viewBox="0 0 16 16" fill="currentColor">
                    <circle cx="5" cy="3.5" r="1.3" />
                    <circle cx="11" cy="3.5" r="1.3" />
                    <circle cx="5" cy="8" r="1.3" />
                    <circle cx="11" cy="8" r="1.3" />
                    <circle cx="5" cy="12.5" r="1.3" />
                    <circle cx="11" cy="12.5" r="1.3" />
                  </svg>
                </span>
                <button
                  onClick={() => select(index)}
                  aria-pressed={active === index}
                  className={
                    "min-w-0 flex-1 truncate rounded-xl px-3 py-3 text-left text-sm font-semibold " +
                    (active === index ? "bg-brand text-white" : "hover:bg-panel-2")
                  }
                >
                  {sectionLabel(layout, section)}
                </button>
              </div>
            );
          })}
          <button
            className={small}
            disabled={layout.shelves.length >= MAX_HOME_SHELVES}
            onClick={() => {
              const id = `s${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`.replace(/[^a-z0-9]/g, "");
              const next: Shelf = { id, title: "", ids: [], enabled: true };
              update({
                shelves: [...layout.shelves, next],
                sections: [...layout.sections, { id: shelfSectionId(id), enabled: true }],
              });
              select(layout.sections.length);
              search("");
            }}
          >
            + Ajouter une sélection
          </button>
        </div>
        <div className="min-w-0 space-y-4 rounded-[28px] border border-line bg-panel/55 p-5 sm:p-6">
          {activeSection ? (
            <>
              {shelf ? (
                <div className="space-y-2">
                  <label
                    htmlFor="home-section-title"
                    className="block text-xs font-semibold uppercase tracking-wide text-muted"
                  >
                    Nom de la sélection
                  </label>
                  <input
                    id="home-section-title"
                    className={input}
                    placeholder="Ex. Les sagas à revoir"
                    maxLength={70}
                    value={shelf.title}
                    onChange={(e) => editShelf({ title: e.target.value })}
                  />
                </div>
              ) : (
                <div className="space-y-2">
                  <label
                    htmlFor="home-section-title"
                    className="block text-xs font-semibold uppercase tracking-wide text-muted"
                  >
                    Nom de la rubrique
                  </label>
                  <input
                    id="home-section-title"
                    className={input}
                    placeholder={builtin?.label ?? activeSection.id}
                    maxLength={70}
                    value={activeSection.title ?? ""}
                    onChange={(e) => editSection({ title: e.target.value })}
                  />
                  {builtin && <p className="text-sm text-muted">{builtin.description}</p>}
                  <p className="text-xs text-muted">
                    {canCustomizeSectionContent(activeSection.id)
                      ? activeSection.ids?.length
                        ? "Le contenu personnalisé ci-dessous remplace le contenu automatique."
                        : "Laissez vide pour conserver le contenu automatique, ou ajoutez des programmes pour le personnaliser."
                      : "Le contenu de cette rubrique est généré automatiquement : son nom reste modifiable."}
                  </p>
                </div>
              )}
              <div className="flex flex-wrap gap-2">
                <button className={small} onClick={toggleVisibility}>
                  {(shelf?.enabled ?? activeSection.enabled) ? "Masquer" : "Afficher"}
                </button>
                {([-1, 1] as const).map((by) => (
                  <button
                    key={by}
                    className={small}
                    disabled={by < 0 ? active === 0 : active === sections.length - 1}
                    onClick={() => moveActive(by)}
                  >
                    {by < 0 ? "Monter" : "Descendre"}
                  </button>
                ))}
                {activeSection && !shelf && customBuiltin && activeSection.ids?.length ? (
                  <button className={small} onClick={() => editSection({ ids: undefined })}>
                    Revenir au contenu automatique
                  </button>
                ) : null}
                {shelf && (
                  <button
                    className={small}
                    onClick={() => {
                      if (shelf.ids.length && !confirm("Supprimer cette sélection de l’accueil ?")) return;
                      const shelfId = shelf.id;
                      update({
                        shelves: layout.shelves.filter((row) => row.id !== shelfId),
                        sections: layout.sections.filter((section) => section.id !== shelfSectionId(shelfId)),
                      });
                      select(-1);
                    }}
                  >
                    Supprimer la sélection
                  </button>
                )}
              </div>
            </>
          ) : (
            <p className="text-sm text-muted">
              Ajoutez autant de programmes que vous souhaitez dans la bannière. En dessous de trois
              programmes, l’accueil complète automatiquement avec des suggestions.
            </p>
          )}

          {contentEditable && (
            <>
              <input
                type="search"
                className={input}
                placeholder="Rechercher un film, une série, un anime ou un manga…"
                aria-label="Rechercher dans le catalogue"
                value={query}
                onChange={(e) => search(e.target.value)}
              />
              {hint && <p className="text-sm text-muted">{hint}</p>}
              {hits.length > 0 && (
                <div className="grid max-h-64 gap-2 overflow-y-auto sm:grid-cols-2">
                  {hits.map((t) => (
                    <button
                      key={t.id}
                      className="flex min-w-0 items-center gap-3 rounded-xl bg-bg p-2 text-left text-sm hover:bg-panel-2 disabled:opacity-50"
                      disabled={ids.includes(t.id) || ids.length >= limit}
                      onClick={() => {
                        setLookup(new Map(lookup).set(t.id, t));
                        changeIds([...ids, t.id]);
                      }}
                    >
                      {t.poster && <img alt="" src={t.poster} className="h-12 w-8 rounded object-cover" />}
                      <span className="min-w-0 flex-1 truncate">
                        {t.title} {t.year}
                      </span>
                      {ids.includes(t.id) ? "✓" : "＋"}
                    </button>
                  ))}
                </div>
              )}
              <h3 className="font-bold">
                {active < 0 ? "Programmes à la une" : "Programmes"} · {ids.length}
              </h3>
              {activeSection && customBuiltin && ids.length === 0 && (
                <p className="text-sm text-muted">Contenu automatique actif.</p>
              )}
              {ids.map((id, i) => (
                <div key={id} className="flex items-center gap-2 border-t border-line pt-3">
                  {lookup.get(id)?.poster && (
                    <img alt="" src={lookup.get(id)!.poster!} className="h-14 w-10 rounded object-cover" />
                  )}
                  <span className="min-w-0 flex-1 truncate text-sm">{lookup.get(id)?.title ?? id}</span>
                  {([-1, 1] as const).map((by) => (
                    <button
                      key={by}
                      className={small}
                      aria-label={by < 0 ? "Avancer" : "Reculer"}
                      disabled={!ids[i + by]}
                      onClick={() => changeIds(move(ids, i, by))}
                    >
                      {by < 0 ? "↑" : "↓"}
                    </button>
                  ))}
                  <button
                    className={small}
                    aria-label="Retirer"
                    onClick={() => changeIds(ids.filter((v) => v !== id))}
                  >
                    ×
                  </button>
                </div>
              ))}
            </>
          )}
        </div>
      </div>
    </fieldset>
  );
}
