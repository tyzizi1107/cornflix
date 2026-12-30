import { COLLECTIONS, getDb } from "@/lib/mongodb";

const PAGE_VIEW_KIND = "pageView";

/**
 * Mesure d'audience interne, sans cookie ni profil : un compteur par jour et
 * par page. Les adresses dynamiques sont regroupées (ex. /film/:id).
 */
export function normalizeAnalyticsPath(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const path = raw.split(/[?#]/)[0].trim();
  if (!path.startsWith("/") || path.length > 300 || path.includes("..") || /[\s<>]/.test(path)) return null;
  const rules: Array<[RegExp, string]> = [
    [/^\/(film|serie|anime|movie)\/[^/]+/, "/$1/:id"],
    [/^\/actor\/[^/]+/, "/actor/:id"],
    [/^\/calendrier\/sortie\/[^/]+/, "/calendrier/sortie/:id"],
    [/^\/mangas\/[^/]+\/\d+/, "/mangas/:slug/:chapter"],
    [/^\/mangas\/[^/]+/, "/mangas/:slug"],
    [/^\/watch\/.*/, "/watch/:episode"],
    [/^\/regarder\/.*/, "/regarder/:episode"],
  ];
  for (const [pattern, replacement] of rules) {
    if (pattern.test(path)) return replacement;
  }
  return path.replace(/\/+$/, "") || "/";
}

function dayKey(date = new Date()): string {
  return date.toISOString().slice(0, 10);
}

export async function recordPageView(path: string): Promise<void> {
  const db = await getDb();
  const day = dayKey();
  await db.collection(COLLECTIONS.accueil).updateOne(
    { kind: PAGE_VIEW_KIND, day, path },
    { $inc: { count: 1 }, $setOnInsert: { kind: PAGE_VIEW_KIND, day, path, createdAt: new Date() } },
    { upsert: true },
  );
}

export type AudienceStats = {
  today: number;
  last7Days: number;
  last30Days: number;
  daily: Array<{ day: string; count: number }>;
  topPages: Array<{ path: string; count: number }>;
};

export async function getAudienceStats(): Promise<AudienceStats> {
  const db = await getDb();
  const collection = db.collection(COLLECTIONS.accueil);
  const start = dayKey(new Date(Date.now() - 29 * 86_400_000));
  const match = { kind: PAGE_VIEW_KIND, day: { $gte: start } };
  const [dailyRows, topRows] = await Promise.all([
    collection.aggregate([
      { $match: match },
      { $group: { _id: "$day", count: { $sum: "$count" } } },
      { $sort: { _id: 1 } },
    ]).toArray(),
    collection.aggregate([
      { $match: match },
      { $group: { _id: "$path", count: { $sum: "$count" } } },
      { $sort: { count: -1 } },
      { $limit: 15 },
    ]).toArray(),
  ]);
  const daily = dailyRows.map((row) => ({ day: String(row._id), count: Number(row.count) || 0 }));
  const today = dayKey();
  const weekStart = dayKey(new Date(Date.now() - 6 * 86_400_000));
  return {
    today: daily.find((entry) => entry.day === today)?.count ?? 0,
    last7Days: daily.filter((entry) => entry.day >= weekStart).reduce((sum, entry) => sum + entry.count, 0),
    last30Days: daily.reduce((sum, entry) => sum + entry.count, 0),
    daily,
    topPages: topRows.map((row) => ({ path: String(row._id), count: Number(row.count) || 0 })),
  };
}
