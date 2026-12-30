/**
 * Informations publiques du site, partagées par les métadonnées, le sitemap
 * et robots.txt. Définir NEXT_PUBLIC_SITE_URL en production (ex. https://cornflix.fr).
 */
export const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL?.trim() || "https://cornflix.fr").replace(/\/+$/, "");

export const SITE_NAME = "CornFlix";

export const SITE_DESCRIPTION =
  "Catalogue de films, séries, animes et mangas : recherche, calendrier des sorties, lecteur HD, reprise de lecture et liste personnelle.";

export const SOCIAL_IMAGE = {
  url: "/images/apercu-social.jpg",
  width: 1200,
  height: 630,
  alt: "CornFlix — films, séries, animes et mangas",
} as const;
