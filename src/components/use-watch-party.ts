"use client";

import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { PARTY_ID, partyWatchHref, type PartyItem, type PartyPlayback, type PartySnapshot } from "@/lib/watch-party";

type Session = { id: string; token: string };
type Received = { room: PartySnapshot; at: number };
const HOST_TIMEOUT_MS = 15_000;
const PUBLISH_FAILED = "Synchronisation interrompue. Reconnexion…";
const RECONNECTING = "Connexion au salon interrompue. Reconnexion…";
const endpoint = "/api/watch-party";

function readVideo(video: HTMLVideoElement, stalled = false): PartyPlayback {
  return {
    position: Number.isFinite(video.currentTime) ? video.currentTime : 0,
    playing: !video.paused && !video.ended && !stalled,
    rate: Math.max(0.5, Math.min(2, video.playbackRate || 1)),
  };
}

function requestRoom(session: Session, method = "GET", data?: object, signal?: AbortSignal) {
  return fetch(`${endpoint}?id=${session.id}`, {
    method,
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.token}` },
    body: data ? JSON.stringify(data) : undefined,
    cache: "no-store",
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(8000)]) : AbortSignal.timeout(8000),
  });
}

async function readReply(response: Response, fallback: string) {
  const data = await response.json().catch(() => null);
  if (!response.ok || !data?.room) throw new Error(data?.error ?? fallback);
  return data as { room: PartySnapshot; token?: string };
}

export function useWatchParty(
  videoRef: RefObject<HTMLVideoElement | null>,
  item: PartyItem,
  initialId: string | undefined,
  name?: string,
) {
  const { media } = item;
  const [session, setSession] = useState<Session | null>(null);
  const [room, setRoom] = useState<PartySnapshot | null>(null);
  const [pending, setPending] = useState(Boolean(initialId));
  const [status, setStatus] = useState("");
  const [needsPlay, setNeedsPlay] = useState(false);
  const latest = useRef<Received | null>(null);
  const playingRequest = useRef(false);
  const restoreController = useRef(false);
  const navigate = useRef(false);
  const controller = Boolean(room && room.me === room.controller);
  const member = room?.members.find(({ id }) => id === room.me);
  const host = member?.role === "host";

  const sync = useCallback((force = false) => {
    const video = videoRef.current;
    const received = latest.current;
    if (!video || !received || video.readyState < 1) return;
    const { room: state, at } = received;
    const age = Math.max(0, state.serverTime - state.updatedAt + performance.now() - at);
    const shouldPlay = state.playing && age < HOST_TIMEOUT_MS;
    const target = state.position + (state.playing ? Math.min(age, HOST_TIMEOUT_MS) / 1000 * state.rate : 0);
    const bounded = Math.min(Number.isFinite(video.duration) ? video.duration : target, target);
    if (!video.seeking && Math.abs(video.currentTime - bounded) > (force ? 0.1 : shouldPlay ? 1.3 : 0.35)) {
      video.currentTime = bounded;
    }
    if (video.playbackRate !== state.rate) video.playbackRate = state.rate;
    if (!shouldPlay) {
      video.pause();
      setNeedsPlay(false);
    } else if (video.paused && !video.ended && !playingRequest.current) {
      playingRequest.current = true;
      video.play().then(() => setNeedsPlay(false)).catch((error: unknown) => {
        if (error instanceof DOMException && error.name === "NotAllowedError") setNeedsPlay(true);
      }).finally(() => { playingRequest.current = false; });
    }
  }, [videoRef]);

  const receive = useCallback((state: PartySnapshot, follow = false) => {
    if (navigate.current) return;
    if (state.media !== media) {
      const href = partyWatchHref(state, state.id);
      if (href) {
        navigate.current = true;
        window.location.replace(href);
      }
      return;
    }
    latest.current = { room: state, at: performance.now() };
    setRoom(state);
    if (follow && state.me !== state.controller) sync();
  }, [media, sync]);

  useEffect(() => {
    if (!initialId) return;
    if (!PARTY_ID.test(initialId)) {
      setPending(false);
      setStatus("Ce lien d’invitation est invalide.");
      return;
    }
    const abort = new AbortController();
    const join = async () => {
      try {
        let saved: string | null = null;
        try { saved = sessionStorage.getItem(`watch-party:${initialId}`); } catch {}
        const signal = AbortSignal.any([abort.signal, AbortSignal.timeout(8000)]);
        const response = saved
          ? await requestRoom({ id: initialId, token: saved }, "GET", undefined, signal)
          : await fetch(`${endpoint}?id=${initialId}`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ action: "join", name }),
            signal,
          });
        const { room: state, token } = await readReply(response, "Impossible de rejoindre le salon.");
        const secret = saved ?? token;
        if (abort.signal.aborted || !secret) return;
        try { sessionStorage.setItem(`watch-party:${state.id}`, secret); } catch {}
        setSession({ id: state.id, token: secret });
        receive(state, true);
        if (state.me === state.controller) {
          restoreController.current = !videoRef.current?.readyState;
          sync(true);
        }
      } catch (error) {
        if (!abort.signal.aborted) setStatus(error instanceof Error ? error.message : "Impossible de rejoindre le salon.");
      } finally {
        if (!abort.signal.aborted) setPending(false);
      }
    };
    // Un montage annulé ne doit pas réserver une place d’invité.
    const timer = setTimeout(join, 0);
    return () => { clearTimeout(timer); abort.abort(); };
    // L’identité d’un invité reste la même si le compte se charge après son arrivée.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialId, receive, sync]);

  const reset = useCallback((message = "") => {
    latest.current = null;
    setSession(null);
    setRoom(null);
    setNeedsPlay(false);
    setStatus(message);
    const url = new URL(window.location.href);
    url.searchParams.delete("party");
    url.searchParams.delete("partyCreate");
    window.history.replaceState(window.history.state, "", url);
  }, []);

  useEffect(() => {
    if (!session) return;
    const video = videoRef.current;
    if (!video) return;
    const abort = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const response = await requestRoom(session, "GET", undefined, abort.signal);
        if (abort.signal.aborted) return;
        if (response.status === 403 || response.status === 404) {
          video.pause();
          reset(response.status === 403 ? "Vous n’avez plus accès à ce salon." : "Ce salon est fermé ou a expiré.");
          return;
        }
        const { room: state } = await readReply(response, "Reconnexion au salon…");
        if (abort.signal.aborted) return;
        receive(state, true);
        setStatus((current) => current === RECONNECTING ? "" : current);
      } catch {
        if (!abort.signal.aborted) setStatus(RECONNECTING);
      }
      if (!abort.signal.aborted) timer = setTimeout(poll, 1200);
    };
    const loaded = () => {
      // Un chargement tardif ne doit pas annuler une commande locale de l’hôte.
      const state = latest.current?.room;
      if (!state || (state.me === state.controller && !restoreController.current)) return;
      restoreController.current = false;
      sync(true);
    };
    video.addEventListener("loadedmetadata", loaded);
    if (video.readyState >= 1 && restoreController.current) loaded();
    void poll();
    return () => {
      abort.abort();
      clearTimeout(timer);
      video.removeEventListener("loadedmetadata", loaded);
    };
  }, [session, receive, reset, sync, videoRef]);

  useEffect(() => {
    if (!session || !controller) return;
    const video = videoRef.current;
    if (!video) return;
    const abort = new AbortController();
    let stalled = false;
    let publishing = false;
    let queued = false;
    const publish = async () => {
      if (video.readyState < 1 || abort.signal.aborted || navigate.current) return;
      if (publishing) { queued = true; return; }
      publishing = true;
      try {
        const response = await requestRoom(session, "PATCH", { media, ...readVideo(video, stalled) }, abort.signal);
        if (!response.ok && response.status !== 409) throw new Error();
        if (response.ok && !abort.signal.aborted) setStatus(current => current === PUBLISH_FAILED ? "" : current);
      } catch {
        if (!abort.signal.aborted) setStatus(PUBLISH_FAILED);
      } finally {
        publishing = false;
        if (queued && !abort.signal.aborted) {
          queued = false;
          void publish();
        }
      }
    };
    const waiting = () => { stalled = true; void publish(); };
    const playing = () => { stalled = false; void publish(); };
    const changed = () => { void publish(); };
    video.addEventListener("waiting", waiting);
    video.addEventListener("playing", playing);
    const events = ["play", "pause", "seeked", "ratechange", "ended"];
    events.forEach((event) => video.addEventListener(event, changed));
    const timer = setInterval(publish, 4000);
    return () => {
      abort.abort();
      clearInterval(timer);
      video.removeEventListener("waiting", waiting);
      video.removeEventListener("playing", playing);
      events.forEach((event) => video.removeEventListener(event, changed));
    };
  }, [session, controller, media, videoRef]);

  const create = async () => {
    const video = videoRef.current;
    if (!video || pending || session) return;
    setPending(true);
    setStatus("");
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...item, ...readVideo(video, video.readyState < 3) }),
        signal: AbortSignal.timeout(10000),
      });
      const { room: state, token } = await readReply(response, "Impossible de créer le salon.");
      if (!token) throw new Error("Impossible de créer le salon.");
      try { sessionStorage.setItem(`watch-party:${state.id}`, token); } catch {}
      setSession({ id: state.id, token });
      receive(state);
      const href = partyWatchHref(state, state.id);
      if (href) window.history.replaceState(window.history.state, "", href);
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Impossible de créer le salon.");
    } finally {
      setPending(false);
    }
  };

  const action = async (data: { action: string; [key: string]: unknown }) => {
    if (!session || pending) return false;
    setPending(true);
    setStatus("");
    try {
      const response = await requestRoom(session, "POST", data);
      const { room: state } = await readReply(response, "Action indisponible.");
      receive(state, true);
      if (data.action === "claim") sync(true);
      return true;
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Action indisponible.");
      return false;
    } finally {
      setPending(false);
    }
  };

  const leave = async () => {
    if (!session || pending) return;
    if (!host) {
      if (await action({ action: "leave" })) {
        try { sessionStorage.removeItem(`watch-party:${session.id}`); } catch {}
        reset();
      }
      return;
    }
    setPending(true);
    try {
      const response = await requestRoom(session, "DELETE");
      if (!response.ok && response.status !== 404) throw new Error();
      try { sessionStorage.removeItem(`watch-party:${session.id}`); } catch {}
      reset();
    } catch {
      setStatus("Impossible de fermer le salon. Réessayez.");
    } finally {
      setPending(false);
    }
  };

  const href = room && partyWatchHref(room, room.id);
  return {
    room, member, controller, host, active: Boolean(room),
    following: room ? !controller : Boolean(initialId && pending),
    pending, link: href && typeof window !== "undefined" ? new URL(href, window.location.origin).href : "",
    status, needsPlay, create, leave, sync, action,
  };
}
