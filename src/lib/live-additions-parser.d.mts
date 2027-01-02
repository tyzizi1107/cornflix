export type LiveSource = "anime-sama" | "miaw";
type Base = { source: LiveSource; slug: string; title: string; poster: string | null };
export type LiveVideo = Base & { kind: "video"; mediaType: "movie" | "tv"; year: number | null; tmdbId?: number };
export type LiveManga = Base & { kind: "manga"; mangaType: string; langs: string[] };
export type RecentSourceEntry = LiveVideo | LiveManga;
export type DetectedEntry = RecentSourceEntry & { detectedAt: number };
export function readAnimeSamaRecent(html: string): RecentSourceEntry[] | null;
export function readMiawRecent(html: string): RecentSourceEntry[] | null;
export function feedKey(item: RecentSourceEntry): string;
export function updateRecentFeed(previous: DetectedEntry[] | undefined, incoming: RecentSourceEntry[] | null, now: number): DetectedEntry[];
export function mergeRecentFeeds(animeSama: DetectedEntry[], miaw: DetectedEntry[]): DetectedEntry[];

export function mixVisibleAdditions<T extends { source: string; detectedAt: number }>(entries: T[]): T[];
export function orderRecentAdditions<T extends { source?: string; detectedAt?: number; addition?: { kind?: string } }>(entries: T[], limit?: number): T[];
