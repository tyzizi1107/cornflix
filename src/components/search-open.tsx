"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

/**
 * Ouvre la fenêtre de recherche quand on arrive par son adresse (`/recherche`).
 *
 * La fenêtre appartient à l'en-tête : cette page ne fait que la demander, puis
 * revient à l'accueil — l'adresse `/recherche` n'existe donc plus comme page.
 */
export function SearchOpen({ query }: { query: string }) {
  const router = useRouter();
  useEffect(() => {
    window.dispatchEvent(new CustomEvent("animevision:search", { detail: { query } }));
    router.replace("/");
  }, [query, router]);
  return null;
}
