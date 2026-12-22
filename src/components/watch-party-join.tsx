"use client";

import { useState } from "react";
import { invitationCode } from "@/lib/watch-party";

export function WatchPartyJoin() {
  const [code, setCode] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  return (
    <form className="space-y-2" onSubmit={async (event) => {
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
      <label htmlFor="party-code" className="text-sm font-semibold">Rejoindre un salon</label>
      <div className="flex gap-2">
        <input id="party-code" value={code} onChange={(event) => { setCode(event.target.value); setError(""); }} disabled={pending} required maxLength={2048}
          className="min-w-0 flex-1 rounded-xl border border-line bg-bg px-3 py-2 text-sm"
          placeholder="Code ou lien d’invitation" autoComplete="off" />
        <button disabled={pending} className="rounded-xl bg-brand px-3 text-sm font-semibold text-white disabled:opacity-50">
          {pending ? "Connexion…" : "Rejoindre"}
        </button>
      </div>
      <p className="text-xs text-muted">Aucun compte requis pour rejoindre vos amis.</p>
      {error && <p role="alert" className="text-sm text-brand-2">{error}</p>}
    </form>
  );
}
