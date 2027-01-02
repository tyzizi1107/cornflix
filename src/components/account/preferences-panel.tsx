"use client";

import { useEffect, useState } from "react";
import { Alert, Panel, PanelHeader, SaveButton, Toggle, type StatusMessage } from "@/components/account/ui";
import { useAuth } from "@/components/auth/auth-provider";
import { DEFAULT_PREFERENCES, PLAYER_AUDIO_BOOST_LEVELS, type HomeSectionId, type HomeSectionPreference, type Preferences } from "@/lib/preferences";
import { HOME_SECTION_OPTIONS, type HomeSectionOption } from "@/lib/home-sections";
import { SearchSelect } from "@/components/search-select";
import { ChevronDownIcon } from "@/components/icons";
import { cn } from "@/lib/utils";
import { useAnnouncements } from "@/components/announcements/announcements-provider";
export function PreferencesPanel({ options }: { options?: HomeSectionOption[] }) {
  const { user, setUser } = useAuth();
  const { testNotifications } = useAnnouncements();
  const [preferences, setPreferences] = useState<Preferences>(user?.preferences ?? DEFAULT_PREFERENCES);
  const [status, setStatus] = useState<StatusMessage>(null);
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState<HomeSectionId | null>(null);
  const [dragOver, setDragOver] = useState<HomeSectionId | null>(null);
  useEffect(() => {
    const root = document.documentElement;
    const previous = user?.preferences ?? DEFAULT_PREFERENCES;
    root.dataset.theme = preferences.appearance;
    root.dataset.textSize = preferences.textSize;
    root.dataset.contrast = preferences.highContrast ? "high" : "normal";
    root.classList.toggle("reduce-motion", preferences.reduceMotion);
    return () => {
      root.dataset.theme = previous.appearance;
      root.dataset.textSize = previous.textSize ?? "normal";
      root.dataset.contrast = previous.highContrast ? "high" : "normal";
      root.classList.toggle("reduce-motion", previous.reduceMotion);
    };
  }, [preferences.appearance, preferences.textSize, preferences.highContrast, preferences.reduceMotion, user?.preferences]);

  if (!user) return null;

  const update = <K extends keyof Preferences>(key: K, value: Preferences[K]) => {
    setPreferences((current) => ({ ...current, [key]: value }));
    setStatus(null);
  };

  const updateNotification = (key: keyof Preferences["notifications"], value: boolean) => {
    setPreferences((current) => ({ ...current, notifications: { ...current.notifications, [key]: value } }));
    setStatus(null);
  };

  const availableOptions = options?.length ? options : HOME_SECTION_OPTIONS;
  const availableMap = new Map(availableOptions.map((option) => [option.id, option]));
  const prefMap = new Map(preferences.homeSections.map((section) => [section.id, section.enabled]));
  const orderedSections: Array<{ id: HomeSectionId; enabled: boolean; option: HomeSectionOption }> = [];
  {
    const seen = new Set<HomeSectionId>();
    if (!preferences.homeSectionsCustomized) {
      for (const option of availableOptions) {
        seen.add(option.id);
        orderedSections.push({
          id: option.id,
          enabled: prefMap.get(option.id) ?? option.defaultEnabled,
          option,
        });
      }
    } else {
      for (const section of preferences.homeSections) {
        const option = availableMap.get(section.id);
        if (!option || seen.has(section.id)) continue;
        seen.add(section.id);
        orderedSections.push({ id: section.id, enabled: section.enabled, option });
      }
      for (const option of availableOptions) {
        if (seen.has(option.id)) continue;
        seen.add(option.id);
        orderedSections.push({ id: option.id, enabled: option.defaultEnabled, option });
      }
    }
  }

  const applySections = (homeSections: HomeSectionPreference[]) => {
    setPreferences((current) => ({ ...current, homeSections, homeSectionsCustomized: true }));
    setStatus(null);
  };

  const updateSection = (id: HomeSectionId, enabled: boolean) => {
    applySections(
      orderedSections.map((section) => ({
        id: section.id,
        enabled: section.id === id ? enabled : section.enabled,
      })),
    );
  };

  const moveSection = (id: HomeSectionId, direction: -1 | 1) => {
    const index = orderedSections.findIndex((section) => section.id === id);
    const target = index + direction;
    if (index < 0 || target < 0 || target >= orderedSections.length) return;
    const reordered = orderedSections.map(({ id: sectionId, enabled }) => ({ id: sectionId, enabled }));
    [reordered[index], reordered[target]] = [reordered[target]!, reordered[index]!];
    applySections(reordered);
  };

  const dropSection = (sourceId: HomeSectionId, targetId: HomeSectionId) => {
    if (sourceId === targetId) return;
    const reordered = orderedSections.map(({ id: sectionId, enabled }) => ({ id: sectionId, enabled }));
    const from = reordered.findIndex((section) => section.id === sourceId);
    const to = reordered.findIndex((section) => section.id === targetId);
    if (from < 0 || to < 0) return;
    const [moved] = reordered.splice(from, 1);
    reordered.splice(to, 0, moved!);
    applySections(reordered);
  };

  const save = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setBusy(true);
    setStatus(null);
    try {
      const response = await fetch("/api/compte/preferences", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ preferences }),
      });
      const payload = (await response.json().catch(() => ({}))) as { user?: typeof user; error?: string };
      if (!response.ok || !payload.user) {
        setStatus({ type: "error", message: payload.error ?? "Enregistrement impossible." });
        return;
      }
      setUser(payload.user);
      setPreferences(payload.user.preferences);
      setStatus({ type: "success", message: "Préférences enregistrées." });
    } catch {
      setStatus({ type: "error", message: "Impossible de joindre le serveur." });
    } finally {
      setBusy(false);
    }
  };

  const dirty = JSON.stringify(preferences) !== JSON.stringify(user.preferences);

  return (
    <form onSubmit={save} className="space-y-4">
      <div className="grid min-w-0 gap-5">
        <Panel id="pref-confort" className="scroll-mt-24">
          <PanelHeader title="Confort d’affichage" description="Réglez le thème, la taille du texte et les animations." />
          <div className="mt-4 grid grid-cols-2 gap-2">
            {([
              { id: "dark", label: "Sombre" },
              { id: "light", label: "Clair" },
            ] as const).map((option) => (
              <button
                key={option.id}
                type="button"
                onClick={() => update("appearance", option.id)}
                data-choice="" aria-pressed={preferences.appearance === option.id}
                className={cn("rounded-xl border p-3 text-left text-xs font-bold transition", preferences.appearance === option.id ? "border-brand bg-brand text-white" : "border-line bg-bg text-ink hover:border-brand")}
              >
                {option.label}
              </button>
            ))}
          </div>
          <div className="mt-4 border-t border-line pt-4">
            <p className="text-sm font-medium text-ink">Taille du texte</p>
            <p className="mt-0.5 text-xs leading-relaxed text-muted">Ajustez la taille des textes et des commandes.</p>
            <div className="mt-2 grid grid-cols-2 gap-2">
              {([
                { id: "normal", label: "Standard", sample: "Aa" },
                { id: "large", label: "Plus grand", sample: "Aa" },
              ] as const).map((option) => (
                <button
                  key={option.id}
                  type="button"
                  onClick={() => update("textSize", option.id)}
                  data-choice="" aria-pressed={preferences.textSize === option.id}
                  className={cn("flex items-center justify-between rounded-xl border p-3 text-left transition", preferences.textSize === option.id ? "border-brand bg-brand text-white" : "border-line bg-bg text-ink hover:border-brand")}
                >
                  <span className="text-xs font-bold">{option.label}</span>
                  <span className={option.id === "large" ? "text-xl font-black" : "text-base font-black"}>{option.sample}</span>
                </button>
              ))}
            </div>
          </div>
          <div className="mt-1 divide-y divide-line">
            <Toggle
              checked={preferences.highContrast}
              onChange={(value) => update("highContrast", value)}
              label="Contraste renforcé"
              description="Rend les textes secondaires, les contours et le focus clavier plus visibles."
            />
            <Toggle
              checked={preferences.reduceMotion}
              onChange={(value) => update("reduceMotion", value)}
              label="Réduire les animations"
              description="Désactiver les transitions et les effets de mouvement."
            />
          </div>
        </Panel>
        <Panel id="pref-notifications" className="scroll-mt-24">
          <PanelHeader title="Notifications" description="Choisissez les actualités à recevoir sur CornFlix." />
          <div className="mt-1 divide-y divide-line">
            <Toggle checked={preferences.notifications.announcements} onChange={(value) => updateNotification("announcements", value)} label="Annonces du site" description="Nouveautés, maintenances et informations importantes." />
            <Toggle checked={preferences.notifications.newEpisodes} onChange={(value) => updateNotification("newEpisodes", value)} label="Nouveaux épisodes" description="Les sorties des séries et animes de votre liste." />
            <Toggle checked={preferences.notifications.newsletter} onChange={(value) => updateNotification("newsletter", value)} label="Sélection mensuelle" description="Afficher chaque mois les nouveautés anime à découvrir sur le site." />
          </div>
          <button type="button" onClick={testNotifications} className="mt-4 w-full rounded-xl border border-brand/35 bg-brand/10 px-4 py-3 text-left text-sm font-bold text-ink transition hover:border-brand-2/50 hover:bg-brand/20">
            Tester les notifications sur ce site
            <span className="mt-1 block text-xs font-normal text-muted">Affiche trois aperçus temporaires. Aucun message n’est envoyé et rien n’est publié.</span>
          </button>
        </Panel>
        <Panel id="pref-langue" className="scroll-mt-24">
          <PanelHeader title="Langue et épisodes" description="Choisissez la langue à lancer en priorité." />
          <div className="mt-5 space-y-4">
            <div>
              <p className="mb-2 text-sm font-semibold">Langue par défaut</p>
              <SearchSelect label="Langue par défaut" icon={null} value={preferences.preferredLanguage}
                onChange={value => update("preferredLanguage", value as Preferences["preferredLanguage"])}
                options={[{ value: "auto", label: "Automatique · VOSTFR puis VF" }, { value: "vostfr", label: "VOSTFR" }, { value: "vf", label: "VF" }, { value: "vo", label: "VO" }]} />
            </div>
          </div>
          <div className="mt-4 border-t border-line pt-1">
            <Toggle
              checked={preferences.showEpisodeDetails}
              onChange={(value) => update("showEpisodeDetails", value)}
              label="Détails des épisodes"
              description="Afficher les titres, dates et durées à la place des informations par défaut dans les listes d’épisodes."
            />
            <Toggle
              checked={preferences.hideEpisodeImages}
              onChange={(value) => update("hideEpisodeImages", value)}
              label="Flouter les images des épisodes"
              description="Flouter les images d’épisodes pour éviter les spoilers visuels."
            />
          </div>
        </Panel>
        <Panel id="pref-lecteur" className="scroll-mt-24">
          <PanelHeader title="Lecteur vidéo CornFlix" description="Réglez la lecture automatique et les commandes." />
          <div className="mt-1 divide-y divide-line">
            <Toggle checked={preferences.playerAutoplay} onChange={(value) => update("playerAutoplay", value)} label="Démarrer la vidéo à l’ouverture" description="La lecture se lance dès que le lecteur est prêt, sans clic sur ▶. Réglable aussi dans le menu du lecteur." />
            <Toggle checked={preferences.playerResume} onChange={(value) => update("playerResume", value)} label="Reprendre où j’en étais" description="Reprendre la lecture à la dernière position enregistrée." />
            <Toggle checked={preferences.playerAutoNext} onChange={(value) => update("playerAutoNext", value)} label="Passer à l’épisode suivant" description="À la fin de l’épisode, lancer le suivant tout seul. Réglable aussi dans le menu du lecteur." />
            <Toggle checked={preferences.playerStartMuted} onChange={(value) => update("playerStartMuted", value)} label="Démarrer sans son" description="Le son revient d’un clic sur l’icône, ou par la jauge de volume." />
            <Toggle checked={preferences.playerAutoHide} onChange={(value) => update("playerAutoHide", value)} label="Masquer les commandes" description="Les commandes disparaissent pendant la lecture." />
            <Toggle checked={preferences.playerAutoSkipIntro} onChange={(value) => update("playerAutoSkipIntro", value)} label="Passer le générique" description="Sauter automatiquement le générique d’ouverture quand sa position est connue." />
          </div>
          <div className="mt-4">
            <p className="mb-2 text-sm font-bold text-ink">Vitesse de lecture</p>
            <div className="grid grid-cols-3 gap-2">
              {([0.75, 1, 1.25, 1.5, 1.75, 2] as const).map((speed) => (
                <button
                  key={speed}
                  type="button"
                  onClick={() => update("playerSpeed", speed)}
                  data-choice="" aria-pressed={preferences.playerSpeed === speed}
                  className={cn("rounded-xl border px-3 py-2 text-xs font-bold transition", preferences.playerSpeed === speed ? "border-brand bg-brand text-white" : "border-line bg-bg text-ink hover:border-brand")}
                >
                  {speed === 1 ? "Normale" : `${String(speed).replace(".", ",")}×`}
                </button>
              ))}
            </div>
          </div>
          <div className="mt-4">
            <p className="mb-1 text-sm font-bold text-ink">Amplification du volume</p>
            <p className="mb-2 text-xs leading-relaxed text-muted">Amplifie le son au-delà de 100 % pour les vidéos trop faibles. Réglable aussi dans le menu du lecteur.</p>
            <div className="grid grid-cols-4 gap-2">
              {PLAYER_AUDIO_BOOST_LEVELS.map((boost) => (
                <button
                  key={boost}
                  type="button"
                  onClick={() => update("playerAudioBoost", boost)}
                  data-choice="" aria-pressed={preferences.playerAudioBoost === boost}
                  className={cn("rounded-xl border px-2 py-2 text-xs font-bold transition", preferences.playerAudioBoost === boost ? "border-brand bg-brand text-white" : "border-line bg-bg text-ink hover:border-brand")}
                >
                  {boost === 1 ? "Normal" : boost === 3 ? "+150 %" : `+${Math.round((boost - 1) * 100)} %`}
                </button>
              ))}
            </div>
          </div>
          <div className="mt-4">
            <p className="mb-2 text-sm font-bold text-ink">Taille des commandes</p>
            <div className="grid grid-cols-3 gap-2">
              {([
                { id: "compact", label: "Compacte" },
                { id: "normal", label: "Normale" },
                { id: "grand", label: "Grande" },
              ] as const).map((option) => (
                <button
                  key={option.id}
                  type="button"
                  onClick={() => update("playerControlsSize", option.id)}
                  data-choice="" aria-pressed={preferences.playerControlsSize === option.id}
                  className={cn("rounded-xl border px-3 py-2 text-xs font-bold transition", preferences.playerControlsSize === option.id ? "border-brand bg-brand text-white" : "border-line bg-bg text-ink hover:border-brand")}
                >
                  {option.label}
                </button>
              ))}
            </div>
          </div>
        </Panel>
        <Panel id="pref-accueil" className="scroll-mt-24">
        <PanelHeader title="Personnaliser l’accueil" description="Choisissez toutes les rubriques visibles et déplacez-les par glisser-déposer ou avec les flèches." />
        <div className="mt-4 overflow-hidden rounded-2xl border border-line bg-bg-soft">
          {orderedSections.map((section, index) => {
            const option = section.option;
            const isDragging = dragging === section.id;
            const isTarget = dragOver === section.id && !isDragging;
            const moveButton = "grid h-8 w-8 shrink-0 place-items-center rounded-full border border-line text-muted transition hover:border-brand hover:bg-brand hover:text-white disabled:cursor-not-allowed disabled:opacity-25";
            return (
              <div
                key={section.id}
                data-section-card
                onDragOver={(event) => {
                  if (!dragging || dragging === section.id) return;
                  event.preventDefault();
                  event.dataTransfer.dropEffect = "move";
                  if (dragOver !== section.id) setDragOver(section.id);
                }}
                onDragLeave={(event) => {
                  if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
                  if (dragOver === section.id) setDragOver(null);
                }}
                onDrop={(event) => {
                  event.preventDefault();
                  const source = dragging ?? (event.dataTransfer.getData("text/plain") as HomeSectionId);
                  if (source) dropSection(source, section.id);
                  setDragging(null);
                  setDragOver(null);
                }}
                className={cn(
                  "flex min-w-0 items-center gap-2 px-3 py-3 transition sm:gap-4 sm:px-4",
                  index > 0 && "border-t border-line",
                  isDragging ? "opacity-40" : "hover:bg-panel-2/40",
                  !section.enabled && "opacity-60",
                  isTarget && "bg-brand/10 ring-2 ring-inset ring-brand/60",
                )}
              >
                <span
                  draggable
                  title="Glisser pour déplacer"
                  aria-hidden="true"
                  onDragStart={(event) => {
                    event.dataTransfer.effectAllowed = "move";
                    event.dataTransfer.setData("text/plain", section.id);
                    const card = event.currentTarget.closest<HTMLElement>("[data-section-card]");
                    if (card) event.dataTransfer.setDragImage(card, 24, 24);
                    setDragging(section.id);
                  }}
                  onDragEnd={() => {
                    setDragging(null);
                    setDragOver(null);
                  }}
                  className="grid h-9 w-6 shrink-0 cursor-grab touch-none place-items-center rounded-lg text-muted transition hover:bg-panel-2 hover:text-ink active:cursor-grabbing"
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
                <span className={cn("grid h-8 w-8 shrink-0 place-items-center rounded-full text-xs font-bold", section.enabled ? "bg-brand text-white" : "bg-panel-2 text-muted")}>
                  {index + 1}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                    <p className="truncate text-sm font-semibold text-ink">{option.label}</p>
                    {!section.enabled && (
                      <span className="rounded-full border border-line px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-muted">
                        Masqué
                      </span>
                    )}
                  </div>
                  <p className="mt-0.5 hidden text-xs leading-relaxed text-muted sm:block">{option.description}</p>
                </div>
                <div className="flex shrink-0 items-center gap-1 sm:gap-2">
                  <button type="button" onClick={() => moveSection(section.id, -1)} disabled={index === 0} aria-label={`Monter ${option.label}`} title="Monter" className={moveButton}>
                    <ChevronDownIcon className="h-4 w-4 rotate-180" />
                  </button>
                  <button type="button" onClick={() => moveSection(section.id, 1)} disabled={index === orderedSections.length - 1} aria-label={`Descendre ${option.label}`} title="Descendre" className={moveButton}>
                    <ChevronDownIcon className="h-4 w-4" />
                  </button>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={section.enabled}
                  aria-label={`${section.enabled ? "Masquer" : "Afficher"} ${option.label}`}
                  onClick={() => updateSection(section.id, !section.enabled)}
                  className={cn("relative ml-1 h-6 w-11 shrink-0 rounded-full border transition sm:ml-2", section.enabled ? "border-transparent bg-[var(--color-brand)]" : "border-line bg-panel-2")}
                >
                  <span className={cn("absolute top-0.5 h-[18px] w-[18px] rounded-full bg-white shadow transition-all", section.enabled ? "left-[22px]" : "left-0.5")} />
                </button>
              </div>
            );
          })}
        </div>
      </Panel>
        <Panel id="pref-catalogue" className="scroll-mt-24">
        <PanelHeader title="Catalogue et calendrier" description="Choisissez le tri et la vue par défaut." />
        <div className="mt-4 grid gap-5 sm:grid-cols-2">
          <div>
            <p className="text-sm font-medium text-ink">Tri par défaut du catalogue</p>
            <p className="mt-0.5 text-xs leading-relaxed text-muted">Ce tri s’applique à l’ouverture du catalogue.</p>
            <div className="mt-2 grid gap-2">
              {([
                { id: "note", label: "Les mieux notés" },
                { id: "recent", label: "Les plus récents" },
                { id: "az", label: "De A à Z" },
              ] as const).map((option) => (
                <button
                  key={option.id}
                  type="button"
                  onClick={() => update("defaultCatalogSort", option.id)}
                  data-choice="" aria-pressed={preferences.defaultCatalogSort === option.id}
                  className={cn("flex min-h-10 items-center justify-between rounded-xl border px-3 text-left text-xs font-semibold transition", preferences.defaultCatalogSort === option.id ? "border-brand bg-brand text-white" : "border-line bg-bg text-ink hover:border-brand")}
                >
                  {option.label}
                  {preferences.defaultCatalogSort === option.id && <span aria-hidden="true" className="text-inherit">✓</span>}
                </button>
              ))}
            </div>
          </div>
          <div>
            <p className="text-sm font-medium text-ink">Vue d’ouverture du calendrier</p>
            <p className="mt-0.5 text-xs leading-relaxed text-muted">Vous pouvez aussi changer de vue dans le calendrier.</p>
            <div className="mt-2 grid grid-cols-2 gap-2">
              {([
                { id: "timeline", label: "Fil chronologique" },
                { id: "grid", label: "Grille calendrier" },
              ] as const).map((option) => (
                <button
                  key={option.id}
                  type="button"
                  onClick={() => update("calendarView", option.id)}
                  data-choice="" aria-pressed={preferences.calendarView === option.id}
                  className={cn("min-h-10 rounded-xl border px-3 text-left text-xs font-semibold transition", preferences.calendarView === option.id ? "border-brand bg-brand text-white" : "border-line bg-bg text-ink hover:border-brand")}
                >
                  {option.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      </Panel>
      </div>
      {(dirty || status) && (
        <div className="sticky bottom-3 z-20 flex flex-wrap items-center justify-end gap-3 rounded-2xl border border-line bg-panel p-3 shadow-lg">
          {status && <div className="min-w-0 flex-1 basis-48"><Alert status={status} /></div>}
          {dirty && <>
            <span className="mr-auto hidden text-sm text-muted sm:inline">Modifications non enregistrées</span>
            <button type="button" disabled={busy} onClick={() => {setPreferences(user.preferences); setStatus(null);}}
              className="px-3 py-2 text-sm font-semibold text-muted hover:text-ink">Annuler</button>
            <SaveButton busy={busy}>Enregistrer</SaveButton>
          </>}
        </div>
      )}
    </form>
  );
}
