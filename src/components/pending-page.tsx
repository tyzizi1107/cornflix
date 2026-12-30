"use client";

import { recentlyVisited } from "@/lib/visited-pages";
import { useLinkStatus } from "next/link";
import { createPortal } from "react-dom";
import { CalendarPreview } from "./calendar/calendar-loading";
import { CatalogueLoading, MediaLoading, MovieLoading, SeriesLoading } from "./page-placeholders";

/** Montrer la destination avant même la réception du premier fragment serveur. */
export function PendingPage({ href }: { href: string }) {
  const { pending } = useLinkStatus();
  if (!pending || recentlyVisited(href)) return null;
  const path = href.split("?")[0];
  const preview = path === "/" ? <MediaLoading />
    : path === "/catalogue" ? <CatalogueLoading />
    : path === "/calendrier" ? <CalendarPreview />
    : (path.startsWith("/film/") || path.startsWith("/movie/")) ? <MovieLoading />
    : (path.startsWith("/serie/") || path.startsWith("/anime/")) ? <SeriesLoading /> : null;
  return preview && createPortal(
    <div data-pending-page={path} className="fixed inset-0 z-30 overflow-hidden bg-bg">{preview}</div>,
    document.body,
  );
}
