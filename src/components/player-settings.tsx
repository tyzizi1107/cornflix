"use client";

/**
 * Panneau de réglages du lecteur.
 *
 * Remplace l'ancien menu d'un seul bloc : les réglages y étaient empilés sans
 * hiérarchie, chaque section ressemblait aux autres et on ne voyait pas ce qui
 * était actif. Ici, deux colonnes de navigation à gauche (Image & son, Lecture)
 * et une seule section détaillée à droite, avec un titre et une ligne d'aide.
 *
 * Le panneau ne décide de rien : il reçoit l'état et rend des choix. Toute la
 * logique (changer de langue, de source, de piste, de sous-titres) reste dans
 * le lecteur, qui la transmet ici en actions.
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
  /** Libellé de la source en cours, affiché sous le titre. */
  sourceLabel: string;
  languages: SettingsChoice[];
  /** Les flux de la langue regardée, pour choisir d'où vient la vidéo. */
  sources: SettingsChoice[];
  qualities: SettingsChoice[];
  framings: SettingsChoice[];
  subtitles: SettingsChoice[];
  speeds: SettingsChoice[];
  toggles: SettingsToggle[];
  /** N'afficher la section des qualités que si le flux en propose plusieurs. */
  hasQualities: boolean;
  hasSubtitles: boolean;
  hasToggles: boolean;
  /** `true` quand la piste audio est choisie dans le flux (plusieurs pistes). */
  onLanguage: (key: string) => void;
  onSource: (key: string) => void;
  onQuality: (key: string) => void;
  onFraming: (key: string) => void;
  onSubtitle: (key: string) => void;
  onSpeed: (key: string) => void;
  onToggle: (key: string) => void;
  onClose: () => void;
};

const NAV: Array<{ id: SectionId; label: string; icon: string }> = [
  { id: "langue", label: "Langue", icon: "M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20Zm6.9 6h-2.5a12 12 0 0 0-1.2-3.1A8 8 0 0 1 18.9 8ZM12 4c.7 1 1.3 2.3 1.7 4h-3.4C10.7 6.3 11.3 5 12 4ZM4.3 14a8 8 0 0 1 0-4h2.9a18 18 0 0 0 0 4Zm.8 2h2.5c.3 1.1.7 2.2 1.2 3.1A8 8 0 0 1 5.1 16Zm2.5-8H5.1a8 8 0 0 1 3.7-3.1A12 12 0 0 0 7.6 8ZM12 20c-.7-1-1.3-2.3-1.7-4h3.4c-.4 1.7-1 3-1.7 4Zm2.1-6H9.9a16 16 0 0 1 0-4h4.2a16 16 0 0 1 0 4Zm.5 5.1c.5-.9.9-2 1.2-3.1h2.5a8 8 0 0 1-3.7 3.1ZM16.8 14a18 18 0 0 0 0-4h2.9a8 8 0 0 1 0 4Z" },
  { id: "source", label: "Source", icon: "M4 6h16v3H4Zm0 4.5h16v3H4Zm0 4.5h16v3H4Z" },
  { id: "qualite", label: "Qualité", icon: "M4 5h16v12H4Zm0 14h16v2H4Z" },
  { id: "sous-titres", label: "Sous-titres", icon: "M3 5h18v14H3Zm3 9h4v2H6Zm6 0h6v2h-6ZM6 10h2v2H6Zm4 0h8v2h-8Z" },
  { id: "cadrage", label: "Zoom", icon: "M4 9V4h5v2H6v3Zm11-5h5v5h-2V6h-3ZM4 15h2v3h3v2H4Zm14 0h2v5h-5v-2h3Z" },
  { id: "vitesse", label: "Vitesse", icon: "M12 4a8 8 0 1 0 8 8h-2a6 6 0 1 1-6-6Zm1 2v6l5 3 .9-1.5-4-2.3V6Z" },
  { id: "lecture", label: "Lecture", icon: "M8 5v14l11-7Z" },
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

/** Une ligne de choix : libellé, précision éventuelle, coche si active. */
function ChoiceRow({
  choice,
  onClick,
}: {
  choice: SettingsChoice;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={choice.active}
      disabled={choice.disabled}
      className={cn(
        "group flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left transition",
        choice.active ? "bg-white/[0.09]" : "hover:bg-white/[0.05]",
        choice.disabled && "cursor-not-allowed opacity-40",
      )}
    >
      <span
        className={cn(
          "grid h-4 w-4 shrink-0 place-items-center rounded-full border transition",
          choice.active ? "border-brand-2 bg-brand-2" : "border-white/25 group-hover:border-white/50",
        )}
      >
        {choice.active && <span className="h-1.5 w-1.5 rounded-full bg-white" />}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[13px] font-semibold text-white">{choice.label}</span>
        {choice.hint && <span className="mt-0.5 block truncate text-[11px] text-white/45">{choice.hint}</span>}
      </span>
    </button>
  );
}

export function PlayerSettings({
  language,
  sourceLabel,
  languages,
  sources,
  qualities,
  framings,
  subtitles,
  speeds,
  toggles,
  hasQualities,
  hasSubtitles,
  hasToggles,
  onLanguage,
  onSource,
  onQuality,
  onFraming,
  onSubtitle,
  onSpeed,
  onToggle,
  onClose,
}: SettingsPanelProps) {
  const sections = NAV.filter((entry) => {
    if (entry.id === "source") return sources.length > 0;
    if (entry.id === "qualite") return hasQualities;
    if (entry.id === "sous-titres") return hasSubtitles;
    if (entry.id === "lecture") return hasToggles;
    return true;
  });
  const [section, setSection] = useState<SectionId>(sections[0]?.id ?? "langue");
  // Une section choisie peut disparaître (aucune qualité annoncée par le flux) :
  // sans ce repli, le panneau restait vide.
  const current = sections.some((entry) => entry.id === section) ? section : sections[0]?.id ?? "langue";

  const rows: Record<SectionId, SettingsChoice[]> = {
    langue: languages,
    source: sources,
    qualite: qualities,
    cadrage: framings,
    "sous-titres": subtitles,
    vitesse: speeds,
    lecture: [],
  };
  const handlers: Record<SectionId, (key: string) => void> = {
    langue: onLanguage,
    source: onSource,
    qualite: onQuality,
    cadrage: onFraming,
    "sous-titres": onSubtitle,
    vitesse: onSpeed,
    lecture: onToggle,
  };

  return (
    <div
      // Le clic dans le panneau ne doit pas remonter au lecteur, qui ferme
      // les panneaux au clic sur la vidéo.
      onClick={(event) => event.stopPropagation()}
      role="dialog"
      aria-label="Réglages du lecteur"
      className="absolute bottom-full right-0 z-50 mb-3 w-[430px] overflow-hidden rounded-2xl border border-white/10 bg-[#141417]/98 shadow-2xl backdrop-blur"
    >
      {/* En-tête : ce qui joue, en une ligne. */}
      <div className="flex items-start gap-3 border-b border-white/[0.07] px-4 py-3">
        <div className="min-w-0 flex-1">
          <p className="text-[13px] font-semibold text-white">Réglages</p>
          <p className="mt-0.5 truncate text-[11px] text-white/45">
            {language} · {sourceLabel}
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Fermer les réglages"
          className="-mr-1 -mt-1 grid h-7 w-7 place-items-center rounded-md text-white/50 transition hover:bg-white/10 hover:text-white"
        >
          <svg viewBox="0 0 24 24" className="h-4 w-4 fill-current">
            <path d="M18.3 5.7 12 12l6.3 6.3-1.4 1.4L10.6 13.4 5.7 18.3 4.3 16.9 10.6 10.6 4.3 4.3 5.7 2.9l6.3 6.3 4.9-4.9z" />
          </svg>
        </button>
      </div>

      <div className="flex min-h-[232px]">
        {/* Navigation : une seule section affichée à la fois. */}
        <nav className="w-[132px] shrink-0 border-r border-white/[0.07] p-2">
          {sections.map((entry) => (
            <button
              key={entry.id}
              type="button"
              onClick={() => setSection(entry.id)}
              aria-current={current === entry.id}
              className={cn(
                "mb-0.5 flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[12px] font-semibold transition",
                current === entry.id ? "bg-white/[0.09] text-white" : "text-white/55 hover:bg-white/[0.04] hover:text-white/85",
              )}
            >
              <svg viewBox="0 0 24 24" className={cn("h-3.5 w-3.5 shrink-0 fill-current", current === entry.id ? "text-brand-2" : "opacity-60")}>
                <path d={entry.icon} />
              </svg>
              <span className="truncate">{entry.label}</span>
            </button>
          ))}
        </nav>

        {/* Contenu de la section choisie. */}
        <div className="min-w-0 flex-1 p-3">
          <p className="mb-2 px-1 text-[11px] leading-snug text-white/40">{HINTS[current]}</p>
          {current === "lecture" ? (
            <div className="space-y-0.5">
              {toggles.map((option) => (
                <button
                  key={option.key}
                  type="button"
                  onClick={() => onToggle(option.key)}
                  role="switch"
                  aria-checked={option.value}
                  className="flex w-full items-center justify-between gap-3 rounded-lg px-3 py-2.5 text-left transition hover:bg-white/[0.05]"
                >
                  <span className="text-[13px] font-semibold text-white">{option.label}</span>
                  <span className={cn("relative h-4 w-7 shrink-0 rounded-full transition", option.value ? "bg-brand-2" : "bg-white/20")}>
                    <span className={cn("absolute top-0.5 h-3 w-3 rounded-full bg-white transition-all", option.value ? "left-3.5" : "left-0.5")} />
                  </span>
                </button>
              ))}
            </div>
          ) : (
            <div className="max-h-[168px] space-y-0.5 overflow-y-auto pr-1">
              {rows[current].map((choice) => (
                <ChoiceRow key={choice.key} choice={choice} onClick={() => handlers[current](choice.key)} />
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
