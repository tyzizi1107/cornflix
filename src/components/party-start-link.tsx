"use client";

import Link from "next/link";
import type { ReactNode } from "react";

/** Seul un clic explicite peut déclencher une création automatique. */
export function PartyStartLink({ href, animeId, className, label, children }: {
  href: string; animeId: string; className: string; label?: string; children: ReactNode;
}) {
  return (
    <Link aria-label={label} title={label} href={href} prefetch={false} className={className} onClick={(event) => {
      if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      try { sessionStorage.setItem("party-start:" + animeId, String(Date.now())); } catch {}
    }}>
      {children}
    </Link>
  );
}
