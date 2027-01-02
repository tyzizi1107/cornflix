"use client";

import { detailHref } from "@/lib/anime-types";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { Announcement } from "@/lib/db-types";
import type { RecentEpisode } from "@/lib/animes";
import type { AnimeSummary } from "@/lib/anime-types";
import { useAuth } from "@/components/auth/auth-provider";
import { useLibrary } from "@/lib/library";
import { useAdminNotices } from "./use-admin-notices";

const DISMISSED_KEY = "animevision.dismissed-announcements";

type AnnouncementsState = {
  announcements: Announcement[];
  notices: SiteNotice[];
  testNotice: SiteNotice | null;
  ready: boolean;
  dismissed: string[];
  dismiss: (id: string) => void;
  refresh: () => Promise<void>;
  refreshAdminNotices: () => Promise<void>;
  testNotifications: () => void;
};

export type SiteNotice = {
  id: string;
  kind: "announcement" | "episode" | "monthly" | "test" | "adminDmca" | "adminRequest" | "request";
  title: string;
  body: string;
  href?: string;
  linkLabel?: string;
  level?: Announcement["level"];
  images?: Announcement["images"];
};

const AnnouncementsContext = createContext<AnnouncementsState | null>(null);

/** Requêtes partagées entre montages (React relance les effets en développement) :
 *  un seul appel réseau par fenêtre de 30 s, les montages simultanés attendent
 *  la même réponse. */
const FEED_TTL = 30_000;
let announcementsCache: { at: number; data: Announcement[] } | null = null;
let announcementsPending: Promise<Announcement[]> | null = null;
function loadAnnouncements(): Promise<Announcement[]> {
  if (announcementsCache && Date.now() - announcementsCache.at < FEED_TTL) {
    return Promise.resolve(announcementsCache.data);
  }
  if (announcementsPending) return announcementsPending;
  announcementsPending = fetch("/api/annonces", { cache: "no-store" })
    .then(async (response) => {
      if (!response.ok) return announcementsCache?.data ?? [];
      const data = await response.json() as { announcements?: Announcement[] };
      const list = Array.isArray(data.announcements) ? data.announcements : [];
      announcementsCache = { at: Date.now(), data: list };
      return list;
    })
    .catch(() => announcementsCache?.data ?? [])
    .finally(() => { announcementsPending = null; });
  return announcementsPending;
}

type FeedData = { episodes: RecentEpisode[]; animes: AnimeSummary[] };
const feedsCache = new Map<string, { at: number; data: FeedData }>();
const feedsPending = new Map<string, Promise<FeedData>>();
function loadFeeds(query: string): Promise<FeedData> {
  const cached = feedsCache.get(query);
  if (cached && Date.now() - cached.at < FEED_TTL) return Promise.resolve(cached.data);
  const pending = feedsPending.get(query);
  if (pending) return pending;
  const request = fetch(`/api/notifications/feeds?${query}`, { cache: "no-store" })
    .then(async (response): Promise<FeedData> => {
      if (!response.ok) return cached?.data ?? { episodes: [], animes: [] };
      const data = await response.json() as { episodes?: RecentEpisode[]; animes?: AnimeSummary[] };
      const result: FeedData = {
        episodes: Array.isArray(data.episodes) ? data.episodes : [],
        animes: Array.isArray(data.animes) ? data.animes : [],
      };
      feedsCache.set(query, { at: Date.now(), data: result });
      if (feedsCache.size > 10) feedsCache.delete(feedsCache.keys().next().value!);
      return result;
    })
    .catch(() => cached?.data ?? { episodes: [], animes: [] })
    .finally(() => { feedsPending.delete(query); });
  feedsPending.set(query, request);
  return request;
}

function readDismissed(key: string): string[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(key);
    const parsed = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string") : [];
  } catch {
    return [];
  }
}

export function AnnouncementsProvider({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth();
  const { notices: adminNotices, refresh: refreshAdminNotices } = useAdminNotices(!loading && user?.role === "admin" ? user.id : null);
  const key = DISMISSED_KEY + "." + (user?.id ?? "guest");
  const [loadedKey, setLoadedKey] = useState("");
  const generation = useRef(0);
  const { watchlist } = useLibrary();
  const watchlistRef = useRef(watchlist);
  watchlistRef.current = watchlist;
  const lastRefresh = useRef(0);
  const [announcements, setAnnouncements] = useState<Announcement[]>([]);
  const [episodes, setEpisodes] = useState<RecentEpisode[]>([]);
  const [recentAnime, setRecentAnime] = useState<AnimeSummary[]>([]);
  const [requests, setRequests] = useState<Array<{ id: string; title: string; status: string; adminNote: string; updatedAt: string }>>([]);
  const [ready, setReady] = useState(false);
  const [dismissed, setDismissed] = useState<string[]>([]);
  const [testNotice, setTestNotice] = useState<SiteNotice | null>(null);
  const testTimer = useRef<number | null>(null);

  const refresh = useCallback(async () => {
    lastRefresh.current = Date.now();
    const run = ++generation.current;
    const tasks: Promise<void>[] = [loadAnnouncements().then((list) => {
      if (run === generation.current) setAnnouncements(list);
    })];
    if (user && (user.preferences.notifications.newEpisodes || user.preferences.notifications.newsletter)) {
      const params = new URLSearchParams();
      if (user.preferences.notifications.newEpisodes) {
        params.set("episodes", "1");
        const followedIds = [...new Set(watchlistRef.current)].slice(0, 100);
        if (followedIds.length) params.set("animeIds", followedIds.join(","));
      }
      if (user.preferences.notifications.newsletter) params.set("animes", "1");
      tasks.push(loadFeeds(params.toString()).then(({ episodes: listEpisodes, animes: listAnimes }) => {
        if (run !== generation.current) return;
        setEpisodes(listEpisodes);
        setRecentAnime(listAnimes);
      }));
    } else {
      setEpisodes([]);
      setRecentAnime([]);
    }
    if (user) {
      tasks.push(fetch("/api/demandes", { cache: "no-store" })
        .then((response) => response.ok ? response.json() : { items: [] })
        .then((data: { items?: Array<{ id: string; title: string; status: string; adminNote: string; updatedAt: string }> }) => {
          if (run === generation.current) setRequests(Array.isArray(data.items) ? data.items : []);
        })
        .catch(() => { /* Les notifications de demande ne bloquent pas le reste. */ }));
    } else {
      setRequests([]);
    }
    await Promise.all(tasks);
    if (run === generation.current) { setReady(true); setLoadedKey(key); }
  }, [key, user?.id, user?.preferences.notifications.newEpisodes, user?.preferences.notifications.newsletter]);

  useEffect(() => {
    if (loading) return;
    setDismissed([...new Set([...readDismissed(DISMISSED_KEY), ...readDismissed(key)])]);
    void refresh();
    const timer = window.setInterval(() => void refresh(), 5 * 60_000);
    // Revenir sur l'onglet ne relance pas l'appel si les données sont fraîches.
    const onFocus = () => {
      if (Date.now() - lastRefresh.current >= 60_000) void refresh();
    };
    window.addEventListener("focus", onFocus);
    return () => {
      generation.current++;
      window.clearInterval(timer);
      window.removeEventListener("focus", onFocus);
    };
  }, [refresh, loading, key]);

  useEffect(() => () => {
    if (testTimer.current !== null) window.clearInterval(testTimer.current);
  }, []);

  const dismiss = useCallback((id: string) => {
    if (id.startsWith("test-")) {
      if (testTimer.current !== null) window.clearInterval(testTimer.current);
      testTimer.current = null;
      setTestNotice(null);
      return;
    }
    setDismissed((current) => {
      const next = Array.from(new Set([...readDismissed(key), ...current, id]));
      try {
        window.localStorage.setItem(key, JSON.stringify(next));
      } catch {
        /* mode privé */
      }
      return next;
    });
  }, [key]);

  const testNotifications = useCallback(() => {
    const samples: SiteNotice[] = [
      { id: "test-announcement", kind: "test", title: "Test · Annonce du site", body: "Les annonces actives apparaissent ici. Un administrateur publie leur contenu sur CornFlix.", href: "/annonces" },
      { id: "test-episode", kind: "test", title: "Test · Nouvel épisode", body: "One Piece · Épisode 1 vient d’être ajouté à ta liste suivie.", href: "/catalogue" },
      { id: "test-monthly", kind: "test", title: "Test · Sélection mensuelle", body: "Ta sélection du mois est prête : de nouveaux animes à découvrir dans le catalogue.", href: "/catalogue" },
    ];
    if (testTimer.current !== null) window.clearInterval(testTimer.current);
    let index = 0;
    setTestNotice(samples[index]!);
    testTimer.current = window.setInterval(() => {
      index += 1;
      if (index >= samples.length) {
        if (testTimer.current !== null) window.clearInterval(testTimer.current);
        testTimer.current = null;
        setTestNotice(null);
        return;
      }
      setTestNotice(samples[index]!);
    }, 3000);
  }, []);

  const notices = useMemo<SiteNotice[]>(() => {
    // Alertes administratives prioritaires et indépendantes des préférences
    // d’annonces publiques. Le compte courant doit toujours être admin.
    const result: SiteNotice[] = user?.role === "admin" && !loading && loadedKey === key
      ? adminNotices.filter(notice => !dismissed.includes(notice.id)) : [];
    if (user && !loading && loadedKey === key) {
      for (const request of requests) {
        if (request.status !== "accepted" && request.status !== "rejected") continue;
        const id = `request-${request.id}-${request.status}-${request.updatedAt}`;
        if (dismissed.includes(id)) continue;
        const accepted = request.status === "accepted";
        result.push({
          id,
          kind: "request",
          title: `Demande ${accepted ? "acceptée" : "refusée"} · ${request.title}`,
          body: request.adminNote || (accepted
            ? "Ta demande a été acceptée par l’équipe CornFlix."
            : "Ta demande a été refusée par l’équipe CornFlix."),
          href: "/demandes",
          linkLabel: "Voir mes demandes",
          level: accepted ? "success" : "warning",
        });
      }
    }
    if (!user || user.preferences.notifications.announcements) {
      result.push(...announcements
        .filter((item) => item.active && !dismissed.includes(item.id))
        .map((item) => ({ id: item.id, kind: "announcement" as const, title: item.titre, body: item.body, href: item.linkHref || "/annonces", linkLabel: item.linkLabel, level: item.level, images:item.images })));
    }
    if (user?.preferences.notifications.newEpisodes) {
      const followed = new Set(watchlist);
      const freshAfter = Date.now() - 14 * 24 * 60 * 60_000;
      const groupedEpisodes = new Map<string, { episode: RecentEpisode; languages: Set<"vf" | "vostfr" | "vo"> }>();
      for (const episode of episodes) {
        if (!followed.has(episode.id) || episode.updatedAt < freshAfter) continue;
        const id = `episode-${episode.id}-${episode.season}-${episode.number}`;
        const group = groupedEpisodes.get(id) ?? { episode, languages: new Set<"vf" | "vostfr" | "vo">() };
        if (episode.updatedAt > group.episode.updatedAt) group.episode = episode;
        for (const language of episode.availableLanguages ?? [episode.language]) group.languages.add(language);
        groupedEpisodes.set(id, group);
      }
      for (const [id, { episode, languages }] of groupedEpisodes) {
        if (!languages.size || dismissed.includes(id)) continue;
        const available = [
          ...(languages.has("vf") ? ["VF"] : []),
          ...(languages.has("vostfr") ? ["VOSTFR"] : []),
          ...(languages.has("vo") ? ["VO"] : []),
        ];
        result.push({
          id,
          kind: "episode",
          title: `Nouvel épisode · ${episode.titre}`,
          body: `${episode.season} · Épisode ${episode.number} — ${episode.titreEpisode} · Disponible en ${available.join(" et ")}`,
          href: detailHref(episode.id, episode.kind),
        });
      }
    }
    if (user?.preferences.notifications.newsletter && recentAnime.length > 0) {
      const month = new Date().toISOString().slice(0, 7);
      const id = `monthly-selection-${month}`;
      if (!dismissed.includes(id)) result.push({
        id,
        kind: "monthly",
        title: "Sélection mensuelle CornFlix",
        body: `${recentAnime.length} nouveautés sont à découvrir ce mois-ci.`,
        href: "/catalogue?sort=recent",
      });
    }
    return result;
  }, [adminNotices, announcements, dismissed, episodes, recentAnime, requests, user, watchlist, loading, loadedKey, key]);

  const value = useMemo<AnnouncementsState>(
    () => ({ announcements, notices, testNotice, ready: ready && !loading && loadedKey === key, dismissed, dismiss, refresh, refreshAdminNotices, testNotifications }),
    [key, loadedKey, loading, announcements, notices, testNotice, ready, dismissed, dismiss, refresh, refreshAdminNotices, testNotifications],
  );

  return (
    <AnnouncementsContext.Provider value={value}>{children}</AnnouncementsContext.Provider>
  );
}

export function useAnnouncements(): AnnouncementsState {
  const context = useContext(AnnouncementsContext);
  if (!context) throw new Error("useAnnouncements doit être utilisé dans <AnnouncementsProvider>.");
  return context;
}
