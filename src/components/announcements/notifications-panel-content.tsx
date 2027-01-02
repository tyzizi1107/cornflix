"use client";

import Link from "next/link";
import { AnnouncementLinkArrow } from "./announcement-link-arrow";
import { AnnouncementImages } from "./announcement-images";
import { CloseIcon } from "@/components/icons";
import { useAnnouncements } from "@/components/announcements/announcements-provider";
import { useAuth } from "@/components/auth/auth-provider";

/** La liste des notifications elle-même, rendue dans le volet (ou sur /notifications). */
export function NotificationsPanelContent({ onNavigate }: { onNavigate?: () => void } = {}) {
  const { notices, dismiss, ready } = useAnnouncements();
  const { user, loading } = useAuth();

  if (loading || !ready) {
    return (
      <div role="status" aria-label="Chargement des notifications" className="space-y-3">
        {[1,2,3].map(i => (
          <div key={i} className="rounded-2xl border border-line bg-panel p-4">
            <div className="space-y-3"><div className="h-4 w-2/3 rounded-full bg-black"/><div className="h-3 rounded-full bg-black"/></div>
          </div>
        ))}
      </div>
    );
  }

  if (notices.length === 0) {
    return (
      <div className="rounded-2xl border border-dashed border-line bg-panel/30 px-5 py-14 text-center">
        <p className="font-bold text-white">Aucune nouveauté pour le moment</p>
        <p className="mt-1 text-sm text-muted">Les notifications activées apparaîtront ici.</p>
        {!user && (
          <Link href="/connexion" className="mt-4 inline-flex text-sm font-semibold text-brand-2 hover:text-white">
            Connecte-toi pour les personnaliser
          </Link>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {notices.map((notice) => (
        <article key={notice.id} className="relative rounded-2xl border border-line bg-panel/60 p-4 pr-14 sm:p-5 sm:pr-16">
          <div className="min-w-0 flex-1">
            {(notice.kind === "adminDmca" || notice.kind === "adminRequest") && <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-brand-2">Administration</p>}
            {notice.kind === "request" && <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-brand-2">Demande d’ajout</p>}
            <h2 className="text-sm font-bold text-white">{notice.title}</h2>
            <p className="mt-1 text-sm leading-relaxed text-muted">{notice.body}</p>
            <AnnouncementImages images={notice.images} compact/>
            {notice.href && (
              <Link href={notice.href} onClick={onNavigate} prefetch={notice.kind === "adminDmca" || notice.kind === "adminRequest" ? false : undefined} className="group mt-3 inline-flex items-center gap-2 text-xs font-bold text-brand-2 hover:text-white">
                {notice.linkLabel ?? (notice.kind === "monthly" ? "Découvrir la sélection" : notice.kind === "episode" ? "Voir l’anime" : notice.kind === "adminRequest" ? "Traiter la demande" : notice.kind === "request" ? "Voir mes demandes" : "En savoir plus")}
                <AnnouncementLinkArrow />
              </Link>
            )}
          </div>
          <button
            type="button"
            onClick={() => dismiss(notice.id)}
            aria-label="Masquer cette notification"
            className="absolute right-3 top-3 grid h-8 w-8 place-items-center rounded-full text-muted transition hover:bg-white/10 hover:text-white sm:right-4 sm:top-4"
          >
            <CloseIcon className="h-4 w-4" />
          </button>
        </article>
      ))}
    </div>
  );
}
