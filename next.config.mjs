import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const pageCache = require("./src/lib/page-cache.json");

/** @type {import('next').NextConfig} */
const nextConfig = {
  // Permet de tester un build réel sans écraser les fichiers de next dev.
  distDir: process.env.CORNFLIX_BUILD_DIR || ".next",
  allowedDevOrigins: ["192.168.1.24"],
  poweredByHeader: false,
  compress: true,
  async headers() {
    return [
      {
        source: "/images/:path*",
        headers: [{ key: "Cache-Control", value: "public, max-age=604800, stale-while-revalidate=86400" }],
      },
      {
        source: "/:path*",
        headers: [
          // Force HTTPS dans les navigateurs (le serveur doit aussi rediriger HTTP vers HTTPS).
          { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
        ],
      },
    ];
  },
  /**
   * `mongodb` est un paquet Node (net, crypto, os…) : il ne doit jamais être
   * embarqué par le bundler. Sans ça, `next dev` échoue au chargement de
   * l'instrumentation (veille) avec « Can't resolve 'net' ».
   */
  experimental: { staleTimes: { dynamic: pageCache.seconds, static: pageCache.seconds } },
  serverExternalPackages: ["mongodb"],
  async redirects() {
    return [
      { source: "/administration/animes/:path*", destination: "/administration/catalogue/:path*", permanent: true },
      { source: "/admin/animes/:path*", destination: "/administration/catalogue/:path*", permanent: true },
      { source: "/admin/:path*", destination: "/administration/:path*", permanent: true },
      { source: "/api/announcements/:path*", destination: "/api/annonces/:path*", permanent: true },
      { source: "/api/calendar", destination: "/api/calendrier", permanent: true },
      { source: "/api/account/:path*", destination: "/api/compte/:path*", permanent: true },
      { source: "/api/administration/animes/:path*", destination: "/api/administration/catalogue/:path*", permanent: true },
      { source: "/api/admin/animes/:path*", destination: "/api/administration/catalogue/:path*", permanent: true },
      { source: "/api/admin/:path*", destination: "/api/administration/:path*", permanent: true },
      { source: "/api/auth/:path*", destination: "/api/authentification/:path*", permanent: true },
      { source: "/api/library/:path*", destination: "/api/bibliotheque/:path*", permanent: true },
      // L’ancienne adresse anglaise reste compatible. /anime est une vraie fiche.
      { source: "/movie/:id", destination: "/film/:id", permanent: true },
    ];
  },
  async rewrites() {
    return [
      { source: "/acteur/:id", destination: "/actor/:id" },
      { source: "/regarder/:path*", destination: "/watch/:path*" },
      { source: "/administration/:path*", destination: "/admin/:path*" },
      { source: "/api/annonces/:path*", destination: "/api/announcements/:path*" },
      { source: "/api/calendrier", destination: "/api/calendar" },
      { source: "/api/compte/:path*", destination: "/api/account/:path*" },
      { source: "/api/administration/:path*", destination: "/api/admin/:path*" },
      { source: "/api/authentification/:path*", destination: "/api/auth/:path*" },
      { source: "/api/bibliotheque/:path*", destination: "/api/library/:path*" },
    ];
  },
};

export default nextConfig;
