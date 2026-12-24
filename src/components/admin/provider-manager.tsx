"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Alert, AccountInput, FieldLabel, type StatusMessage } from "@/components/account/ui";
import { cn } from "@/lib/utils";

/**
 * Réglage des sources de lecture : activer / désactiver une source, changer son
 * domaine quand il meurt, et régler l'URL de chacun de ses lecteurs.
 *
 * Tout passe par `/api/admin/providers` (réservé à l'administration). Rien n'est
 * appliqué avant « Enregistrer », sauf l'interrupteur, immédiat.
 */

export type SourceStats = {
  provider: string;
  attempts: number;
  answered: number;
  successes: number;
  streams: number;
  empty: number;
  failures: number;
  lastAttemptAt: string | null;
  lastSuccessAt: string | null;
};

export type SourceView = {
  id: string;
  label: string;
  mediaTypes: string[];
  languages: string[];
  category: string;
  timeoutMs: number | null;
  enabled: boolean;
  locked: boolean;
  retired: boolean;
  retiredAt: string | null;
  retiredBy: string | null;
  site: string | null;
  altHosts: string[];
  nebule: string | null;
  sources: Array<{ id: string; label: string; media: string; url: string; enabled: boolean }>;
  stats: SourceStats | null;
  updatedAt: string | null;
};

type Draft = {
  enabled: boolean;
  site: string;
  nebule: string;
  templates: Record<string, string>;
  enabledSources: string[];
};

function draftOf(provider: SourceView): Draft {
  return {
    enabled: provider.enabled,
    site: provider.site ?? "",
    nebule: provider.nebule ?? "",
    templates: Object.fromEntries(provider.sources.map((source) => [source.id, source.url])),
    enabledSources: provider.sources.filter((source) => source.enabled).map((source) => source.id),
  };
}

const MEDIA_LABEL: Record<string, string> = { tv: "Séries", movie: "Films" };
const LANG_LABEL: Record<string, string> = { vf: "VF", vostfr: "VOSTFR" };

function formatWhen(value?: string | null): string {
  if (!value) return "jamais";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "jamais" : date.toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" });
}

export function ProviderManager({ initial }: { initial: SourceView[] }) {
  const [items, setItems] = useState<SourceView[]>(initial);
  const [drafts, setDrafts] = useState<Record<string, Draft>>(() =>
    Object.fromEntries(initial.map((provider) => [provider.id, draftOf(provider)])),
  );
  const [openId, setOpenId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [status, setStatus] = useState<StatusMessage>(null);

  const dirty = useMemo(() => items.some((provider) => {
    const draft = drafts[provider.id];
    if (!draft) return false;
    const current = draftOf(provider);
    return draft.enabled !== current.enabled
      || draft.site !== current.site
      || draft.nebule !== current.nebule
      || JSON.stringify(draft.enabledSources.slice().sort()) !== JSON.stringify(current.enabledSources.slice().sort())
      || JSON.stringify(draft.templates) !== JSON.stringify(current.templates);
  }), [items, drafts]);

  const applyPayload = useCallback((providers: SourceView[]) => {
    setItems(providers);
    setDrafts(Object.fromEntries(providers.map((provider) => [provider.id, draftOf(provider)])));
  }, []);

  const send = useCallback(async (payload: Record<string, unknown>, message: string) => {
    setBusyId(String(payload.provider));
    setStatus(null);
    try {
      const response = await fetch("/api/admin/providers", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = (await response.json().catch(() => ({}))) as { providers?: SourceView[]; error?: string };
      if (!response.ok || !data.providers) throw new Error(data.error ?? "Enregistrement impossible.");
      applyPayload(data.providers);
      setStatus({ type: "success", message });
    } catch (error) {
      setStatus({ type: "error", message: (error as Error).message });
    } finally {
      setBusyId(null);
    }
  }, [applyPayload]);

  const update = (id: string, patch: Partial<Draft>) => {
    setDrafts((current) => ({ ...current, [id]: { ...current[id]!, ...patch } }));
  };

  const toggle = (provider: SourceView) => {
    const draft = drafts[provider.id]!;
    const next = !draft.enabled;
    update(provider.id, { enabled: next });
    void send(
      { provider: provider.id, enabled: next },
      `${provider.label} ${next ? "activée" : "désactivée"}.`,
    );
  };

  const retire = (provider: SourceView) => {
    const next = !provider.retired;
    if (next && !window.confirm(
      `Retirer ${provider.label} des sources de lecture ? Elle ne sera plus interrogée et n’apparaîtra plus dans les résultats.`,
    )) return;
    void send(
      { provider: provider.id, retired: next },
      next ? `${provider.label} retirée des sources.` : `${provider.label} restaurée.`,
    );
  };

  const save = (provider: SourceView) => {
    const draft = drafts[provider.id]!;
    void send(
      {
        provider: provider.id,
        enabled: draft.enabled,
        site: draft.site,
        nebule: draft.nebule,
        templates: draft.templates,
        enabledSources: draft.enabledSources,
      },
      `${provider.label} enregistrée.`,
    );
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-bg px-5 py-4">
        <div>
          <h2 className="text-lg font-bold">Sources de lecture</h2>
          <p className="mt-1 max-w-2xl text-sm text-white/50">
            Activez ou coupez une source, changez son domaine quand il tombe, et réglez l’URL de
            chacun de ses lecteurs. Le tableau d’usage (tentatives, réussites, échecs) aide à retirer
            les sources jamais utilisées ou qui ne répondent plus. Les changements prennent effet dans
            la minute, sans redéploiement.
          </p>
        </div>
        {dirty ? <span className="rounded-full border border-amber-400/30 bg-amber-500/10 px-3 py-1.5 text-xs font-semibold text-amber-200">Modifications non enregistrées</span> : null}
      </div>

      <Alert status={status} />

      <ul className="space-y-3">
        {items.map((provider) => {
          const draft = drafts[provider.id] ?? draftOf(provider);
          const open = openId === provider.id;
          const busy = busyId === provider.id;
          const changed = JSON.stringify(draft) !== JSON.stringify(draftOf(provider));
          const stats = provider.stats;
          const neverUsed = !stats || stats.attempts === 0;
          const noSuccess = Boolean(stats && stats.attempts > 0 && stats.successes === 0);
          return (
            <li key={provider.id} className="overflow-hidden rounded-2xl border border-line bg-bg">
              <div className="flex flex-wrap items-center gap-3 px-5 py-4">
                <button
                  type="button"
                  onClick={() => setOpenId(open ? null : provider.id)}
                  aria-expanded={open}
                  className="flex min-w-0 flex-1 items-center gap-3 text-left"
                >
                  <span aria-hidden="true" className={cn("text-lg text-white/40 transition", open && "rotate-90")}>›</span>
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-bold text-white">{provider.label}</span>
                    <span className="mt-0.5 block truncate text-xs text-white/45">
                      {provider.mediaTypes.map((type) => MEDIA_LABEL[type] ?? type).join(" · ")}
                      {" — "}
                      {provider.languages.map((language) => LANG_LABEL[language] ?? language).join(" / ")}
                      {provider.site ? ` · ${provider.site.replace(/^https?:\/\//, "")}` : ""}
                    </span>
                  </span>
                </button>

                {neverUsed && !provider.retired ? (
                  <span className="rounded-full border border-amber-400/25 bg-amber-500/10 px-2.5 py-1 text-[10px] font-bold uppercase tracking-wide text-amber-200">
                    Jamais utilisée
                  </span>
                ) : null}
                {noSuccess && !provider.retired ? (
                  <span className="rounded-full border border-rose-400/25 bg-rose-500/10 px-2.5 py-1 text-[10px] font-bold uppercase tracking-wide text-rose-200">
                    Aucun flux
                  </span>
                ) : null}

                <span className={cn(
                  "rounded-full border px-2.5 py-1 text-[10px] font-bold uppercase tracking-wide",
                  provider.locked
                    ? "border-white/15 bg-white/5 text-white/45"
                    : provider.retired
                      ? "border-rose-400/30 bg-rose-500/10 text-rose-200"
                      : provider.enabled
                        ? "border-emerald-400/30 bg-emerald-500/10 text-emerald-300"
                        : "border-white/15 bg-white/5 text-white/45",
                )}>
                  {provider.locked ? "Coupée (code)" : provider.retired ? "Retirée" : provider.enabled ? "Active" : "Inactive"}
                </span>

                <button
                  type="button"
                  role="switch"
                  aria-checked={draft.enabled}
                  aria-label={`Activer ${provider.label}`}
                  disabled={provider.locked || provider.retired || busy}
                  onClick={() => toggle(provider)}
                  className={cn(
                    "relative h-6 w-11 shrink-0 rounded-full transition",
                    draft.enabled ? "bg-emerald-500/80" : "bg-white/15",
                    (provider.locked || provider.retired || busy) && "cursor-not-allowed opacity-40",
                  )}
                >
                  <span className={cn("absolute top-0.5 h-5 w-5 rounded-full bg-white transition-all", draft.enabled ? "left-[22px]" : "left-0.5")} />
                </button>
              </div>

              {open ? (
                <div className="border-t border-line/70 bg-black/20 px-5 py-5">
                  {provider.locked ? (
                    <p className="mb-4 rounded-xl border border-white/10 bg-white/[0.03] px-4 py-3 text-xs leading-relaxed text-white/55">
                      Cette source est coupée dans le code pour un comportement constaté (flux
                      tronqués, VF qui joue autre chose…). Elle ne se rallume pas ici : il faut
                      retirer son identifiant de <code>DISABLED_PROVIDERS</code>.
                    </p>
                  ) : null}

                  {provider.retired ? (
                    <p className="mb-4 rounded-xl border border-rose-400/25 bg-rose-500/[0.07] px-4 py-3 text-xs leading-relaxed text-rose-100">
                      Source retirée{provider.retiredAt ? ` le ${formatWhen(provider.retiredAt)}` : ""}
                      {provider.retiredBy ? ` par ${provider.retiredBy}` : ""}. Elle n’est plus
                      interrogée pour aucun épisode et n’apparaît plus dans le sélecteur des lecteurs.
                      Vous pouvez la restaurer à tout moment.
                    </p>
                  ) : null}

                  <div className="mb-5 rounded-xl border border-line/70 bg-white/[0.02] px-4 py-3">
                    <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-white/40">Usage de la source</p>
                    {stats ? (
                      <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-xs sm:grid-cols-3 lg:grid-cols-5">
                        <div>
                          <dt className="text-white/40">Interrogations</dt>
                          <dd className="font-semibold text-white">{stats.attempts}</dd>
                        </div>
                        <div>
                          <dt className="text-white/40">Réponses</dt>
                          <dd className="font-semibold text-white">{stats.answered}</dd>
                        </div>
                        <div>
                          <dt className="text-white/40">Succès</dt>
                          <dd className={cn("font-semibold", stats.successes > 0 ? "text-emerald-300" : "text-white/60")}>{stats.successes}</dd>
                        </div>
                        <div>
                          <dt className="text-white/40">Flux servis</dt>
                          <dd className="font-semibold text-white">{stats.streams}</dd>
                        </div>
                        <div>
                          <dt className="text-white/40">Échecs</dt>
                          <dd className={cn("font-semibold", stats.failures > 0 ? "text-rose-300" : "text-white/60")}>{stats.failures}</dd>
                        </div>
                        <div>
                          <dt className="text-white/40">Dernier essai</dt>
                          <dd className="font-semibold text-white">{formatWhen(stats.lastAttemptAt)}</dd>
                        </div>
                        <div>
                          <dt className="text-white/40">Dernier succès</dt>
                          <dd className="font-semibold text-white">{formatWhen(stats.lastSuccessAt)}</dd>
                        </div>
                      </dl>
                    ) : (
                      <p className="text-xs text-white/50">Aucune interrogation enregistrée depuis la mise en place du suivi.</p>
                    )}
                    <p className="mt-2 text-[11px] leading-relaxed text-white/35">
                      Une source jamais interrogée ou sans aucun succès peut être retirée sans risque :
                      elle cesse d’être appelée mais reste restaurable.
                    </p>
                  </div>

                  {provider.site !== null ? (
                  <div className="grid gap-4 sm:grid-cols-2">
                      <label className="block">
                        <FieldLabel>Domaine du site</FieldLabel>
                        <AccountInput
                          value={draft.site}
                          onChange={(event) => update(provider.id, { site: event.target.value })}
                          placeholder="https://exemple.site"
                          spellCheck={false}
                        />
                        {provider.altHosts.length > 0 ? (
                          <span className="mt-1.5 flex flex-wrap gap-1.5">
                            {provider.altHosts.map((host) => (
                              <button
                                key={host}
                                type="button"
                                onClick={() => update(provider.id, { site: host })}
                                className="rounded-full border border-line px-2.5 py-1 text-[11px] text-white/55 transition hover:border-brand/50 hover:text-white"
                              >
                                {host.replace(/^https?:\/\//, "")}
                              </button>
                            ))}
                          </span>
                        ) : null}
                      </label>

                      {provider.nebule !== null || provider.sources.some((source) => source.url.includes("nebule")) ? (
                        <label className="block">
                          <FieldLabel>Hôte annexe (bibliothèque HLS)</FieldLabel>
                          <AccountInput
                            value={draft.nebule}
                            onChange={(event) => update(provider.id, { nebule: event.target.value })}
                            placeholder="https://watch.exemple.site"
                            spellCheck={false}
                          />
                        </label>
                      ) : null}
                  </div>
                  ) : null}

                  {provider.sources.length > 0 ? (
                    <div className="mt-5">
                      <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-white/40">Lecteurs du site</p>
                      <ul className="space-y-2">
                        {provider.sources.map((source) => {
                          const on = draft.enabledSources.includes(source.id);
                          return (
                            <li key={source.id} className="rounded-xl border border-line/70 bg-white/[0.02] px-4 py-3">
                              <div className="flex flex-wrap items-center gap-2">
                                <button
                                  type="button"
                                  role="switch"
                                  aria-checked={on}
                                  aria-label={`Activer ${source.label}`}
                                  onClick={() => update(provider.id, {
                                    enabledSources: on
                                      ? draft.enabledSources.filter((id) => id !== source.id)
                                      : [...draft.enabledSources, source.id],
                                  })}
                                  className={cn(
                                    "relative h-5 w-9 shrink-0 rounded-full transition",
                                    on ? "bg-emerald-500/80" : "bg-white/15",
                                  )}
                                >
                                  <span className={cn("absolute top-0.5 h-4 w-4 rounded-full bg-white transition-all", on ? "left-[18px]" : "left-0.5")} />
                                </button>
                                <span className="text-sm font-semibold text-white">{source.label}</span>
                                <span className="rounded-full border border-line px-2 py-0.5 text-[10px] uppercase tracking-wide text-white/40">{source.media}</span>
                              </div>
                              <label className="mt-2 block">
                                <FieldLabel>URL du lecteur</FieldLabel>
                                <AccountInput
                                  value={draft.templates[source.id] ?? ""}
                                  onChange={(event) => update(provider.id, {
                                    templates: { ...draft.templates, [source.id]: event.target.value },
                                  })}
                                  spellCheck={false}
                                  className="font-mono text-xs"
                                />
                              </label>
                              <p className="mt-1.5 text-[11px] leading-relaxed text-white/35">
                                Variables : <code>{"{tmdb}"}</code> <code>{"{type}"}</code> <code>{"{anicloudType}"}</code>{" "}
                                <code>{"{season}"}</code> <code>{"{episode}"}</code> <code>{"{lang}"}</code>{" "}
                                <code>{"{lang3}"}</code> <code>{"{title}"}</code> <code>{"{id}"}</code>
                              </p>
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                  ) : null}

                  <div className="mt-5 flex flex-wrap items-center gap-3">
                    <button
                      type="button"
                      onClick={() => save(provider)}
                      disabled={busy || !changed}
                      className="inline-flex h-10 items-center rounded-xl bg-brand px-4 text-sm font-bold text-white transition disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      {busy ? "Enregistrement…" : "Enregistrer"}
                    </button>
                    <button
                      type="button"
                      onClick={() => update(provider.id, draftOf(provider))}
                      disabled={busy || !changed}
                      className="inline-flex h-10 items-center rounded-xl border border-line px-4 text-sm font-semibold text-white/70 transition hover:text-white disabled:opacity-40"
                    >
                      Annuler
                    </button>
                    {!provider.locked ? (
                      <button
                        type="button"
                        onClick={() => retire(provider)}
                        disabled={busy}
                        className={cn(
                          "inline-flex h-10 items-center rounded-xl border px-4 text-sm font-semibold transition disabled:opacity-40",
                          provider.retired
                            ? "border-emerald-400/30 bg-emerald-500/10 text-emerald-200 hover:bg-emerald-500/20"
                            : "border-rose-400/30 bg-rose-500/10 text-rose-200 hover:bg-rose-500/20",
                        )}
                      >
                        {provider.retired ? "Restaurer la source" : "Retirer la source"}
                      </button>
                    ) : null}
                    {provider.updatedAt ? (
                      <span className="text-[11px] text-white/35">
                        Modifiée le {new Date(provider.updatedAt).toLocaleString("fr-FR")}
                      </span>
                    ) : (
                      <span className="text-[11px] text-white/35">Jamais réglée : valeurs par défaut</span>
                    )}
                  </div>
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
