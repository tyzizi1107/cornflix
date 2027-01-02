"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { CheckIcon, PlusIcon, TrashIcon } from "@/components/icons";

type AvatarItem = {
  id: string;
  name: string;
  src: string;
  builtin: boolean;
  inUse: number;
};

export function AvatarManager() {
  const [avatars, setAvatars] = useState<AvatarItem[]>([]);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [addName, setAddName] = useState("");
  const [addFile, setAddFile] = useState<File | null>(null);
  const addFileInput = useRef<HTMLInputElement>(null);

  const applyAvatars = useCallback((list: AvatarItem[]) => {
    setAvatars(list);
    setDrafts(Object.fromEntries(list.map((avatar) => [avatar.id, avatar.name])));
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await fetch("/api/administration/avatars", { cache: "no-store" });
      const payload = (await response.json().catch(() => ({}))) as { avatars?: AvatarItem[]; error?: string };
      if (!response.ok) throw new Error(payload.error ?? "Impossible de charger les avatars.");
      applyAvatars(payload.avatars ?? []);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Impossible de charger les avatars.");
    } finally {
      setLoading(false);
    }
  }, [applyAvatars]);

  useEffect(() => {
    void load();
  }, [load]);

  const readPayload = async (response: Response, fallback: string) => {
    const payload = (await response.json().catch(() => ({}))) as { avatars?: AvatarItem[]; error?: string };
    if (!response.ok) throw new Error(payload.error ?? fallback);
    return payload;
  };

  const rename = async (avatar: AvatarItem) => {
    const name = (drafts[avatar.id] ?? "").trim();
    if (!name || name === avatar.name) return;
    setBusy(`rename:${avatar.id}`);
    setError(null);
    setNotice(null);
    try {
      const response = await fetch("/api/administration/avatars", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: avatar.id, name }),
      });
      const payload = await readPayload(response, "Renommage impossible.");
      applyAvatars(payload.avatars ?? []);
      setNotice(`Avatar renommé en « ${name} ».`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Renommage impossible.");
    } finally {
      setBusy(null);
    }
  };

  const remove = async (avatar: AvatarItem) => {
    if (avatar.id === "default.jpg") return;
    const confirmed = window.confirm(
      `Supprimer l’avatar « ${avatar.name} » ?\nLes comptes qui l’utilisent passeront sur l’avatar par défaut.`,
    );
    if (!confirmed) return;
    setBusy(`delete:${avatar.id}`);
    setError(null);
    setNotice(null);
    try {
      const response = await fetch(`/api/administration/avatars?id=${encodeURIComponent(avatar.id)}`, {
        method: "DELETE",
      });
      const payload = await readPayload(response, "Suppression impossible.");
      applyAvatars(payload.avatars ?? []);
      setNotice(`Avatar « ${avatar.name} » supprimé.`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Suppression impossible.");
    } finally {
      setBusy(null);
    }
  };

  const add = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const name = addName.trim();
    if (!name) {
      setError("Indiquez un nom pour le nouvel avatar.");
      return;
    }
    if (!addFile) {
      setError("Choisissez une image ou un GIF à ajouter.");
      return;
    }
    setBusy("add");
    setError(null);
    setNotice(null);
    try {
      const form = new FormData();
      form.append("name", name);
      form.append("file", addFile);
      const response = await fetch("/api/administration/avatars", { method: "POST", body: form });
      const payload = await readPayload(response, "Ajout impossible.");
      applyAvatars(payload.avatars ?? []);
      setAddName("");
      setAddFile(null);
      if (addFileInput.current) addFileInput.current.value = "";
      setNotice(`Avatar « ${name} » ajouté à la liste.`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Ajout impossible.");
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-4">
      {notice && (
        <p role="status" className="rounded-2xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-200">
          {notice}
        </p>
      )}
      {error && (
        <p role="alert" className="rounded-2xl border border-brand/40 bg-brand/10 px-4 py-3 text-sm text-red-200">
          {error}
        </p>
      )}

      <section className="rounded-[26px] border border-line bg-panel/70 p-5 sm:p-6">
        <h2 className="text-base font-semibold text-white">Ajouter un avatar</h2>
        <p className="mt-1 text-xs text-muted">
          L’image rejoindra la liste proposée aux utilisateurs. GIF, PNG, JPEG ou WebP, 5 Mo maximum.
        </p>
        <form onSubmit={add} className="mt-4 grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] sm:items-end">
          <label className="block">
            <span className="mb-1.5 block text-xs font-medium text-muted">Nom de l’avatar</span>
            <input
              value={addName}
              onChange={(event) => setAddName(event.target.value)}
              maxLength={40}
              placeholder="Ex. Renard roux"
              disabled={busy !== null}
              className="h-11 w-full rounded-xl border border-line bg-bg px-4 text-sm text-white outline-none transition placeholder:text-muted/60 focus:border-brand"
            />
          </label>
          <label className="block">
            <span className="mb-1.5 block text-xs font-medium text-muted">Image</span>
            <input
              ref={addFileInput}
              type="file"
              accept="image/gif,image/png,image/jpeg,image/webp,.gif,.png,.jpg,.jpeg,.webp"
              disabled={busy !== null}
              onChange={(event) => setAddFile(event.currentTarget.files?.[0] ?? null)}
              className="block h-11 w-full cursor-pointer rounded-xl border border-line bg-bg px-3 py-2 text-xs text-muted file:mr-3 file:rounded-lg file:border-0 file:bg-brand/20 file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-brand-2 disabled:cursor-not-allowed disabled:opacity-50"
            />
          </label>
          <button
            type="submit"
            disabled={busy !== null}
            className="inline-flex h-11 items-center justify-center gap-2 rounded-xl bg-brand px-5 text-sm font-semibold text-white transition hover:bg-brand-2 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <PlusIcon className="h-4 w-4" />
            {busy === "add" ? "Ajout…" : "Ajouter"}
          </button>
        </form>
      </section>

      <section className="rounded-[26px] border border-line bg-panel/70 p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-semibold text-white">Avatars proposés</h2>
          <span className="text-xs tabular-nums text-muted">{avatars.length} avatar{avatars.length > 1 ? "s" : ""}</span>
        </div>
        {loading ? (
          <p className="mt-5 text-sm text-muted">Chargement des avatars…</p>
        ) : (
          <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {avatars.map((avatar) => {
              const draft = drafts[avatar.id] ?? avatar.name;
              const renaming = busy === `rename:${avatar.id}`;
              const deleting = busy === `delete:${avatar.id}`;
              const isDefault = avatar.id === "default.jpg";
              const unchanged = draft.trim() === avatar.name || draft.trim().length === 0;
              return (
                <article
                  key={avatar.id}
                  className="flex min-w-0 flex-col gap-3 rounded-2xl border border-line bg-bg/50 p-3.5"
                >
                  <div className="flex items-center gap-3">
                    <img
                      src={avatar.src}
                      alt=""
                      className="size-16 shrink-0 rounded-2xl object-cover ring-1 ring-line"
                    />
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-white" title={avatar.name}>{avatar.name}</p>
                      <p className="mt-0.5 text-[11px] text-muted">
                        {isDefault ? "Par défaut (non supprimable)" : avatar.builtin ? "Avatar de base" : "Ajouté par l’administration"}
                      </p>
                      <p className="mt-1 text-[11px] text-muted">
                        {avatar.inUse > 0 ? `Utilisé par ${avatar.inUse} compte${avatar.inUse > 1 ? "s" : ""}` : "Non utilisé"}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      value={draft}
                      onChange={(event) => setDrafts((previous) => ({ ...previous, [avatar.id]: event.target.value }))}
                      maxLength={40}
                      disabled={busy !== null}
                      aria-label={`Nom de l’avatar ${avatar.name}`}
                      className="h-10 min-w-0 flex-1 rounded-xl border border-line bg-bg px-3 text-sm text-white outline-none transition focus:border-brand disabled:opacity-50"
                    />
                    <button
                      type="button"
                      onClick={() => void rename(avatar)}
                      disabled={busy !== null || unchanged}
                      aria-label={`Renommer ${avatar.name}`}
                      title="Renommer"
                      className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-brand/40 bg-brand/15 text-brand-2 transition hover:bg-brand/25 disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      <CheckIcon className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void remove(avatar)}
                      disabled={busy !== null || isDefault}
                      aria-label={`Supprimer ${avatar.name}`}
                      title={isDefault ? "L’avatar par défaut ne peut pas être supprimé" : "Supprimer"}
                      className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-line text-muted transition hover:border-red-500/50 hover:bg-red-500/10 hover:text-red-300 disabled:cursor-not-allowed disabled:opacity-30"
                    >
                      <TrashIcon className="h-4 w-4" />
                    </button>
                  </div>
                  {renaming && <p className="text-[11px] text-muted">Renommage…</p>}
                  {deleting && <p className="text-[11px] text-muted">Suppression…</p>}
                </article>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
