"use client";

import { useEffect, useRef, useState, type RefObject } from "react";

import { cn } from "@/lib/utils";
import { PlayerGlass } from "./player-glass";

export type SettingsChoice = {
  key: string;
  label: string;
  hint?: string;
  active: boolean;
  disabled?: boolean;
};

type SectionId =
  | "langue"
  | "source"
  | "qualite"
  | "boost"
  | "vitesse"
  | "cadrage";

export type SettingsToggle = {
  key: string;
  label: string;
  value: boolean;
};

type SettingsPanelProps = {
  videoRef: RefObject<HTMLVideoElement | null>;
  glassFrameRef: RefObject<HTMLCanvasElement | null>;
  /** Langue regardée (VF / VOSTFR). */
  language: string;
  /** Numéro du lecteur en cours. */
  sourceLabel: string;
  languages: SettingsChoice[];
  sources: SettingsChoice[];
  qualities: SettingsChoice[];
  boosts: SettingsChoice[];
  framings: SettingsChoice[];
  speeds: SettingsChoice[];
  toggles: SettingsToggle[];
  hasQualities: boolean;
  hasToggles: boolean;
  onLanguage: (key: string) => void;
  onSource: (key: string) => void;
  onPreviewSource?: (key: string) => void;
  onPreviewLanguage?: (key: string) => void;
  onQuality: (key: string) => void;
  onBoost: (key: string) => void;
  onFraming: (key: string) => void;
  onSpeed: (key: string) => void;
  onToggle: (key: string) => void;
  onClose: () => void;
};

type Section = {
  id: SectionId;
  label: string;
  value: (props: SettingsPanelProps) => string;
  group: "video";
};

const activeLabel = (choices: SettingsChoice[], fallback = "—") =>
  choices.find((choice) => choice.active)?.label ?? fallback;

function Chevron({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      className={cn("h-4 w-4", className)}
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="m9 6 6 6-6 6" />
    </svg>
  );
}

function Check() {
  return (
    <svg
      viewBox="0 0 24 24"
      className="h-4 w-4 shrink-0 text-brand-2"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.4"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="m5 12.5 4.5 4.5L19 7" />
    </svg>
  );
}

const SECTIONS: Section[] = [
  {
    id: "langue",
    label: "Langue",
    value: (props) => activeLabel(props.languages, props.language),
    group: "video",
  },
  {
    id: "source",
    label: "Lecteur",
    value: (props) => activeLabel(props.sources, props.sourceLabel),
    group: "video",
  },
  {
    id: "qualite",
    label: "Qualité",
    value: (props) => activeLabel(props.qualities, "Automatique"),
    group: "video",
  },
  {
    id: "boost",
    label: "Amplification du volume",
    value: (props) => activeLabel(props.boosts, "Normal"),
    group: "video",
  },
  {
    id: "vitesse",
    label: "Vitesse de lecture",
    value: (props) => activeLabel(props.speeds, "Normale"),
    group: "video",
  },
  {
    id: "cadrage",
    label: "Adaptation à l'écran",
    value: (props) => activeLabel(props.framings, "Désactivé"),
    group: "video",
  },
];

export function PlayerSettings(props: SettingsPanelProps) {
  const { onClose } = props;
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (!target) return;

      // Si on clique sur le bouton d'ouverture du menu, on le laisse gérer le toggle
      if (target instanceof Element && target.closest('[data-settings-trigger="true"]')) {
        return;
      }

      if (panelRef.current && !panelRef.current.contains(target)) {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }
    };

    const handleClickCapture = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (!target) return;

      if (target instanceof Element && target.closest('[data-settings-trigger="true"]')) {
        return;
      }

      if (panelRef.current && !panelRef.current.contains(target)) {
        event.preventDefault();
        event.stopPropagation();
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        onClose();
      }
    };

    document.addEventListener("pointerdown", handlePointerDown, true);
    document.addEventListener("click", handleClickCapture, true);
    document.addEventListener("keydown", handleKeyDown);

    return () => {
      document.removeEventListener("pointerdown", handlePointerDown, true);
      document.removeEventListener("click", handleClickCapture, true);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [onClose]);

  const sections = SECTIONS.filter((entry) => {
    if (entry.id === "source") return props.sources.length > 0;
    if (entry.id === "qualite") return props.hasQualities && props.qualities.length > 0;
    if (entry.id === "boost") return props.boosts.length > 0;
    if (entry.id === "langue") return props.languages.length > 1;
    if (entry.id === "vitesse") return props.speeds.length > 0;
    if (entry.id === "cadrage") return props.framings.length > 0;
    return true;
  });

  const [open, setOpen] = useState<SectionId | null>(null);
  const previewTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (previewTimer.current) clearTimeout(previewTimer.current); }, []);
  const preview = (section: SectionId, choice?: SettingsChoice) => {
    if (previewTimer.current) clearTimeout(previewTimer.current);
    if (!choice || choice.active || choice.disabled) return;
    const callback = section === "langue" ? props.onPreviewLanguage : section === "source" ? props.onPreviewSource : undefined;
    if (callback) previewTimer.current = setTimeout(() => callback(choice.key), 120);
  };
  const current = open && sections.some((entry) => entry.id === open) ? open : null;

  const choices: Record<SectionId, SettingsChoice[]> = {
    langue: props.languages,
    source: props.sources,
    qualite: props.qualities,
    boost: props.boosts,
    cadrage: props.framings,
    vitesse: props.speeds,
  };

  const handlers: Record<SectionId, (key: string) => void> = {
    langue: props.onLanguage,
    source: props.onSource,
    qualite: props.onQuality,
    boost: props.onBoost,
    cadrage: props.onFraming,
    vitesse: props.onSpeed,
  };

  return (
    <div
      ref={panelRef}
      onClick={(event) => event.stopPropagation()}
      onPointerDown={(event) => event.stopPropagation()}
      role="dialog"
      aria-label="Paramètres du lecteur"
      className="player-settings-glass absolute bottom-full right-0 z-50 mb-3 w-[300px] overflow-hidden rounded-2xl border border-white/15 shadow-[0_24px_60px_-12px_rgba(0,0,0,.65)]"
    >
      <PlayerGlass panelRef={panelRef} videoRef={props.videoRef} glassFrameRef={props.glassFrameRef} />
      <div className="relative max-h-[340px] overflow-y-auto px-2 pb-2 pt-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {current === null ? (
          (["video"] as const).map((group) => {
            const list = sections.filter((entry) => entry.group === group);
            if (list.length === 0) return null;
            return (
              <div key={group}>
                {list.map((entry) => (
                  <button
                    key={entry.id}
                    type="button"
                    onClick={() => {
                      setOpen(entry.id);
                      preview(entry.id, choices[entry.id].find(choice => !choice.active && !choice.disabled));
                    }}
                    onPointerEnter={() => preview(entry.id, choices[entry.id].find(choice => !choice.active && !choice.disabled))}
                    onFocus={() => preview(entry.id, choices[entry.id].find(choice => !choice.active && !choice.disabled))}
                    className="mb-0.5 flex w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left transition hover:bg-white/[0.06]"
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13px] font-semibold text-white">
                        {entry.label}
                      </span>
                      <span className="mt-0.5 block truncate text-[11.5px] text-white/45">
                        {entry.value(props)}
                      </span>
                    </span>
                    <Chevron className="shrink-0 text-white/30" />
                  </button>
                ))}
              </div>
            );
          })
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
                  onPointerEnter={() => preview(current, choice)}
                  onFocus={() => preview(current, choice)}
                  aria-pressed={choice.active}
                  disabled={choice.disabled}
                  className={cn(
                    "flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition",
                    choice.active ? "bg-white/[0.09]" : "hover:bg-white/[0.05]",
                    choice.disabled && "cursor-not-allowed opacity-40",
                  )}
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[12.5px] font-medium text-white">
                      {choice.label}
                    </span>
                    {choice.hint && (
                      <span className="mt-0.5 block truncate text-[11px] text-white/40">
                        {choice.hint}
                      </span>
                    )}
                  </span>
                  {choice.active && <Check />}
                </button>
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
