"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { useAnnouncements } from "@/components/announcements/announcements-provider";
import { CheckIcon, CloseIcon, ClockIcon } from "@/components/icons";
import { cn } from "@/lib/utils";

type RequestStatus = "pending" | "accepted" | "rejected";

type RequestItem = {
  id: string;
  title: string;
  type: "film" | "serie" | "anime" | "manga" | "autre";
  year: number | null;
  link: string;
  tmdbId: number | null;
  tmdbMediaType: "movie" | "tv" | null;
  note: string;
  status: RequestStatus;
  adminNote: string;
  createdAt: string;
  updatedAt: string;
  userName: string;
  userEmail: string;
  existing: { id: string; title: string; href: string; typeLabel: string } | null;
};

const TYPE_LABELS: Record<RequestItem["type"], string> = {
  film: "Film",
  serie: "Série",
  anime: "Anime",
  manga: "Manga / scan / webtoon",
  autre: "Autre",
};

const STATUS_STYLES: Record<RequestStatus, { label: string; tone: string }> = {
  pending: { label: "En attente", tone: "border-amber-400/30 bg-amber-400/10 text-amber-300" },
  accepted: { label: "Acceptée", tone: "border-emerald-500/30 bg-emerald-500/10 text-emerald-300" },
  rejected: { label: "Refusée", tone: "border-red-500/30 bg-red-500/10 text-red-300" },
};

const FILTERS: Array<{ value: "" | RequestStatus; label: string }> = [
  { value: "", label: "Toutes" },
  { value: "pending", label: "En attente" },
  { value: "accepted", label: "Acceptées" },
  { value: "rejected", label: "Refusées" },
];

const inputClass =
  "h-10 w-full rounded-xl border border-line bg-bg px-3 text-sm text-white outline-none transition placeholder:text-muted focus:border-brand";

function formatDate(value: string) {
  return new Intl.DateTimeFormat("fr-FR", { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));
}

function AdminRequestCard({
  item,
  busy,
  onAction,
}: {
  item: RequestItem;
  busy: boolean;
  onAction: (id: string, status: RequestStatus, note: string) => void;
}) {
  const [note, setNote] = useState(item.adminNote ?? "");
  const tone = STATUS_STYLES[item.status];

  return (
    <article className="rounded-2xl border border-line bg-panel p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="break-words text-lg font-bold text-white">{item.title}</h2>
            {item.year && <span className="rounded-full border border-line px-2 py-0.5 text-[11px] text-muted">{item.year}</span>}
          </div>
          <p className="mt-1 text-xs text-muted">
            {TYPE_LABELS[item.type] ?? item.type} · demandée le {formatDate(item.createdAt)}
          </p>
        </div>
        <span className={cn("shrink-0 rounded-full border px-3 py-1 text-xs font-semibold", tone.tone)}>
          {tone.label}
        </span>
      </div>

      {item.existing && (
        <div className="mt-4 flex flex-wrap items-center gap-2 rounded-xl border border-emerald-500/25 bg-emerald-500/10 px-3 py-2.5 text-xs text-emerald-200">
          <span className="font-semibold">
            Déjà disponible sur le catalogue : {item.existing.title} ({item.existing.typeLabel}).
          </span>
          <Link
            href={item.existing.href}
            target="_blank"
            className="font-bold text-white underline underline-offset-2 hover:text-brand-2"
          >
            Voir la fiche
          </Link>
        </div>
      )}

      <dl className="mt-4 grid gap-2 text-sm">
        <div>
          <dt className="text-xs text-muted">Demandeur</dt>
          <dd className="break-words text-white">{item.userName} · {item.userEmail}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted">Référence</dt>
          <dd className="break-all font-mono text-xs">{item.id}</dd>
        </div>
        {item.link && (
          <div>
            <dt className="text-xs text-muted">Lien{item.tmdbId ? ` · TMDB #${item.tmdbId}` : ""}</dt>
            <dd>
              <a href={item.link} target="_blank" rel="noopener noreferrer nofollow" className="break-all text-xs text-brand-2 underline underline-offset-2">
                {item.link}
              </a>
            </dd>
          </div>
        )}
        {item.note && (
          <div>
            <dt className="text-xs text-muted">Précisions du membre</dt>
            <dd className="whitespace-pre-wrap break-words leading-6 text-white/85">{item.note}</dd>
          </div>
        )}
        {item.adminNote && (
          <div>
            <dt className="text-xs text-muted">Réponse envoyée</dt>
            <dd className="whitespace-pre-wrap break-words leading-6 text-white/85">{item.adminNote}</dd>
          </div>
        )}
      </dl>

      <div className="mt-5 flex flex-wrap items-end gap-2 border-t border-line pt-4">
        <label className="min-w-[220px] flex-1">
          <span className="mb-1 block text-[11px] font-semibold text-muted">Réponse visible par le membre (optionnel)</span>
          <input
            value={note}
            onChange={(event) => setNote(event.target.value)}
            maxLength={500}
            placeholder="Ex. : Fiche ajoutée au catalogue."
            className={inputClass}
          />
        </label>
        <button
          type="button"
          disabled={busy}
          onClick={() => onAction(item.id, "accepted", note)}
          className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-4 text-xs font-semibold text-emerald-300 transition hover:bg-white hover:text-brand disabled:cursor-not-allowed disabled:opacity-50"
        >
          <CheckIcon className="size-3.5" />
          Accepter
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => onAction(item.id, "rejected", note)}
          className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-red-500/35 bg-red-500/10 px-4 text-xs font-semibold text-red-300 transition hover:bg-white hover:text-brand disabled:cursor-not-allowed disabled:opacity-50"
        >
          <CloseIcon className="size-3.5" />
          Refuser
        </button>
        {item.status !== "pending" && (
          <button
            type="button"
            disabled={busy}
            onClick={() => onAction(item.id, "pending", note)}
            className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-line bg-bg px-4 text-xs font-semibold text-muted transition hover:bg-white hover:text-brand disabled:cursor-not-allowed disabled:opacity-50"
          >
            <ClockIcon className="size-3.5" />
            Rouvrir
          </button>
        )}
      </div>
    </article>
  );
}

export function ContentRequestsAdminView({
  initialStatus = "",
  initialPage = 1,
}: {
  initialStatus?: "" | RequestStatus;
  initialPage?: number;
}) {
  const { refreshAdminNotices } = useAnnouncements();
  const [status, setStatus] = useState<"" | RequestStatus>(initialStatus);
  const [page, setPage] = useState(initialPage);
  const [items, setItems] = useState<RequestItem[]>([]);
  const [total, setTotal] = useState(0);
  const [pending, setPending] = useState(0);
  const [pages, setPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busyId, setBusyId] = useState("");
  const [message, setMessage] = useState<{ type: "success" | "error"; text: string } | null>(null);

  const load = useCallback(async (nextStatus: "" | RequestStatus, nextPage: number) => {
    setLoading(true);
    setError("");
    try {
      const params = new URLSearchParams({ page: String(nextPage) });
      if (nextStatus) params.set("status", nextStatus);
      const response = await fetch(`/api/admin/demandes?${params.toString()}`, { cache: "no-store" });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Impossible de charger les demandes.");
      setItems(Array.isArray(data.items) ? data.items : []);
      setTotal(Number(data.total) || 0);
      setPending(Number(data.pending) || 0);
      setPages(Math.max(1, Number(data.pages) || 1));
      if (Number(data.page) && Number(data.page) !== nextPage) setPage(Number(data.page));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Impossible de charger les demandes.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(status, page);
  }, [load, status, page]);

  function changeStatus(next: "" | RequestStatus) {
    setMessage(null);
    setStatus(next);
    setPage(1);
  }

  async function handleAction(id: string, nextStatus: RequestStatus, adminNote: string) {
    if (busyId) return;
    setBusyId(id);
    setMessage(null);
    try {
      const response = await fetch("/api/admin/demandes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, status: nextStatus, adminNote }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        if (data.rejected) {
          setMessage({ type: "error", text: data.error || "Aucun flux vidéo disponible : la demande a été refusée." });
          await load(status, page);
          await refreshAdminNotices();
          return;
        }
        throw new Error(data.error || "Impossible de mettre à jour la demande.");
      }
      setMessage({
        type: "success",
        text: nextStatus === "accepted"
          ? "Demande acceptée. Le membre recevra une notification."
          : nextStatus === "rejected"
            ? "Demande refusée. Le membre recevra une notification."
            : "Demande rouverte.",
      });
      await load(status, page);
      await refreshAdminNotices();
    } catch (cause) {
      setMessage({ type: "error", text: cause instanceof Error ? cause.message : "Impossible de mettre à jour la demande." });
    } finally {
      setBusyId("");
    }
  }

  return (
    <div className="space-y-4">
      <nav aria-label="Filtrer les demandes" className="flex flex-wrap gap-2">
        {FILTERS.map((filter) => (
          <button
            key={filter.value || "all"}
            type="button"
            onClick={() => changeStatus(filter.value)}
            aria-pressed={status === filter.value}
            className={cn(
              "inline-flex h-9 items-center gap-1.5 rounded-full border border-line px-4 text-xs font-semibold transition",
              status === filter.value ? "border-brand bg-brand text-white" : "bg-panel text-muted hover:bg-white hover:text-brand",
            )}
          >
            {filter.label}
            {filter.value === "pending" && (
              <span className={cn("rounded-full px-1.5 py-0.5 text-[10px]", status === "pending" ? "bg-white/20 text-white" : "bg-bg text-muted")}>
                {pending}
              </span>
            )}
          </button>
        ))}
        <span className="ml-auto inline-flex h-9 items-center text-xs text-muted">
          {total} demande{total !== 1 ? "s" : ""} affichée{total !== 1 ? "s" : ""} sur ce filtre
        </span>
      </nav>

      {message && (
        <p className={cn(
          "rounded-xl border px-4 py-3 text-sm",
          message.type === "success"
            ? "border-emerald-500/25 bg-emerald-500/10 text-emerald-300"
            : "border-red-500/25 bg-red-500/10 text-red-300",
        )}>
          {message.text}
        </p>
      )}
      {error && <p className="rounded-xl border border-red-500/25 bg-red-500/10 px-4 py-3 text-sm text-red-300">{error}</p>}

      {loading ? (
        <div className="space-y-3" aria-hidden="true">
          {[0, 1, 2].map((index) => <div key={index} className="h-48 animate-pulse rounded-2xl bg-panel" />)}
        </div>
      ) : items.length === 0 ? (
        <p className="rounded-2xl border border-line bg-panel p-6 text-sm text-muted">Aucune demande sur cette page.</p>
      ) : (
        <div className="space-y-4">
          {items.map((item) => (
            <AdminRequestCard key={item.id} item={item} busy={busyId === item.id} onAction={handleAction} />
          ))}
        </div>
      )}

      {pages > 1 && (
        <nav aria-label="Pages des demandes" className="flex items-center justify-between gap-3 text-sm">
          <button
            type="button"
            disabled={page <= 1 || loading}
            onClick={() => setPage((current) => Math.max(1, current - 1))}
            className="rounded-full border border-line bg-panel px-4 py-2 text-xs font-semibold text-ink transition hover:bg-white hover:text-brand disabled:cursor-not-allowed disabled:opacity-40"
          >
            Précédent
          </button>
          <span className="text-muted">{page} / {pages}</span>
          <button
            type="button"
            disabled={page >= pages || loading}
            onClick={() => setPage((current) => Math.min(pages, current + 1))}
            className="rounded-full border border-line bg-panel px-4 py-2 text-xs font-semibold text-ink transition hover:bg-white hover:text-brand disabled:cursor-not-allowed disabled:opacity-40"
          >
            Suivant
          </button>
        </nav>
      )}
    </div>
  );
}
