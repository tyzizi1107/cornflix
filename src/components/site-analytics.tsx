"use client";

import { usePathname } from "next/navigation";
import { useEffect } from "react";

const IGNORED_PREFIXES = [
  "/admin",
  "/administration",
  "/api",
  "/compte",
  "/notifications",
  "/ma-liste",
  "/connexion",
  "/inscription",
];

/** Envoie une vue de page anonyme au compteur interne du site. */
export function SiteAnalytics() {
  const pathname = usePathname();

  useEffect(() => {
    if (!pathname) return;
    if (IGNORED_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`))) return;
    if (typeof navigator !== "undefined" && navigator.doNotTrack === "1") return;
    fetch("/api/analytics", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path: pathname }),
      keepalive: true,
    }).catch(() => undefined);
  }, [pathname]);

  return null;
}
