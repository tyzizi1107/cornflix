"use client";

import { PartyIcon } from "./party-icon";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { PartyProgramme } from "./party-programme";
import { PARTY_CAPACITY } from "@/lib/watch-party";
import type { useWatchParty } from "./use-watch-party";

const tabs = [
  ["chat", "Chat"],
  ["people", "Participants"],
  ["queue", "Programme"],
] as const;

export function WatchPartyPanel({ party, invited, signedIn, nextHref }: {
  party: ReturnType<typeof useWatchParty>;
  invited: boolean;
  signedIn: boolean;
  nextHref?: string;
}) {
  const [open, setOpen] = useState(invited);
  const [tab, setTab] = useState<(typeof tabs)[number][0]>("chat");
  const [copied, setCopied] = useState("");
  const [message, setMessage] = useState("");
  const messagesRef = useRef<HTMLDivElement>(null);
  const { room, member } = party;
  const canModerate = member?.role === "host";
  const canQueue = canModerate || member?.role === "cohost";
  const lastMessage = room?.messages.at(-1)?.id;

  useEffect(() => {
    if (party.needsPlay || party.status) setOpen(true);
  }, [party.needsPlay, party.status]);

  useEffect(() => {
    if (messagesRef.current) messagesRef.current.scrollTop = messagesRef.current.scrollHeight;
  }, [lastMessage, tab, open]);

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(""), 2500);
    return () => clearTimeout(timer);
  }, [copied]);

  const copy = async (value: string, label: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(label + " copié");
    } catch {
      const field = document.getElementById("watch-party-link") as HTMLInputElement | null;
      field?.focus();
      field?.select();
      setCopied("Lien sélectionné · copiez-le manuellement");
    }
  };

  const share = async () => {
    try {
      await navigator.share({ title: "Watch Party · CornFlix", text: room?.title, url: party.link });
    } catch (error) {
      if (error instanceof Error && error.name === "AbortError") return;
      await copy(party.link, "Lien");
    }
  };

  return (
    <div data-watch-party className="absolute right-3 top-3 z-[55] cursor-auto sm:right-4 sm:top-4"
      onKeyDown={(event) => {
        if (event.key === "Escape" && open) { event.stopPropagation(); setOpen(false); }
      }}>
      <button type="button" aria-label="Watch Party" title="Watch Party" aria-expanded={open}
        aria-controls="watch-party-panel" onClick={() => setOpen(!open)}
        className="relative grid h-9 w-9 place-items-center rounded-full border border-white/15 bg-black/65 text-white hover:bg-panel">
        <PartyIcon />
        {party.active && <span className="absolute right-0 top-0 h-2.5 w-2.5 rounded-full bg-emerald-400 ring-2 ring-black" />}
      </button>

      {open && (
        <section id="watch-party-panel" aria-label="Watch Party"
          className="absolute right-0 top-12 max-h-[calc(100dvh-5rem)] w-[min(24rem,calc(100vw-1.5rem))] space-y-4 overflow-y-auto rounded-2xl border border-white/15 bg-panel p-4 text-ink shadow-xl">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-display text-xl font-semibold">Watch Party</h2>
            <button type="button" aria-label="Fermer le panneau" onClick={() => setOpen(false)} className="px-2 text-muted">×</button>
          </div>
          {party.status && <p role="status" className="text-sm text-brand-2">{party.status}</p>}
          {room ? (
            <>
              <div className="rounded-xl border border-line bg-bg p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <button type="button" title="Copier le code" onClick={() => copy(room.id.slice(0, 10).toUpperCase(), "Code")}
                    className="font-mono text-sm font-bold tracking-wider text-brand-2 hover:underline">
                    {room.id.slice(0, 10).toUpperCase()}
                  </button>
                  <span className="text-xs text-muted">{room.locked ? "Verrouillé · " : ""}{room.members.filter((person) => person.online).length}/{PARTY_CAPACITY} en ligne</span>
                </div>
                <div className="mt-2 flex gap-2">
                  <input id="watch-party-link" aria-label="Lien d’invitation" readOnly value={party.link} onFocus={(event) => event.target.select()}
                    className="min-w-0 flex-1 rounded-lg border border-line bg-bg-soft px-2 py-2 text-xs" />
                  <button type="button" onClick={() => copy(party.link, "Lien")} className="shrink-0 rounded-lg bg-brand px-3 text-xs font-semibold text-white">
                    Copier le lien
                  </button>
                </div>
                {typeof navigator !== "undefined" && typeof navigator.share === "function" && (
                  <button type="button" onClick={share} className="mt-2 w-full rounded-lg bg-panel-2 py-2 text-sm font-semibold">Partager l’invitation</button>
                )}
                <p role="status" className="mt-2 text-xs text-brand-2 empty:hidden">{copied}</p>
                <p className="mt-2 truncate text-sm font-semibold">{room.title}</p>
                <p className="mt-1 text-xs text-muted">
                  {party.controller ? (room.members.filter(person => person.online).length === 1 ? "Partagez le lien ou le code, puis lancez la lecture." : "Vous contrôlez la lecture pour tout le groupe.") : `${room.members.find(({ id }) => id === room.controller)?.name ?? "L’hôte"} contrôle la lecture.`}
                </p>
              </div>

              {!party.controller && !party.needsPlay && (
                <button type="button" onClick={() => party.sync(true)} className="w-full rounded-lg bg-panel-2 py-2 text-sm font-semibold">Resynchroniser ma lecture</button>
              )}
              {party.needsPlay && (
                <button type="button" onClick={() => party.sync(true)} className="w-full rounded-lg bg-brand px-3 py-2 text-sm font-semibold text-white">
                  Autoriser la lecture
                </button>
              )}

              <div role="group" aria-label="Sections du salon" className="grid grid-cols-3 gap-1 rounded-lg bg-bg p-1">
                {tabs.map(([id, label]) => (
                  <button key={id} type="button" aria-pressed={tab === id} onClick={() => setTab(id)}
                    className="rounded-md py-2 text-xs text-muted aria-pressed:bg-brand aria-pressed:text-white">{label}</button>
                ))}
              </div>
              {tab === "chat" && (
                <>
                  <div ref={messagesRef} role="log" aria-label="Messages du salon"
                    className="h-36 space-y-2 overflow-auto break-words rounded-lg bg-bg p-3 text-sm">
                    {!room.messages.length && <p className="text-muted">Aucun message.</p>}
                    {room.messages.map((entry) => (
                      <p key={entry.id}><span className="font-semibold text-brand-2">{entry.name}</span> {entry.text}</p>
                    ))}
                  </div>
                  <form className="flex gap-2" onSubmit={async (event) => {
                    event.preventDefault();
                    if (message.trim() && await party.action({ action: "chat", text: message })) setMessage("");
                  }}>
                    <input aria-label="Message" value={message} maxLength={300} disabled={member?.muted}
                      onChange={(event) => setMessage(event.target.value)} placeholder={member?.muted ? "Chat mis en sourdine" : "Écrire un message"}
                      className="min-w-0 flex-1 rounded-lg border border-line bg-bg px-2 py-2 text-sm" />
                    <button disabled={party.pending || member?.muted || !message.trim()}
                      className="rounded-lg bg-brand px-3 text-xs font-semibold text-white disabled:opacity-50">Envoyer</button>
                  </form>
                </>
              )}
              {tab === "people" && (
                <div className="space-y-2">
                  {room.members.map((person) => (
                    <div key={person.id} className="space-y-1 rounded-lg border border-line p-2 text-sm">
                      <p className="flex items-center gap-2">
                        <span className={`h-2 w-2 rounded-full ${person.online ? "bg-emerald-400" : "bg-white/25"}`} />
                        <span className="min-w-0 truncate">{person.name}</span>
                        <span className="ml-auto shrink-0 text-xs text-muted">{person.role === "host" ? "Hôte" : person.role === "cohost" ? "Co-hôte" : "Invité"}</span>
                      </p>
                      {canModerate && person.role !== "host" && (
                        <div className="flex flex-wrap gap-2 text-xs text-brand-2">
                          <button type="button" disabled={party.pending} onClick={() => void party.action({ action: "promote", member: person.id })}>{person.role === "cohost" ? "Retirer co-hôte" : "Nommer co-hôte"}</button>
                          <button type="button" disabled={party.pending} onClick={() => void party.action({ action: "mute", member: person.id })}>{person.muted ? "Rétablir le chat" : "Mettre en sourdine"}</button>
                          <button type="button" disabled={party.pending} onClick={() => void party.action({ action: "kick", member: person.id })}>Exclure</button>
                        </div>
                      )}
                    </div>
                  ))}
                  {canModerate && <button type="button" disabled={party.pending} onClick={() => void party.action({ action: "lock", locked: !room.locked })}
                    className="text-sm font-semibold text-brand-2">{room.locked ? "Déverrouiller le salon" : "Verrouiller les invitations"}</button>}
                  {canQueue && !party.controller && <button type="button" disabled={party.pending} onClick={() => void party.action({ action: "claim" })}
                    className="block text-sm font-semibold text-brand-2">Prendre les commandes</button>}
                </div>
              )}
              {tab === "queue" && (
                <div className="space-y-3">
                  <p className="rounded-2xl border border-line bg-bg-soft p-3 text-sm"><span className="rounded-full bg-brand px-2 py-1 text-xs font-bold text-white">En cours</span> · {room.title}</p>
                  {canQueue && <PartyProgramme party={party} nextHref={nextHref} />}
                  {room.queue.length > 0 && <p className="text-xs font-semibold">À suivre · {room.queue.length}/12</p>}
                  <ol className="max-h-36 overflow-y-auto space-y-1 pl-5 text-sm text-muted">
                    {room.queue.map((entry, index) => <li className="list-decimal" key={`${entry.media}-${index}`}>{entry.title}</li>)}
                  </ol>
                  {party.controller && room.queue.length > 0 && (
                    <button type="button" disabled={party.pending} onClick={() => void party.action({ action: "advance" })}
                      className="rounded-lg bg-brand px-3 py-2 text-xs font-semibold text-white">Lancer le titre suivant</button>
                  )}
                </div>
              )}
              <button type="button" disabled={party.pending} onClick={() => void party.leave()}
                className="w-full rounded-lg border border-line px-3 py-2 text-sm hover:bg-panel-2 disabled:opacity-50">
                {party.host ? "Fermer le salon" : "Quitter le salon"}
              </button>
            </>
          ) : signedIn ? (
            <button type="button" disabled={party.pending} onClick={() => { setCopied(""); void party.create(); }}
              className="w-full rounded-lg bg-brand px-3 py-2 text-sm font-semibold text-white disabled:opacity-50">
              {party.pending ? "Connexion…" : "Créer un salon"}
            </button>
          ) : party.pending ? (
            <p role="status" className="text-sm text-muted">Connexion au salon…</p>
          ) : (
            <Link href="/connexion?next=/watch-party" className="block rounded-lg bg-brand px-3 py-2 text-center text-sm font-semibold text-white">Se connecter pour créer</Link>
          )}
        </section>
      )}
    </div>
  );
}
