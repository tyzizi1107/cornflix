import type { Metadata } from "next";
import { ProviderManager, type SourceView } from "@/components/admin/provider-manager";
import { getProviderConfigs } from "@/lib/providers/config";
import { DISABLED_PROVIDERS, listProviders } from "@/lib/providers";
import { PROVIDER_LABELS } from "@/lib/providers/labels";

export const metadata: Metadata = { title: "CornFlix" };

export const dynamic = "force-dynamic";

export default async function AdminProvidersPage() {
  const configs = await getProviderConfigs(true);
  const providers: SourceView[] = listProviders().map((provider) => {
    const config = configs.get(provider.id);
    const locked = DISABLED_PROVIDERS.has(provider.id);
    const defaults = provider.sources ?? [];
    const enabledSources = new Set(
      config?.enabledSources ?? defaults.filter((source) => source.enabled).map((source) => source.id),
    );
    return {
      id: provider.id,
      label: PROVIDER_LABELS[provider.id] ?? provider.label,
      mediaTypes: provider.mediaTypes,
      languages: provider.languages,
      category: provider.category,
      timeoutMs: provider.timeoutMs ?? null,
      enabled: !locked && config?.enabled !== false,
      locked,
      site: config?.site ?? (provider.altHosts?.[0] ?? null),
      altHosts: provider.altHosts ?? [],
      nebule: config?.nebule ?? null,
      sources: defaults.map((source) => ({
        ...source,
        url: config?.templates?.[source.id] ?? source.url,
        enabled: enabledSources.has(source.id),
      })),
      updatedAt: config?.updatedAt ?? null,
    };
  });

  return <ProviderManager initial={providers} />;
}
