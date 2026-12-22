"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

/**
 * Ouvre la fenêtre d'une fiche acteur quand on arrive par son adresse
 * (`/acteur/<id>`), puis revient à l'accueil — comme la recherche, la fiche
 * acteur n'est pas une page qu'on parcourt.
 */
export function ActorOpen({ id, name }: { id: string; name: string }) {
  const router = useRouter();
  useEffect(() => {
    window.dispatchEvent(new CustomEvent("animevision:actor", { detail: { id, name } }));
    router.replace("/");
  }, [id, name, router]);
  return null;
}
