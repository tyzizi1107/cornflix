"use client";

import type { ReactNode } from "react";
import { useOptionalAuth } from "@/components/auth/auth-provider";
import { HomeCardDisplayScope } from "./home-card-display";
import { resolveCardDisplay } from "@/lib/card-display";
import type { HomeSectionSetting } from "@/lib/home-editor";
import { DEFAULT_PREFERENCES } from "@/lib/preferences";

export function HomeSections({
  sections,
  layoutSections,
}: {
  sections: Record<string, ReactNode>;
  layoutSections: HomeSectionSetting[];
}) {
  const auth = useOptionalAuth();
  const preferences = auth && !auth.loading && auth.user ? auth.user.preferences : DEFAULT_PREFERENCES;
  const adminEnabled = new Map(layoutSections.map((section) => [section.id, section.enabled]));
  const prefMap = new Map<string, boolean>(
    preferences.homeSections.map((section) => [section.id, section.enabled]),
  );

  let ids: string[];
  if (!preferences.homeSectionsCustomized) {
    // Ordre défini par l'administration, en respectant les rubriques masquées par l'utilisateur.
    ids = layoutSections
      .filter((section) => section.enabled && sections[section.id] && prefMap.get(section.id) !== false)
      .map((section) => section.id);
  } else {
    ids = [];
    const seen = new Set<string>();
    for (const section of preferences.homeSections) {
      if (
        !section.enabled ||
        adminEnabled.get(section.id) !== true ||
        !sections[section.id] ||
        seen.has(section.id)
      )
        continue;
      seen.add(section.id);
      ids.push(section.id);
    }
    // Nouvelles rubriques ajoutées par l'administration depuis la personnalisation.
    for (const section of layoutSections) {
      if (!section.enabled || seen.has(section.id) || !sections[section.id]) continue;
      if (prefMap.get(section.id) === false) continue;
      seen.add(section.id);
      ids.push(section.id);
    }
  }

  return (
    <div
      id="accueil-sections"
      className="relative mx-auto mt-8 max-w-[1480px] space-y-12 px-4 sm:mt-10 sm:px-6 lg:px-10"
    >
      {ids.map((id) => (
        <HomeCardDisplayScope key={id} display={resolveCardDisplay(layoutSections.find(section => section.id === id)?.id, layoutSections.find(section => section.id === id)?.display)}>{sections[id]}</HomeCardDisplayScope>
      ))}
    </div>
  );
}
