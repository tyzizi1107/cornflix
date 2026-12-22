"use client";

import { useEffect, useRef, useState } from "react";
import { useAuth } from "@/components/auth/auth-provider";
import {
  AccountInput,
  Alert,
  FieldLabel,
  Panel,
  PanelHeader,
  SaveButton,
  type StatusMessage,
} from "@/components/account/ui";
import { CheckIcon, PlusIcon, ChevronLeftIcon, ChevronRightIcon } from "@/components/icons";
import { AVATAR_OPTIONS, avatarImageSrc, normalizeAvatar } from "@/lib/avatar";
import { cn } from "@/lib/utils";

export function ProfilePanel({ onPreview }: { onPreview: (value: {name: string; avatar: string}) => void }) {
  const { user, setUser } = useAuth();
  const avatarCarousel = useRef<HTMLDivElement>(null);
  const touchStartX = useRef<number | null>(null);
  const ignoreNextAvatarClick = useRef(false);
  const [name, setName] = useState(user?.name ?? "");
  const [avatar, setAvatar] = useState(normalizeAvatar(user?.avatar));
  const [avatarStart, setAvatarStart] = useState(0);
  const [visibleAvatarCount, setVisibleAvatarCount] = useState(4);
  const [status, setStatus] = useState<StatusMessage>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => { onPreview({ name, avatar }); }, [name, avatar, onPreview]);

  const uploadAvatar = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    setStatus(null);
    try {
      const form = new FormData();
      form.append("avatar", file);
      const response = await fetch("/api/compte/profile/avatar", { method: "POST", body: form });
      const payload = (await response.json().catch(() => ({}))) as { user?: typeof user; error?: string };
      if (!response.ok || !payload.user) {
        setStatus({ type: "error", message: payload.error ?? "Téléversement impossible." });
        return;
      }
      setUser(payload.user);
      setAvatar(payload.user.avatar);
      setStatus({ type: "success", message: "Image de profil mise à jour." });
    } catch {
      setStatus({ type: "error", message: "Impossible de joindre le serveur." });
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    const container = avatarCarousel.current;
    if (!container) return;
    const updateVisibleCount = () => {
      const count = Math.min(10, AVATAR_OPTIONS.length, Math.max(1, Math.floor((container.clientWidth + 4) / 68)));
      setVisibleAvatarCount(count);
      const selected = Math.max(0, AVATAR_OPTIONS.findIndex(option => option === user?.avatar));
      setAvatarStart(Math.min(Math.floor(selected / count) * count, AVATAR_OPTIONS.length - count));
    };
    updateVisibleCount();
    const observer = new ResizeObserver(updateVisibleCount);
    observer.observe(container);
    return () => observer.disconnect();
  }, [user?.avatar]);

  if (!user) return null;

  const dirty = name.trim() !== user.name || avatar !== normalizeAvatar(user.avatar);

  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setBusy(true);
    setStatus(null);

    try {
      const response = await fetch("/api/compte/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, avatar }),
      });
      const payload = (await response.json().catch(() => ({}))) as {
        user?: typeof user;
        error?: string;
        details?: Record<string, string> | null;
      };

      if (!response.ok || !payload.user) {
        setStatus({
          type: "error",
          message: payload.details?.name ?? payload.error ?? "Enregistrement impossible.",
        });
        return;
      }

      setUser(payload.user);
      setStatus({ type: "success", message: "Profil mis à jour." });
    } catch {
      setStatus({ type: "error", message: "Impossible de joindre le serveur." });
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-4">
      <Panel>
        <PanelHeader
          title="Mon profil"
          action={dirty ? <span className="hidden rounded-full border border-line bg-bg px-3 py-1.5 text-xs font-medium text-muted sm:inline-flex">Modifications en attente</span> : undefined}
        />

        <div className="mt-6 flex flex-col gap-5 sm:flex-row sm:items-center sm:gap-8">
          <img
            src={avatarImageSrc(avatar)}
            alt="Aperçu de l’avatar"
            className="size-24 shrink-0 self-center rounded-full object-cover ring-2 ring-brand ring-offset-4 ring-offset-panel sm:size-32"
          />

          <div className="grid min-w-0 flex-1 gap-4">
            <div>
              <label htmlFor="display-name">
                <FieldLabel>Nom d'affichage</FieldLabel>
              </label>
              <AccountInput
                id="display-name"
                value={name}
                onChange={(event) => setName(event.target.value)}
                maxLength={40}
                placeholder="Votre nom"
                autoComplete="nickname"
              />
            </div>
            <div className="min-w-0">
              <FieldLabel>Adresse e-mail</FieldLabel>
              <div className="flex h-12 items-center justify-between gap-3 rounded-xl border border-line bg-bg px-4">
                <span className="truncate text-sm text-muted" title={user.email}>{user.email}</span>
                <span className="hidden shrink-0 rounded-full bg-panel px-3 py-1 text-xs text-muted sm:block">Lecture seule</span>
              </div>

            </div>
          </div>
        </div>

        <div className="mt-7 border-t border-line pt-5">
          <div className="mb-4 flex items-center justify-between gap-2">
            <h3 className="text-base font-semibold text-ink">Choisir un avatar</h3>
            <span aria-live="polite" className="text-xs tabular-nums text-muted">{avatarStart+1}–{Math.min(avatarStart+visibleAvatarCount, AVATAR_OPTIONS.length)} sur {AVATAR_OPTIONS.length}</span>
          </div>
          {user.role === "admin" && (
            <div className="mb-4 mt-2">
              <FieldLabel>Importer une image ou un GIF (administrateur)</FieldLabel>
              <div className="mt-2 flex items-center gap-3">
                <input
                  id="custom-avatar-file"
                  type="file"
                  accept="image/gif,image/png,image/jpeg,image/webp,.gif,.png,.jpg,.jpeg,.webp"
                  disabled={busy}
                  onChange={(event) => {
                    void uploadAvatar(event.currentTarget.files?.[0]);
                    event.currentTarget.value = "";
                  }}
                  className="peer sr-only"
                />
                <label htmlFor="custom-avatar-file" aria-label="Choisir un fichier avatar" title="Choisir un fichier avatar" className="grid h-11 w-11 shrink-0 cursor-pointer place-items-center rounded-xl border border-brand/45 bg-brand/15 text-brand-2 transition hover:bg-brand/30 peer-focus-visible:ring-2 peer-focus-visible:ring-brand-2 peer-focus-visible:ring-offset-2 peer-focus-visible:ring-offset-panel peer-disabled:cursor-not-allowed peer-disabled:opacity-50">
                  <PlusIcon className="h-5 w-5" />
                </label>
                <span className="text-xs font-medium text-white/75">Ajouter une image ou un GIF</span>
              </div>
              <p className="mt-1.5 text-[11px] text-muted/80">
                Réservé aux administrateurs. GIF, PNG, JPEG ou WebP, jusqu’à 5 Mo. Le fichier porte votre nom de compte ; l’ancien est supprimé au remplacement.
              </p>
            </div>
          )}
          <div className="flex w-full min-w-0 items-center gap-2">
            <button
              type="button"
              onClick={() => setAvatarStart((start) => Math.max(0, start - visibleAvatarCount))}
              disabled={avatarStart === 0}
              aria-label="Avatars précédents"
              className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-brand text-xl text-white transition disabled:cursor-default disabled:opacity-30"
            >
              <ChevronLeftIcon className="size-4" />
            </button>
            <div
              ref={avatarCarousel}
              aria-label="Carrousel des avatars"
              onTouchStart={(event) => { touchStartX.current = event.touches[0]?.clientX ?? null; }}
              onTouchEnd={(event) => {
                const start = touchStartX.current;
                const end = event.changedTouches[0]?.clientX;
                touchStartX.current = null;
                if (start === null || end === undefined || Math.abs(end - start) < 35) return;
                ignoreNextAvatarClick.current = true;
                window.setTimeout(() => { ignoreNextAvatarClick.current = false; }, 300);
                setAvatarStart((index) => end < start
                  ? Math.min(AVATAR_OPTIONS.length - visibleAvatarCount, index + visibleAvatarCount)
                  : Math.max(0, index - visibleAvatarCount));
              }}
              className="min-w-0 flex-1 overflow-hidden px-1 py-2"
            >
              <div className="flex justify-evenly gap-3">
              {AVATAR_OPTIONS.slice(avatarStart, avatarStart + visibleAvatarCount).map((option) => {
                const selected = avatar === option;
                const label = option === "default.jpg" ? "Avatar par défaut" : `Avatar ${option.replace(".jpg", "")}`;
                return (
                  <button
                    key={option}
                    type="button"
                    onClick={() => {
                      if (ignoreNextAvatarClick.current) return;
                      setAvatar(option);
                    }}
                    aria-label={label}
                    aria-pressed={selected}
                    className={cn(
                      "relative h-14 w-14 shrink-0 snap-start overflow-hidden rounded-full ring-offset-2 ring-offset-panel transition",
                      selected ? "ring-2 ring-brand" : "ring-1 ring-line hover:ring-brand",
                    )}
                  >
                    <img src={avatarImageSrc(option)} alt="" className="h-full w-full object-cover" />
                    {selected && (
                      <span className="absolute inset-x-0 bottom-0 grid place-items-center bg-brand/90 py-0.5">
                        <CheckIcon className="size-3 text-white" />
                      </span>
                    )}
                  </button>
                );
              })}
              </div>
            </div>
            <button
              type="button"
              onClick={() => setAvatarStart((start) => Math.min(AVATAR_OPTIONS.length - visibleAvatarCount, start + visibleAvatarCount))}
              disabled={avatarStart + visibleAvatarCount >= AVATAR_OPTIONS.length}
              aria-label="Avatars suivants"
              className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-brand text-xl text-white transition disabled:cursor-default disabled:opacity-30"
            >
              <ChevronRightIcon className="size-4" />
            </button>
          </div>
        </div>

      <Alert status={status} />

      <div className="mt-5 flex flex-wrap items-center justify-end gap-3 border-t border-line pt-5">
        {dirty && <button type="button" disabled={busy} className="rounded-full px-4 py-2 text-sm font-semibold text-muted hover:text-ink"
          onClick={() => {setAvatar(normalizeAvatar(user.avatar)); setName(user.name); setStatus(null);}}>Annuler</button>}
        <SaveButton busy={busy} disabled={!dirty}>
          Enregistrer le profil
        </SaveButton>
      </div>
      </Panel>
    </form>
  );
}
