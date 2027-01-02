import type { MetadataRoute } from "next";
import { SITE_URL } from "@/lib/site";

const ROUTES: Array<{ path: string; priority: number; changeFrequency: MetadataRoute.Sitemap[number]["changeFrequency"] }> = [
  { path: "/", priority: 1, changeFrequency: "daily" },
  { path: "/catalogue", priority: 0.9, changeFrequency: "daily" },
  { path: "/catalogue?type=manga", priority: 0.8, changeFrequency: "daily" },
  { path: "/calendrier", priority: 0.8, changeFrequency: "daily" },
  { path: "/annonces", priority: 0.6, changeFrequency: "weekly" },
  { path: "/watch-party", priority: 0.5, changeFrequency: "weekly" },
  { path: "/dmca", priority: 0.3, changeFrequency: "yearly" },
  { path: "/confidentialite", priority: 0.3, changeFrequency: "yearly" },
  { path: "/conditions-utilisation", priority: 0.3, changeFrequency: "yearly" },
];

export default function sitemap(): MetadataRoute.Sitemap {
  const lastModified = new Date();
  return ROUTES.map(({ path, priority, changeFrequency }) => ({
    url: `${SITE_URL}${path}`,
    lastModified,
    changeFrequency,
    priority,
  }));
}
