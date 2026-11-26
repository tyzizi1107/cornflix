"use client";

/**
 * Paramètres du lecteur — petit panneau, pas un grand tableau.
 *
 * Refait d'après les maquettes fournies (Moviez / référence « Animeo ») : une
 * liste de sections, chacune avec son icône dans un carré dégradé, son libellé
 * (« Langue », « Lecteur source »…) et sa valeur actuelle en dessous, puis une
 * flèche. Un clic ouvre la section au même endroit (la liste est remplacée),
 * sans colonne latérale ni fenêtre à deux volets.
 *
 * Largeur fixe de 300 px, en-tête « Paramètres » + « Personnalise ta lecture »,
 * croix ronde, sections groupées sous « VIDÉO » et « LECTURE ».
 *
 * Le panneau ne décide de rien : il reçoit l'état et rend des choix. Toute la
 * logique (langue, source, piste, sous-titres) reste dans le lecteur.
 */

import { useState } from "react";

import { cn } from "@/lib/utils";

export type SettingsChoice = {
  key: string;
  label: string;
  hint?: string;
  active: boolean;
  disabled?: boolean;
};

export type SettingsToggle = {
  key: string;
  label: string;
  value: boolean;
};

type SectionId = "langue" | "source" | "qualite" | "sous-titres" | "vitesse" | "cadrage" | "lecture";

type SettingsPanelProps = {
  /** Langue regardée (VF / VOSTFR). */
  language: string;
  /** Libellé de la source en cours, affiché sous « Lecteur source ». */
  sourceLabel: string;
  languages: SettingsChoice[];
  sources: SettingsChoice[];
  qualities: SettingsChoice[];
  framings: SettingsChoice[];
  subtitles: SettingsChoice[];
  speeds: SettingsChoice[];
  toggles: SettingsToggle[];
  hasQualities: boolean;
  hasSubtitles: boolean;
  hasToggles: boolean;
  onLanguage: (key: string) => void;
  onSource: (key: string) => void;
  onQuality: (key: string) => void;
  onFraming: (key: string) => void;
  onSubtitle: (key: string) => void;
  onSpeed: (key: string) => void;
  onToggle: (key: string) => void;
  onClose: () => void;
};

/** Une section de la liste : icône dans un carré, libellé, valeur, flèche. */
type Section = {
  id: SectionId;
  label: string;
  value: (props: SettingsPanelProps) => string;
  tone: string;
  icon: string;
  group: "video" | "lecture";
};

const activeLabel = (choices: SettingsChoice[], fallback = "—") =>
  choices.find((choice) => choice.active)?.label ?? fallback;

const ICON_GLOBE =
  "M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20Zm6.9 6h-2.5a12 12 0 0 0-1.2-3.1A8 8 0 0 1 18.9 8ZM12 4c.7 1 1.3 2.3 1.7 4h-3.4C10.7 6.3 11.3 5 12 4ZM4.3 14a8 8 0 0 1 0-4h2.9a18 18 0 0 0 0 4Zm.8 2h2.5c.3 1.1.7 2.2 1.2 3.1A8 8 0 0 1 5.1 16Zm2.5-8H5.1a8 8 0 0 1 3.7-3.1A12 12 0 0 0 7.6 8ZM12 20c-.7-1-1.3-2.3-1.7-4h3.4c-.4 1.7-1 3-1.7 4Zm2.1-6H9.9a16 16 0 0 1 0-4h4.2a16 16 0 0 1 0 4Zm.5 5.1c.5-.9.9-2 1.2-3.1h2.5a8 8 0 0 1-3.7 3.1ZM16.8 14a18 18 0 0 0 0-4h2.9a8 8 0 0 1 0 4Z";

const SECTIONS: Section[] = [
  {
    id: "langue",
    label: "Langue",
    value: (props) => activeLabel(props.languages, props.language),
    tone: "from-[#ff8a4c] to-[#e2401a]",
    icon: ICON_GLOBE,
    group: "video",
  },
  {
    id: "source",
    label: "Lecteur source",
    value: (props) => activeLabel(props.sources, props.sourceLabel),
    tone: "from-[#ff8a4c] to-[#e2401a]",
    icon: "M4 6h16v3H4Zm0 4.5h16v3H4Zm0 4.5h16v3H4Z",
    group: "video",
  },
  {
    id: "qualite",
    label: "Qualité",
    value: (props) => activeLabel(props.qualities, "Automatique"),
    tone: "from-[#ff8a4c] to-[#e2401a]",
    icon: "M4 5h16v12H4Zm0 14h16v2H4Z",
    group: "video",
  },
  {
    id: "sous-titres",
    label: "Sous-titres",
    value: (props) => activeLabel(props.subtitles, "Désactivés"),
    tone: "from-[#5a8cff] to-[#2b4bd6]",
    icon: "M3 5h18v14H3Zm3 9h4v2H6Zm6 0h6v2h-6ZM6 10h2v2H6Zm4 0h8v2h-8Z",
    group: "video",
  },
  {
    id: "vitesse",
    label: "Vitesse de lecture",
    value: (props) => activeLabel(props.speeds, "Normale"),
    tone: "from-[#ff8a4c] to-[#e2401a]",
    icon: "M12 4a8 8 0 1 0 8 8h-2a6 6 0 1 1-6-6Zm1 2v6l5 3 .9-1.5-4-2.3V6Z",
    group: "lecture",
  },
  {
    id: "cadrage",
    label: "Adaptation à l'écran",
    value: (props) => activeLabel(props.framings, "Désactivé"),
    tone: "from-[#ff8a4c] to-[#e2401a]",
    icon: "M4 9V4h5v2H6v3Zm11-5h5v5h-2V6h-3ZM4 15h2v3h3v2H4Zm14 0h2v5h-5v-2h3Z",
    group: "lecture",
  },
  {
    id: "lecture",
    label: "Lecture",
    value: (props) => `${props.toggles.filter((toggle) => toggle.value).length} option(s) active(s)`,
    tone: "from-[#5a8cff] to-[#2b4bd6]",
    icon: "M8 5v14l11-7Z",
    group: "lecture",
  },
];

const HINTS: Record<SectionId, string> = {
  langue: "Le choix s'applique tout de suite et reste pour les épisodes suivants.",
  source: "Si un flux ne démarre pas, prenez-en un autre : ils viennent de lecteurs différents.",
  qualite: "Selon la connexion, ou la plus nette disponible.",
  "sous-titres": "Le choix est retenu d'un épisode à l'autre.",
  cadrage: "Comment l'image remplit l'écran.",
  vitesse: "Ne change pas la qualité du flux.",
  lecture: "Réglages enregistrés sur votre compte.",
};

function Chevron({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={cn("h-4 w-4", className)} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="m9 6 6 6-6 6" />
    </svg>
  );
}

function Check() {
  return (
    <svg viewBox="0 0 24 24" className="h-4 w-4 shrink-0 text-[#ff8a4c]" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
      <path d="m5 12.5 4.5 4.5L19 7" />
    </svg>
  );
}

export function PlayerSettings(props: SettingsPanelProps) {
  const { onClose } = props;
  const sections = SECTIONS.filter((entry) => {
    if (entry.id === "source") return props.sources.length > 0;
    if (entry.id === "qualite") return props.hasQualities;
    if (entry.id === "sous-titres") return props.hasSubtitles;
    if (entry.id === "lecture") return props.hasToggles;
    // Une section sans choix ne mène nulle part : on ne la montre pas.
    if (entry.id === "langue") return props.languages.length > 1;
    if (entry.id === "vitesse") return props.speeds.length > 0;
    if (entry.id === "cadrage") return props.framings.length > 0;
    // « Adaptation à l'écran » est un réglage CÔTÉ, pas un choix de lecture :
    // la référence le met sur la barre, pas dans ce panneau.
    if (entry.id === "cadrage") return false;
    return true;
  });
  const [open, setOpen] = useState<SectionId | null>(null);
  const current = open && sections.some((entry) => entry.id === open) ? open : null;

  const choices: Record<SectionId, SettingsChoice[]> = {
    langue: props.languages,
    source: props.sources,
    qualite: props.qualities,
    cadrage: props.framings,
    "sous-titres": props.subtitles,
    vitesse: props.speeds,
    lecture: [],
  };
  const handlers: Record<SectionId, (key: string) => void> = {
    langue: props.onLanguage,
    source: props.onSource,
    qualite: props.onQuality,
    cadrage: props.onFraming,
    "sous-titres": props.onSubtitle,
    vitesse: props.onSpeed,
    lecture: props.onToggle,
  };

  return (
    <div
      onClick={(event) => event.stopPropagation()}
      role="dialog"
      aria-label="Paramètres du lecteur"
      className="absolute bottom-full right-0 z-50 mb-3 w-[300px] overflow-hidden rounded-2xl border border-white/10 bg-[#1a1a1c] shadow-[0_24px_60px_-12px_rgba(0,0,0,.85)]"
    >
      <div className="flex items-start gap-3 px-4 pb-2 pt-4">
        <div className="min-w-0 flex-1">
          <p className="text-[15px] font-bold text-white">Paramètres</p>
          <p className="mt-0.5 text-[11.5px] text-white/45">Personnalise ta lecture</p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Fermer les paramètres"
          className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-white/[0.07] text-white/70 transition hover:bg-white/15 hover:text-white"
        >
          <svg viewBox="0 0 24 24" className="h-3.5 w-3.5 fill-current">
            <path d="M18.3 5.7 12 12l6.3 6.3-1.4 1.4L10.6 13.4 5.7 18.3 4.3 16.9 10.6 10.6 4.3 4.3 5.7 2.9l6.3 6.3 4.9-4.9z" />
          </svg>
        </button>
      </div>

      <div className="max-h-[340px] overflow-y-auto px-2 pb-2">
        {current === null ? (
          <>
            {(["video", "lecture"] as const).map((group) => {
              const list = sections.filter((entry) => entry.group === group);
              if (list.length === 0) return null;
              return (
                <div key={group}>
                  <p className="px-3 pb-1 pt-2 text-[10px] font-semibold uppercase tracking-[0.14em] text-white/35">
                    {group === "video" ? "Vidéo" : "Lecture"}
                  </p>
                  {list.map((entry) => (
                    <button
                      key={entry.id}
                      type="button"
                      onClick={() => setOpen(entry.id)}
                      className="mb-0.5 flex w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left transition hover:bg-white/[0.06]"
                    >
                      <span className={cn("grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-gradient-to-br text-white", entry.tone)}>
                        <svg viewBox="0 0 24 24" className="h-4 w-4 fill-current">
                          <path d={entry.icon} />
                        </svg>
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[13px] font-semibold text-white">{entry.label}</span>
                        <span className="mt-0.5 block truncate text-[11.5px] text-white/45">{entry.value(props)}</span>
                      </span>
                      <Chevron className="shrink-0 text-white/30" />
                    </button>
                  ))}
                </div>
              );
            })}
          </>
        ) : (
          <>
            <button
              type="button"
              onClick={() => setOpen(null)}
              className="mt-1 flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left transition hover:bg-white/[0.06]"
            >
              <Chevron className="rotate-180 text-white/40" />
              <span className="text-[12.5px] font-semibold text-white/80">
                {sections.find((entry) => entry.id === current)?.label}
              </span>
            </button>
            <p className="px-3 pb-2 pt-0.5 text-[11px] leading-snug text-white/35">{HINTS[current]}</p>
            {current === "lecture" ? (
              <div className="space-y-0.5">
                {props.toggles.map((option) => (
                  <button
                    key={option.key}
                    type="button"
                    onClick={() => props.onToggle(option.key)}
                    role="switch"
                    aria-checked={option.value}
                    className="flex w-full items-center justify-between gap-3 rounded-xl px-3 py-2.5 text-left transition hover:bg-white/[0.06]"
                  >
                    <span className="min-w-0 text-[12.5px] font-medium text-white">{option.label}</span>
                    <span className={cn("relative h-5 w-9 shrink-0 rounded-full transition", option.value ? "bg-[#e2401a]" : "bg-white/20")}>
                      <span className={cn("absolute top-0.5 h-4 w-4 rounded-full bg-white transition-all", option.value ? "left-[18px]" : "left-0.5")} />
                    </span>
                  </button>
                ))}
              </div>
            ) : (
              <div className="space-y-0.5">
                {choices[current].map((choice) => (
                  <button
                    key={choice.key}
                    type="button"
                    onClick={() => {
                      if (choice.disabled) return;
                      handlers[current](choice.key);
                      if (current !== "langue") setOpen(null);
                    }}
                    aria-pressed={choice.active}
                    disabled={choice.disabled}
                    className={cn(
                      "flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition",
                      choice.active ? "bg-white/[0.09]" : "hover:bg-white/[0.05]",
                      choice.disabled && "cursor-not-allowed opacity-40",
                    )}
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[12.5px] font-medium text-white">{choice.label}</span>
                      {choice.hint && <span className="mt-0.5 block truncate text-[11px] text-white/40">{choice.hint}</span>}
                    </span>
                    {choice.active && <Check />}
                  </button>
                ))}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
