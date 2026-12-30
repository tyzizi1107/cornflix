"use client";

import { useState } from "react";
import { invitationCode } from "@/lib/watch-party";
import { ArrowLeftIcon, LoaderIcon } from "./icons";

export function WatchPartyJoin({ variant = "page" }: { variant?: "page" | "panel" }) {
  const [code, setCode] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const dark = variant === "panel";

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
      <label htmlFor={dark ? "party-code-panel" : "party-code"} className={dark ? "block text-xs font-medium text-white/50" : "block text-xs font-semibold text-muted"}>
        {dark ? "Code du salon" : "Votre invitation"}
      </label>
      <input id={dark ? "party-code-panel" : "party-code"} value={code} onChange={(event) => { setCode(event.target.value); setError(""); }} disabled={pending} required maxLength={2048}
        className={dark
          ? "h-11 w-full min-w-0 rounded-xl border border-white/10 bg-black/30 px-3 text-sm text-white outline-none transition placeholder:text-white/35 focus:border-white/25"
          : "h-12 w-full min-w-0 rounded-xl border border-line bg-bg px-4 text-sm text-ink outline-none transition focus:border-brand focus:ring-1 focus:ring-brand"}
        placeholder={dark ? "Code à 10 caractères ou lien" : "Code ou lien d’invitation"} autoComplete="off" />
      {error && <p role="alert" className={dark
        ? "rounded-lg border border-brand/40 bg-brand/10 px-3 py-2 text-xs text-[#ffabab]"
        : "rounded-lg border border-brand/30 bg-brand/10 px-3 py-2 text-xs text-brand-2"}>{error}</p>}
      <button disabled={pending || !code.trim()} className={dark
        ? "flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-white/10 bg-white/[0.05] px-4 text-sm font-medium text-white transition hover:bg-white/12 disabled:cursor-not-allowed disabled:opacity-40"
        : "flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-brand px-4 text-sm font-semibold text-white transition hover:bg-white hover:text-brand disabled:cursor-not-allowed disabled:opacity-45"}>
        {pending ? <LoaderIcon className="size-5 animate-spin" /> : <ArrowLeftIcon className="size-4 rotate-180" />}
        {pending ? "Connexion…" : "Rejoindre le salon"}
      </button>
      {!dark && <p className="text-center text-xs text-muted">Aucun compte requis pour rejoindre vos amis.</p>}
    </form>
  );
}
