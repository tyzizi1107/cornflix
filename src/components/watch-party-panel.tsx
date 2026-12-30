"use client";

import { PartyIcon } from "./party-icon";
import { ArrowLeftIcon, CheckIcon, CloseIcon, InfoIcon, ListVideoIcon, LogoutIcon, PlayIcon, PlusIcon, UserIcon, VolumeOffIcon } from "./icons";
import Link from "next/link";
import { useEffect, useRef, useState, type SVGProps, type RefObject } from "react";
import { PlayerGlass } from "./player-glass";
import { PartyProgramme, ProgrammeQueueCard } from "./party-programme";
import { WatchPartyJoin } from "./watch-party-join";
import { PARTY_CAPACITY } from "@/lib/watch-party";
import type { useWatchParty } from "./use-watch-party";

const tabs = [
  ["chat", "Chat"],
  ["people", "Participants"],
  ["queue", "Programme"],
] as const;

const iconButton = "grid size-9 shrink-0 place-items-center rounded-xl text-white/65 transition hover:bg-white/10 hover:text-white focus-visible:outline-2 focus-visible:outline-white disabled:opacity-40";
const primaryButton = "inline-flex min-h-10 items-center justify-center gap-2 rounded-xl bg-brand px-3 text-sm font-semibold text-white transition hover:bg-white hover:text-brand disabled:cursor-not-allowed disabled:opacity-40";
const secondaryButton = "inline-flex min-h-10 items-center justify-center gap-2 rounded-xl border border-white/10 bg-white/[0.05] px-3 text-sm font-medium text-white transition hover:bg-white/12 disabled:cursor-not-allowed disabled:opacity-40";

type Glyph = "chat" | "copy" | "share" | "send" | "sync" | "lock" | "unlock";
function PartyGlyph({ name, ...props }: SVGProps<SVGSVGElement> & { name: Glyph }) {
  const paths: Record<Glyph, React.ReactNode> = {
    chat: <path d="M20 11.5a8 8 0 0 1-8 8H5l1.5-3A8 8 0 1 1 20 11.5Z" />,
    copy: <><rect x="8" y="8" width="12" height="12" rx="2" /><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2" /></>,
    share: <><path d="M12 16V3m-5 5 5-5 5 5M5 13v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6" /></>,
    send: <><path d="m3 4 18 8-18 8 4-8-4-8Z" /><path d="M7 12h14" /></>,
    sync: <><path d="M20 9a8 8 0 0 0-14-4L3 8m0-5v5h5M4 15a8 8 0 0 0 14 4l3-3m0 5v-5h-5" /></>,
    lock: <><rect x="5" y="10" width="14" height="11" rx="2" /><path d="M8 10V7a4 4 0 0 1 8 0v3M12 14v3" /></>,
    unlock: <><rect x="5" y="10" width="14" height="11" rx="2" /><path d="M8 10V7a4 4 0 0 1 8 0M12 14v3" /></>,
  };
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false" {...props}>{paths[name]}</svg>;
}

function Avatar({ name, online }: { name: string; online?: boolean }) {
  return (
    <span className="relative grid size-9 shrink-0 place-items-center rounded-full border border-white/10 bg-white/[0.08] font-display text-sm font-semibold text-white">
      {Array.from(name.trim())[0]?.toUpperCase() || "?"}
      {online !== undefined && <span className={`absolute -bottom-0.5 -right-0.5 size-2.5 rounded-full ring-2 ring-[#181516] ${online ? "bg-emerald-400" : "bg-white/35"}`} />}
    </span>
  );
}

export function WatchPartyPanel({ party, invited, signedIn, nextHref, videoRef, glassFrameRef }: {
  party: ReturnType<typeof useWatchParty>;
  invited: boolean;
  signedIn: boolean;
  nextHref?: string;
  videoRef: RefObject<HTMLVideoElement | null>;
  glassFrameRef: RefObject<HTMLCanvasElement | null>;
}) {
  const [open, setOpen] = useState(invited);
  const [tab, setTab] = useState<(typeof tabs)[number][0]>("chat");
  const [copied, setCopied] = useState("");
  const [copyFallback, setCopyFallback] = useState("");
  const [message, setMessage] = useState("");
  const [addProgramme, setAddProgramme] = useState<boolean | null>(null);
  const panelRef = useRef<HTMLElement>(null);
  const messagesRef = useRef<HTMLDivElement>(null);
  const invitationRef = useRef<HTMLInputElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const { room, member } = party;
  const canModerate = member?.role === "host";
  const canQueue = canModerate || member?.role === "cohost";
  const onlineCount = room?.members.filter((person) => person.online).length ?? 0;
  const lastMessage = room?.messages.at(-1)?.id;
  const showProgramme = addProgramme ?? room?.queue.length === 0;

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

  useEffect(() => {
    if (copyFallback && invitationRef.current) {
      invitationRef.current.focus();
      invitationRef.current.select();
    }
  }, [copyFallback]);

  const closePanel = () => {
    setOpen(false);
    triggerRef.current?.focus();
  };

  const copy = async (value: string, label: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopyFallback("");
      setCopied(label + " copié");
    } catch {
      setCopyFallback(value);
      setCopied("Copiez le texte sélectionné.");
    }
  };

  const share = async () => {
    try {
      if (!navigator.share) throw new Error();
      await navigator.share({ title: "Watch Party · CornFlix", text: room?.title, url: party.link });
    } catch (error) {
      if (error instanceof Error && error.name === "AbortError") return;
      await copy(party.link, "Lien");
    }
  };

  return (
    <div data-watch-party className="absolute right-3 top-3 z-[55] cursor-auto sm:right-5 sm:top-6"
      onKeyDown={(event) => {
        if (event.key === "Escape" && open) { event.stopPropagation(); closePanel(); }
      }}>
      <button ref={triggerRef} type="button" aria-label="Watch Party" title="Watch Party" aria-expanded={open}
        aria-controls="watch-party-panel" onClick={() => setOpen(!open)}
        className="relative grid size-10 place-items-center rounded-full text-white transition hover:bg-white/15 focus-visible:outline-2 focus-visible:outline-white [&>svg]:size-5 sm:[&>svg]:size-6">
        <PartyIcon />
        {party.active && <span className="absolute right-0 top-0 size-2.5 rounded-full bg-emerald-400 ring-2 ring-black" />}
      </button>

      {open && (
        <section ref={panelRef} id="watch-party-panel" aria-label="Watch Party"
          className={`party-drawer player-panel-glass absolute right-0 top-12 flex max-h-[calc(100dvh-6rem)] w-[min(420px,calc(100vw-1.5rem))] flex-col overflow-hidden rounded-[22px] border border-white/15 text-white shadow-[0_12px_42px_rgba(0,0,0,.4)] ${room ? "h-[min(680px,calc(100dvh-6rem))]" : ""}`}>
          <PlayerGlass panelRef={panelRef} videoRef={videoRef} glassFrameRef={glassFrameRef} />
          <div className="party-drawer-scroll relative flex min-h-0 flex-1 flex-col overflow-y-auto">
          <header className="flex shrink-0 items-center gap-3 px-4 pb-3 pt-4">
            <div className="min-w-0 flex-1">
              <h2 className="font-display text-xl font-semibold leading-tight">Watch Party</h2>
              <p className="mt-1 text-[11px] text-white/50">{room ? "Salon synchronisé" : "Regarder ensemble"}</p>
            </div>
            {room && <span className="flex shrink-0 items-center gap-1.5 rounded-full bg-white/[0.06] px-2.5 py-1.5 text-xs font-medium text-white/75"><span className="size-1.5 rounded-full bg-emerald-400" />{onlineCount}/{PARTY_CAPACITY}</span>}
            <button type="button" aria-label="Fermer le panneau" title="Fermer" onClick={closePanel} className={iconButton}><CloseIcon className="size-5" /></button>
          </header>
          {party.status && <p role="status" className="mx-4 mb-2 flex shrink-0 items-start gap-2 rounded-xl border border-brand/40 bg-brand/10 px-3 py-2 text-xs text-[#ffabab]"><InfoIcon className="mt-0.5 size-4 shrink-0" />{party.status}</p>}

          {room ? (
            <>
              <div className="mx-4 mb-3 shrink-0 rounded-2xl border border-white/10 bg-white/[0.045] p-3">
                <div className="flex items-start gap-2.5">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wide text-white/45">
                      <span className={`size-1.5 rounded-full ${room.playing ? "bg-emerald-400" : "bg-white/35"}`} />
                      {room.playing ? "En lecture" : "En pause"}{room.language && <span className="ml-auto rounded bg-white/10 px-1.5 py-0.5 tracking-normal text-white/75">{room.language.toUpperCase()}</span>}
                    </div>
                    <p className="mt-0.5 line-clamp-2 text-sm font-semibold leading-snug">{room.title}</p>
                  </div>
                </div>
                <p className="mt-2 text-[11px] leading-relaxed text-white/55">
                  {party.controller ? (onlineCount === 1 ? "Invitez vos amis pour commencer." : "Vous contrôlez la lecture.") : `${room.members.find(({ id }) => id === room.controller)?.name ?? "L’hôte"} contrôle la lecture.`}
                </p>
                <div className="mt-3 flex items-center gap-2">
                  <button type="button" title="Copier le code" aria-label="Copier le code" onClick={() => copy(room.id.slice(0, 10).toUpperCase(), "Code")}
                    className="flex min-w-0 flex-1 items-center justify-between gap-2 rounded-xl border border-dashed border-white/20 bg-black/20 px-2.5 py-2 text-left transition hover:border-white/40">
                    <span><span className="block text-[9px] font-medium uppercase tracking-wide text-white/40">Code du salon</span><span className="block font-mono text-xs font-bold tracking-wider text-white">{room.id.slice(0, 10).toUpperCase()}</span></span>
                    {copied === "Code copié" ? <CheckIcon className="size-4 shrink-0 text-emerald-400" /> : <PartyGlyph name="copy" className="size-4 shrink-0 text-white/55" />}
                  </button>
                  <button type="button" onClick={() => copy(party.link, "Lien")} aria-label="Copier le lien d’invitation" title="Copier le lien d’invitation" className={primaryButton}>
                    <PartyGlyph name="copy" className="size-4" /><span>Inviter</span>
                  </button>
                  {typeof navigator !== "undefined" && typeof navigator.share === "function" && (
                    <button type="button" aria-label="Partager l’invitation" title="Partager" onClick={share} className={secondaryButton}><PartyGlyph name="share" className="size-4" /></button>
                  )}
                </div>
                {copyFallback && <input ref={invitationRef} id="watch-party-link" aria-label="Texte d’invitation à copier" readOnly value={copyFallback} onFocus={event => event.target.select()} className="mt-2 w-full min-w-0 rounded-lg border border-white/10 bg-black/30 px-2 py-2 text-xs" />}
                {copied && <p role="status" className="mt-2 flex items-center gap-1 text-xs text-[#ffabab]"><CheckIcon className="size-3.5" />{copied}</p>}
              </div>

              {!party.controller && !party.needsPlay && (
                <button type="button" onClick={() => party.sync(true)} className="mx-4 mb-3 flex shrink-0 items-center justify-center gap-2 rounded-xl border border-white/10 py-2.5 text-xs font-semibold text-white/75 transition hover:bg-white/10"><PartyGlyph name="sync" className="size-4" /> Resynchroniser ma lecture</button>
              )}
              {party.needsPlay && <button type="button" onClick={() => party.sync(true)} className={`${primaryButton} mx-4 mb-3 shrink-0`}><PlayIcon className="size-5" /> Autoriser la lecture</button>}

              <div role="group" aria-label="Sections du salon" className="mx-4 mb-3 grid shrink-0 grid-cols-3 gap-1 rounded-xl bg-black/25 p-1">
                {tabs.map(([id, label]) => (
                  <button key={id} type="button" aria-pressed={tab === id} onClick={() => setTab(id)}
                    className="flex min-h-10 flex-col items-center justify-center gap-1 rounded-lg px-1 py-1.5 text-[11px] font-medium text-white/50 transition hover:text-white aria-pressed:bg-brand aria-pressed:text-white">
                    {id === "chat" ? <PartyGlyph name="chat" className="size-[17px]" /> : id === "people" ? <UserIcon className="size-[17px]" /> : <ListVideoIcon className="size-[17px]" />}
                    <span>{label}{id === "queue" && room.queue.length > 0 ? ` (${room.queue.length})` : ""}</span>
                  </button>
                ))}
              </div>

              {tab === "chat" ? (
                <div className="party-drawer-content flex min-h-0 flex-1 flex-col px-4">
                  <div ref={messagesRef} role="log" aria-label="Messages du salon"
                    className="min-h-[100px] flex-1 space-y-3 overflow-y-auto overscroll-contain pr-1 pb-3">
                    {!room.messages.length && (
                      <div className="flex h-full min-h-[100px] flex-col items-center justify-center gap-2 py-5 text-center">
                        <p className="text-sm font-semibold text-white/85">À vous de lancer la discussion</p>
                        <p className="text-xs text-white/45">Les messages apparaîtront ici.</p>
                      </div>
                    )}
                    {room.messages.map((entry) => (
                      <div key={entry.id} className="flex items-start gap-2">
                        <Avatar name={entry.name} />
                        <div className="min-w-0 flex-1">
                          <div className="mb-1 flex items-baseline gap-2"><span className="min-w-0 truncate text-xs font-semibold text-white/80">{entry.name}</span><time className="ml-auto shrink-0 text-[10px] text-white/35">{new Date(entry.at).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })}</time></div>
                          <p className="inline-block max-w-full whitespace-pre-wrap break-words rounded-2xl rounded-tl-md bg-white/[0.075] px-3 py-2 text-[13px] leading-relaxed text-white/90">{entry.text}</p>
                        </div>
                      </div>
                    ))}
                  </div>
                  <form className="flex shrink-0 items-center gap-2 rounded-2xl border border-white/10 bg-black/30 p-1.5 pl-3 focus-within:border-white/25" onSubmit={async (event) => {
                    event.preventDefault();
                    if (message.trim() && await party.action({ action: "chat", text: message })) setMessage("");
                  }}>
                    <input aria-label="Message" value={message} maxLength={300} disabled={member?.muted}
                      onChange={(event) => setMessage(event.target.value)} placeholder={member?.muted ? "Chat mis en sourdine" : "Écrire un message…"}
                      className="min-w-0 flex-1 bg-transparent py-2 text-sm text-white outline-none placeholder:text-white/35" />
                    <button type="submit" aria-label="Envoyer" title="Envoyer" disabled={party.pending || member?.muted || !message.trim()}
                      className="grid size-9 shrink-0 place-items-center rounded-xl bg-brand text-white transition hover:bg-white hover:text-brand disabled:opacity-35"><PartyGlyph name="send" className="size-4" /></button>
                  </form>
                </div>
              ) : (
                <div className="party-drawer-content min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain px-4 pb-2">
                  {tab === "people" && (
                    <>
                      <div className="flex items-center justify-between text-xs text-white/50"><span>{room.members.length} participant{room.members.length > 1 ? "s" : ""}</span><span>{onlineCount} en ligne</span></div>
                      {room.members.map((person) => (
                        <div key={person.id} className="rounded-2xl border border-white/10 bg-white/[0.035] p-3">
                          <div className="flex items-center gap-2.5">
                            <Avatar name={person.name} online={person.online} />
                            <div className="min-w-0 flex-1"><p className="truncate text-sm font-semibold">{person.name}{person.id === room.me ? <span className="font-normal text-white/40"> (vous)</span> : null}</p><p className="mt-0.5 text-[11px] text-white/45">{person.id === room.controller ? "Contrôle la lecture" : person.online ? "En ligne" : "Hors ligne"}{person.muted ? " · Chat coupé" : ""}</p></div>
                            <span className={`shrink-0 rounded-full px-2 py-1 text-[10px] font-semibold ${person.role === "host" ? "bg-brand/25 text-[#ffabab]" : "bg-white/10 text-white/65"}`}>{person.role === "host" ? "Hôte" : person.role === "cohost" ? "Co-hôte" : "Invité"}</span>
                          </div>
                          {canModerate && person.role !== "host" && (
                            <details className="mt-2 border-t border-white/[0.07] pt-2">
                              <summary className="cursor-pointer text-xs font-medium text-white/50 hover:text-white">Gérer le participant</summary>
                              <div className="mt-2 grid gap-1.5">
                                <button type="button" disabled={party.pending} onClick={() => void party.action({ action: "promote", member: person.id })} className={secondaryButton}>{person.role === "cohost" ? "Retirer co-hôte" : "Nommer co-hôte"}</button>
                                <button type="button" disabled={party.pending} onClick={() => void party.action({ action: "mute", member: person.id })} className={secondaryButton}><VolumeOffIcon className="size-4" />{person.muted ? "Rétablir le chat" : "Mettre en sourdine"}</button>
                                <button type="button" disabled={party.pending} onClick={() => void party.action({ action: "kick", member: person.id })} className="min-h-9 rounded-xl border border-brand/40 text-xs font-semibold text-[#ffabab] hover:bg-brand/20 disabled:opacity-40">Exclure</button>
                              </div>
                            </details>
                          )}
                        </div>
                      ))}
                      {canModerate && <button type="button" disabled={party.pending} onClick={() => void party.action({ action: "lock", locked: !room.locked })} className={`${secondaryButton} w-full`}><PartyGlyph name={room.locked ? "unlock" : "lock"} className="size-4" />{room.locked ? "Déverrouiller le salon" : "Verrouiller les invitations"}</button>}
                      {canQueue && !party.controller && <button type="button" disabled={party.pending} onClick={() => void party.action({ action: "claim" })} className={`${primaryButton} w-full`}><PlayIcon className="size-4" />Prendre les commandes</button>}
                    </>
                  )}
                  {tab === "queue" && (
                    canQueue && showProgramme ? (
                      <div className="space-y-4 pb-2">
                        <div className="flex items-center gap-2.5">
                          <button type="button" aria-label="Retour au programme" title="Retour au programme" onClick={() => setAddProgramme(false)}
                            className="grid size-9 shrink-0 place-items-center rounded-full border border-white/10 bg-white/[0.045] text-white/75 transition hover:bg-white/10 hover:text-white">
                            <ArrowLeftIcon className="size-4" />
                          </button>
                          <div className="min-w-0 flex-1">
                            <h3 className="font-display text-[17px] font-semibold leading-tight">Ajouter au programme</h3>
                            <p className="mt-1 text-[11px] text-white/45">{12 - room.queue.length} place{room.queue.length === 11 ? "" : "s"} disponible{room.queue.length === 11 ? "" : "s"}</p>
                          </div>
                        </div>
                        <PartyProgramme party={party} nextHref={nextHref} />
                      </div>
                    ) : (
                      <div className="space-y-3 pb-2">
                        <div className="flex items-center justify-between gap-2">
                          <div><h3 className="font-display text-[17px] font-semibold">À suivre</h3><span className="text-[11px] text-white/45">{room.queue.length}/12 programmes</span></div>
                          {canQueue && room.queue.length < 12 && <button type="button" onClick={() => setAddProgramme(true)} className="inline-flex min-h-9 items-center gap-1.5 rounded-full bg-brand px-3 text-xs font-semibold text-white transition hover:bg-white hover:text-brand"><PlusIcon className="size-4" /> Ajouter</button>}
                        </div>

                        {room.queue.length ? (
                          <ol className="space-y-5">
                            {room.queue.map((entry, index) => (
                              <li key={`${entry.media}-${index}`} className="rounded-xl">
                                {index === 0 && party.controller ? (
                                  <button type="button" aria-label="Lancer le titre suivant" disabled={party.pending} onClick={() => void party.action({ action: "advance" })}
                                    className="group/cw block w-full rounded-xl text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-2 disabled:opacity-60">
                                    <ProgrammeQueueCard entry={entry} index={index} playable />
                                  </button>
                                ) : <ProgrammeQueueCard entry={entry} index={index} />}
                              </li>
                            ))}
                          </ol>
                        ) : (
                          <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-white/10 bg-white/[0.025] px-4 py-8 text-center">
                            <p className="text-sm font-semibold text-white/85">Aucun programme à suivre</p>
                            {canQueue && <button type="button" onClick={() => setAddProgramme(true)} className="mt-3 text-xs font-semibold text-[#ffabab] hover:text-white">Ajouter un programme</button>}
                          </div>
                        )}
                      </div>
                    )
                  )}
                </div>
              )}

              <footer className="shrink-0 px-4 pb-4 pt-3">
                <button type="button" disabled={party.pending} onClick={() => void party.leave()}
                  className="flex min-h-10 w-full items-center justify-center gap-2 rounded-xl border border-white/10 text-xs font-medium text-white/55 transition hover:border-brand/50 hover:bg-brand/10 hover:text-[#ffabab] disabled:opacity-40">
                  <LogoutIcon className="size-4" />{party.host ? "Fermer le salon" : "Quitter le salon"}
                </button>
              </footer>
            </>
          ) : (
            <div className="px-4 pb-4">
              <div className="mb-4 rounded-2xl border border-white/10 bg-white/[0.035] px-4 py-6 text-center">
                <h3 className="font-display text-xl font-semibold">Regarder avec vos amis</h3>
                <p className="mx-auto mt-2 max-w-[250px] text-sm leading-relaxed text-white/50">Partagez la lecture et discutez en direct dans votre salon.</p>
              </div>
              {signedIn ? (
                <button type="button" disabled={party.pending} onClick={() => { setCopied(""); void party.create(); }} className={`${primaryButton} w-full`}><PlusIcon className="size-5" />{party.pending ? "Connexion…" : "Créer un salon"}</button>
              ) : party.pending ? (
                <p role="status" className="py-2 text-center text-sm text-white/55">Connexion au salon…</p>
              ) : (
                <Link href="/connexion?next=/watch-party" className={`${primaryButton} w-full`}>Se connecter pour créer</Link>
              )}
              <div className="my-4 flex items-center gap-3 text-[10px] font-medium uppercase tracking-wide text-white/35">
                <span className="h-px flex-1 bg-white/10" />ou<span className="h-px flex-1 bg-white/10" />
              </div>
              <WatchPartyJoin variant="panel" />
            </div>
          )}
          </div>
        </section>
      )}
    </div>
  );
}
