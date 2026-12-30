"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";

const STORAGE_KEY = "cornflix-cookie-consent-v1";

/** Bandeau d'information : le site n'utilise que des cookies essentiels. */
export function CookieConsent() {
  const pathname = usePathname() ?? "";
  const [visible, setVisible] = useState(false);
  const immersive =
    pathname.startsWith("/watch") ||
    pathname.startsWith("/regarder") ||
    /^\/mangas\/[^/]+\/\d+/.test(pathname);

  useEffect(() => {
    try {
      if (!localStorage.getItem(STORAGE_KEY)) setVisible(true);
    } catch {
      // Stockage local indisponible : le bandeau reste masqué.
    }
  }, []);

  if (!visible || immersive) return null;

  const accept = () => {
    try {
      localStorage.setItem(STORAGE_KEY, "accepted");
    } catch {
      // Sans stockage local, le bandeau se ferme pour la session en cours.
    }
    setVisible(false);
  };

  return (
    <div
      role="dialog"
      aria-live="polite"
      aria-label="Information sur les cookies"
      className="fixed inset-x-3 bottom-3 z-[130] mx-auto flex max-w-3xl flex-col gap-3 rounded-2xl border border-line bg-panel/95 p-4 text-sm shadow-2xl backdrop-blur sm:flex-row sm:items-center sm:px-5"
    >
      <p className="flex-1 leading-6 text-muted">
        CornFlix utilise uniquement des cookies essentiels au fonctionnement du site (connexion et
        préférences). Aucun cookie publicitaire n’est déposé.{" "}
        <Link href="/confidentialite" className="text-ink underline underline-offset-2">
          En savoir plus
        </Link>
      </p>
      <button
        type="button"
        onClick={accept}
        className="inline-flex h-10 shrink-0 items-center justify-center rounded-full bg-brand px-5 text-sm font-bold text-white transition hover:brightness-110"
      >
        J’ai compris
      </button>
    </div>
  );
}
