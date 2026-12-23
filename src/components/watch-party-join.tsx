"use client";

import { useState } from "react";
import { invitationCode } from "@/lib/watch-party";
import { ArrowLeftIcon, LoaderIcon } from "./icons";

export function WatchPartyJoin() {
  const [code, setCode] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  return (
    <form className="space-y-3" onSubmit={async (event) => {
      event.preventDefault();
      if (pending) return;
      const value = invitationCode(code);
      if (!value) {
        setError("Collez le lien d’invitation ou le code à 10 caractères.");
        return;
      }
      setPending(true);
      setError("");
      try {
        const response = await fetch(`/api/watch-party?code=${value}`, { cache: "no-store", signal: AbortSignal.timeout(8000) });
        const data = await response.json();
        if (!response.ok || typeof data.href !== "string" || !data.href.startsWith("/regarder/")) {
          throw new Error(data.error ?? "Impossible de trouver le salon.");
        }
        window.location.assign(data.href);
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : "Impossible de trouver le salon.");
        setPending(false);
      }
    }}>
      <label htmlFor="party-code" className="block text-xs font-semibold text-muted">Votre invitation</label>
      <input id="party-code" value={code} onChange={(event) => { setCode(event.target.value); setError(""); }} disabled={pending} required maxLength={2048}
        className="h-12 w-full min-w-0 rounded-xl border border-line bg-bg px-4 text-sm text-ink outline-none transition focus:border-brand focus:ring-1 focus:ring-brand"
        placeholder="Code ou lien d’invitation" autoComplete="off" />
      {error && <p role="alert" className="rounded-lg border border-brand/30 bg-brand/10 px-3 py-2 text-xs text-brand-2">{error}</p>}
      <button disabled={pending || !code.trim()} className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-brand px-4 text-sm font-semibold text-white transition hover:bg-white hover:text-brand disabled:cursor-not-allowed disabled:opacity-45">
        {pending ? <LoaderIcon className="size-5 animate-spin" /> : <ArrowLeftIcon className="size-4 rotate-180" />}
        {pending ? "Connexion…" : "Rejoindre le salon"}
      </button>
      <p className="text-center text-xs text-muted">Aucun compte requis pour rejoindre vos amis.</p>
    </form>
  );
}
