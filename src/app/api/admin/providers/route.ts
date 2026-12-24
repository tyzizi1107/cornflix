import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { isSameOrigin, jsonError, readJson } from "@/lib/api";
import { clearProviderConfigCache, getProviderConfigs, saveProviderConfig } from "@/lib/providers/config";
import { ALL_PROVIDERS, DISABLED_PROVIDERS, listProviders } from "@/lib/providers";
import { PROVIDER_LABELS } from "@/lib/providers/labels";
import { getAllProviderStats, type ProviderStats } from "@/lib/providers/stats";

export const dynamic = "force-dynamic";

/**
 * Réglage des sources de lecture.
 *
 * `GET`  → chaque source connue, son état, son domaine, ses lecteurs.
 * `PATCH`→ `{ provider, enabled?, site?, templates?, enabledSources?, nebule? }`
 *
 * Réservé à l'administration : couper une source change ce que tout le monde
 * peut lire, et changer un domaine change où le serveur va chercher les flux.
 */

type SourceView = {
  id: string;
  label: string;
  mediaTypes: string[];
  languages: string[];
  category: string;
  timeoutMs: number | null;
  /** État effectif (code + base). */
  enabled: boolean;
  /** `true` quand le code interdit de la rallumer (`DISABLED_PROVIDERS`). */
  locked: boolean;
  /** Source retirée depuis le centre de contrôle : inactive et restaurable. */
  retired: boolean;
  retiredAt: string | null;
  retiredBy: string | null;
  site: string | null;
  altHosts: string[];
  nebule: string | null;
  sources: Array<{ id: string; label: string; media: string; url: string; enabled: boolean }>;
  stats: ProviderStats | null;
  updatedAt: string | null;
};

async function buildView(): Promise<SourceView[]> {
  const [configs, stats] = await Promise.all([getProviderConfigs(true), getAllProviderStats()]);
  const listed = listProviders();
  return listed.map((provider) => {
    const config = configs.get(provider.id);
    const locked = DISABLED_PROVIDERS.has(provider.id);
    const defaults = provider.sources ?? [];
    const enabledSources = new Set(config?.enabledSources ?? defaults.filter((source) => source.enabled).map((source) => source.id));
    return {
      id: provider.id,
      label: PROVIDER_LABELS[provider.id] ?? provider.label,
      mediaTypes: provider.mediaTypes,
      languages: provider.languages,
      category: provider.category,
      timeoutMs: provider.timeoutMs ?? null,
      enabled: !locked && config?.enabled !== false && config?.retired !== true,
      locked,
      retired: config?.retired === true,
      retiredAt: config?.retiredAt ?? null,
      retiredBy: config?.retiredBy ?? null,
      site: config?.site ?? (provider.altHosts?.[0] ?? null),
      altHosts: provider.altHosts ?? [],
      nebule: config?.nebule ?? null,
      sources: defaults.map((source) => ({
        ...source,
        url: config?.templates?.[source.id] ?? source.url,
        enabled: enabledSources.has(source.id),
      })),
      stats: stats.get(provider.id) ?? null,
      updatedAt: config?.updatedAt ?? null,
    };
  });
}

export async function GET() {
  const session = await getSessionUser();
  if (session?.role !== "admin") return jsonError(403, "Accès réservé à l’administration.");
  return NextResponse.json({ providers: await buildView() });
}

type PatchBody = {
  provider?: unknown;
  enabled?: unknown;
  retired?: unknown;
  site?: unknown;
  templates?: unknown;
  enabledSources?: unknown;
  nebule?: unknown;
};

export async function PATCH(request: Request) {
  const session = await getSessionUser();
  if (session?.role !== "admin") return jsonError(403, "Accès réservé à l’administration.");
  if (!isSameOrigin(request)) return jsonError(403, "Requête refusée (origine inattendue).");

  const body = await readJson<PatchBody>(request);
  const providerId = typeof body?.provider === "string" ? body.provider : "";
  const definition = ALL_PROVIDERS.find((provider) => provider.id === providerId);
  if (!definition) return jsonError(404, "Source inconnue.");
  if (DISABLED_PROVIDERS.has(providerId)) {
    return jsonError(409, "Cette source est coupée dans le code (comportement constaté) : elle ne peut pas être rallumée ici.");
  }

  const patch: {
    enabled?: boolean;
    retired?: boolean;
    site?: string;
    templates?: Record<string, string>;
    enabledSources?: string[];
    nebule?: string;
  } = {};

  if (typeof body?.enabled === "boolean") patch.enabled = body.enabled;

  if (typeof body?.retired === "boolean") {
    patch.retired = body.retired;
    // Retirer une source la coupe tout de suite ; la restaurer la rallume.
    patch.enabled = !body.retired;
  }

  if (body?.site !== undefined) {
    if (body.site !== null && typeof body.site !== "string") return jsonError(400, "Domaine invalide.");
    const site = typeof body.site === "string" ? body.site.trim() : "";
    if (site && !/^https?:\/\/[^\s/]+/i.test(site)) return jsonError(400, "Le domaine doit commencer par http:// ou https://");
    patch.site = site.replace(/\/+$/, "");
  }

  if (body?.nebule !== undefined) {
    if (body.nebule !== null && typeof body.nebule !== "string") return jsonError(400, "Hôte annexe invalide.");
    const nebule = typeof body.nebule === "string" ? body.nebule.trim() : "";
    if (nebule && !/^https?:\/\/[^\s/]+/i.test(nebule)) return jsonError(400, "L’hôte annexe doit commencer par http:// ou https://");
    patch.nebule = nebule.replace(/\/+$/, "");
  }

  if (body?.templates !== undefined) {
    if (body.templates === null) {
      patch.templates = {};
    } else if (typeof body.templates !== "object") {
      return jsonError(400, "Gabarits invalides.");
    } else {
      const allowed = new Set((definition.sources ?? []).map((source) => source.id));
      const templates: Record<string, string> = {};
      for (const [id, value] of Object.entries(body.templates as Record<string, unknown>)) {
        if (!allowed.has(id)) return jsonError(400, `Lecteur inconnu : ${id}.`);
        if (typeof value !== "string" || !value.trim()) return jsonError(400, `URL vide pour ${id}.`);
        if (!/^https?:\/\//i.test(value.trim())) return jsonError(400, `L’URL de ${id} doit commencer par http:// ou https://`);
        templates[id] = value.trim();
      }
      patch.templates = templates;
    }
  }

  if (body?.enabledSources !== undefined) {
    if (!Array.isArray(body.enabledSources)) return jsonError(400, "Liste de lecteurs invalide.");
    const allowed = new Set((definition.sources ?? []).map((source) => source.id));
    const list = body.enabledSources.filter((value): value is string => typeof value === "string");
    const unknown = list.find((value) => !allowed.has(value));
    if (unknown) return jsonError(400, `Lecteur inconnu : ${unknown}.`);
    patch.enabledSources = [...new Set(list)];
  }

  await saveProviderConfig(providerId, patch, session.email ?? "admin");
  clearProviderConfigCache();
  return NextResponse.json({ providers: await buildView() });
}
