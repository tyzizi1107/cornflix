"use client";

import { useEffect, useRef, useState } from "react";
import { useAuth } from "@/components/auth/auth-provider";
import { AccountInput, Alert, FieldLabel, Panel, SaveButton, type StatusMessage } from "@/components/account/ui";
import { CheckIcon, PlusIcon, CloseIcon, ChevronRightIcon } from "@/components/icons";
import { AVATAR_OPTIONS, DEFAULT_AVATAR, avatarImageSrc, normalizeAvatar } from "@/lib/avatar";
import { cn, formatDate } from "@/lib/utils";

type AvatarChoice = { id: string; name: string; src: string };
const DEFAULT_AVATAR_CHOICES: AvatarChoice[] = AVATAR_OPTIONS.map((id) => ({
  id,
  name: id === DEFAULT_AVATAR ? "Avatar par défaut" : `Avatar ${id.replace(/^avatar-/, "").replace(/\.[^.]+$/, "").replace(/^0/, "")}`,
  src: avatarImageSrc(id),
}));

const SECONDARY_BUTTON = "inline-flex h-11 items-center justify-center gap-2 rounded-full border border-line bg-panel px-5 text-sm font-semibold text-ink transition hover:bg-brand hover:text-white hover:border-brand disabled:cursor-not-allowed disabled:opacity-40";
const PRIMARY_BUTTON = "inline-flex h-11 items-center justify-center gap-2 rounded-full bg-brand px-5 text-sm font-bold text-white transition disabled:cursor-not-allowed disabled:opacity-50";

// Répartir les avatars sur des lignes de tailles proches, sans dernière ligne orpheline.
function balancedRows<T>(items: T[], preferredColumns: number): T[][] {
  if (!items.length) return [];
  const rowCount = Math.max(1, Math.min(Math.ceil(items.length / preferredColumns), Math.floor(items.length / 3)));
  const size = Math.floor(items.length / rowCount);
  const extra = items.length % rowCount;
  let offset = 0;
  return Array.from({ length: rowCount }, (_, index) => {
    const count = size + (index < extra ? 1 : 0);
    const row = items.slice(offset, offset + count);
    offset += count;
    return row;
  });
}

export function ProfilePanel() {
  const { user, setUser } = useAuth();
  const picker = useRef<HTMLDialogElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [preferredColumns, setPreferredColumns] = useState(6);
  const [name, setName] = useState(user?.name ?? "");
  const [avatar, setAvatar] = useState(normalizeAvatar(user?.avatar));
  const [avatarChoices, setAvatarChoices] = useState<AvatarChoice[]>(DEFAULT_AVATAR_CHOICES);
  const [status, setStatus] = useState<StatusMessage>(null);
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const savedAvatar = normalizeAvatar(user?.avatar);

  useEffect(() => {
    if (!pickerOpen) return;
    const updateColumns = () => setPreferredColumns(window.innerWidth >= 640 ? 6 : window.innerWidth >= 400 ? 4 : 3);
    updateColumns();
    window.addEventListener("resize", updateColumns);
    return () => window.removeEventListener("resize", updateColumns);
  }, [pickerOpen]);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/avatars", { cache: "no-store" })
      .then((response) => response.ok ? response.json() : null)
      .then((payload: { avatars?: AvatarChoice[] } | null) => {
        if (!cancelled && Array.isArray(payload?.avatars) && payload.avatars.length > 0) {
          const choices = payload.avatars;
          setAvatarChoices(choices);
        }
      })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, [savedAvatar]);

  if (!user) return null;

  const dirty = name.trim() !== user.name || avatar !== savedAvatar;
  const pending = busy || uploading;
  const avatarRows = balancedRows(avatarChoices, preferredColumns);
  const columns = Math.max(1, ...avatarRows.map((row) => row.length));

  function openPicker() {
    setStatus(null);
    setPreferredColumns(window.innerWidth >= 640 ? 6 : window.innerWidth >= 400 ? 4 : 3);
    setPickerOpen(true);
    picker.current?.showModal();
  }

  function selectAvatar(id: string) {
    setAvatar(id);
    setStatus(null);
    picker.current?.close();
  }

  function reset() {
    setAvatar(savedAvatar);
    setName(user.name);
    setStatus(null);
  }

  async function uploadAvatar(file: File | undefined) {
    if (!file || pending) return;
    setUploading(true);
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
      picker.current?.close();
      setStatus({ type: "success", message: "Image de profil mise à jour." });
    } catch {
      setStatus({ type: "error", message: "Impossible de joindre le serveur." });
    } finally {
      setUploading(false);
    }
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!dirty || pending) return;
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
        setStatus({ type: "error", message: payload.details?.name ?? payload.details?.avatar ?? payload.error ?? "Enregistrement impossible." });
        return;
      }
      setUser(payload.user);
      setName(payload.user.name);
      setAvatar(normalizeAvatar(payload.user.avatar));
      setStatus({ type: "success", message: "Profil mis à jour." });
    } catch {
      setStatus({ type: "error", message: "Impossible de joindre le serveur." });
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <form onSubmit={submit}>
        <Panel className="overflow-hidden !p-0 !bg-panel">
          <div className="px-5 py-5 sm:px-8 sm:py-6">
            <h2 className="font-display text-xl font-semibold text-ink sm:text-2xl">Mon profil</h2>
          </div>
          <div className="border-y border-line bg-bg-soft/50 px-5 py-6 sm:px-8 sm:py-8">
            <div className="flex items-center gap-4 sm:gap-6">
              <button type="button" onClick={openPicker} disabled={pending} aria-label="Modifier la photo de profil" className="group relative shrink-0 rounded-[20px] focus-visible:ring-2 focus-visible:ring-brand-2">
                <img src={avatarImageSrc(avatar)} alt="" className="size-[88px] rounded-[20px] border border-line object-cover sm:size-28" />
                <span className="absolute -bottom-2 -right-2 grid size-8 place-items-center rounded-full border-[3px] border-panel bg-brand text-white transition group-hover:scale-110">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="size-3.5" aria-hidden="true"><path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L8 18l-4 1 1-4Z" /></svg>
                </span>
              </button>
              <div className="min-w-0 flex-1">
                <h3 className="truncate font-display text-2xl font-semibold tracking-tight text-ink sm:text-3xl">{name.trim() || user.name}</h3>
                <p className="mt-1 text-xs text-muted sm:text-sm">
                  {user.role === "admin" && "Administrateur · "}
                  Depuis {formatDate(user.createdAt, { month: "long", year: "numeric" })}
                </p>
                <button type="button" onClick={openPicker} disabled={pending} className={cn(PRIMARY_BUTTON, "mt-3")}>
                  Modifier l’avatar <ChevronRightIcon className="size-3.5" />
                </button>
              </div>
            </div>
          </div>
          <div className="grid gap-5 px-5 py-6 sm:grid-cols-2 sm:gap-6 sm:px-8 sm:py-7">
            <div className="min-w-0">
              <label htmlFor="display-name"><FieldLabel>Nom d’affichage</FieldLabel></label>
              <AccountInput id="display-name" value={name} onChange={(event) => { setName(event.target.value); setStatus(null); }} maxLength={40} placeholder="Votre nom" autoComplete="nickname" disabled={pending} required />
            </div>
            <div className="min-w-0">
              <label htmlFor="profile-email"><FieldLabel>Adresse e-mail</FieldLabel></label>
              <div className="relative">
                <AccountInput id="profile-email" type="email" value={user.email} readOnly title="Adresse e-mail non modifiable" className="pr-10 text-muted" />
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" className="pointer-events-none absolute right-4 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden="true"><rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3M12 14v3"/></svg>
              </div>
            </div>
          </div>
          <div className="border-t border-line px-5 py-4 sm:px-8 sm:py-5">
            {!pickerOpen && <Alert status={status} />}
            <div className={cn("flex flex-wrap items-center justify-between gap-3", status && !pickerOpen && "mt-3")}>
              {dirty ? <p className="text-xs text-muted">Modifications non enregistrées</p> : <span />}
              <div className="ml-auto flex items-center gap-3">
                {dirty && <button type="button" disabled={pending} onClick={reset} className={SECONDARY_BUTTON}>Annuler</button>}
                <SaveButton busy={busy} disabled={!dirty || uploading}>Enregistrer</SaveButton>
              </div>
            </div>
          </div>
        </Panel>
      </form>
      <dialog ref={picker} onClose={() => setPickerOpen(false)} onCancel={(event) => { if (uploading) event.preventDefault(); }} onClick={(event) => { if (event.target === event.currentTarget && !uploading) picker.current?.close(); }} aria-labelledby="avatar-picker-title" className="fixed inset-0 m-auto max-h-[85dvh] w-[calc(100%-24px)] max-w-[760px] overflow-hidden rounded-3xl border border-line bg-panel p-0 text-ink shadow-2xl backdrop:bg-black/70 backdrop:backdrop-blur-sm">
        {pickerOpen && <div className="flex max-h-[85dvh] flex-col" onClick={(event) => event.stopPropagation()}>
          <div className="flex shrink-0 items-center justify-between gap-3 border-b border-line px-5 py-5 sm:px-7">
            <div>
              <h2 id="avatar-picker-title" className="font-display text-xl font-semibold sm:text-2xl">Choisir un avatar</h2>
              <p className="mt-1 text-xs text-muted">{avatarChoices.length} avatars disponibles</p>
            </div>
            <button type="button" disabled={uploading} onClick={() => picker.current?.close()} aria-label="Fermer" className="grid size-11 shrink-0 place-items-center rounded-full bg-brand text-white transition disabled:opacity-50"><CloseIcon className="size-5" /></button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-5 sm:px-7">
            <div className="flex flex-col gap-3" role="group" aria-label="Avatars proposés">
              {avatarRows.map((row, index) => <div key={index} className="flex justify-center gap-3">
              {row.map((option) => {
                const selected = avatar === option.id;
                return <button key={option.id} type="button" disabled={uploading} aria-pressed={selected} aria-label={option.name} onClick={() => selectAvatar(option.id)} style={{ width: `calc((100% - ${12 * (columns - 1)}px) / ${columns})` }} className="group min-w-0 shrink-0 text-center disabled:opacity-60">
                  <span className={cn("relative block aspect-square overflow-hidden rounded-2xl border-2 bg-bg transition-colors", selected ? "border-brand-2 ring-2 ring-brand/35" : "border-transparent group-hover:border-brand-2/60")}>
                    <img src={option.src} alt="" loading="lazy" decoding="async" className="size-full object-cover transition-transform duration-200 motion-safe:group-hover:scale-105" />
                    {selected && <span className="absolute bottom-1 right-1 grid size-6 place-items-center rounded-full bg-brand text-white"><CheckIcon className="size-3.5" /></span>}
                  </span>
                </button>;
              })}
              </div>)}
            </div>
          </div>
          <div className="shrink-0 border-t border-line px-5 py-4 sm:px-7">
            <Alert status={status} />
            <div className={cn("flex flex-wrap items-center justify-between gap-3", status && "mt-3")}>
              <button type="button" disabled={uploading || avatar === DEFAULT_AVATAR} onClick={() => selectAvatar(DEFAULT_AVATAR)} className={SECONDARY_BUTTON}>Avatar par défaut</button>
              {user.role === "admin" && <div>
                <input ref={fileInput} id="custom-avatar-file" type="file" accept="image/gif,image/png,image/jpeg,image/webp,.gif,.png,.jpg,.jpeg,.webp" disabled={pending} onChange={(event) => { void uploadAvatar(event.currentTarget.files?.[0]); event.currentTarget.value = ""; }} className="hidden" />
                <button type="button" disabled={pending} onClick={() => fileInput.current?.click()} title="GIF, PNG, JPEG ou WebP, jusqu’à 5 Mo" className={PRIMARY_BUTTON}><PlusIcon className="size-4" />{uploading ? "Importation…" : "Importer une image"}</button>
              </div>}
            </div>
          </div>
        </div>}
      </dialog>
    </>
  );
}
