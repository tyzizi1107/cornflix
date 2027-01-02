import { Suspense } from "react";
import type { Metadata, Viewport } from "next";
import { AnnouncementImageViewer } from "@/components/announcements/announcement-image-viewer";
import { AnnouncementToast } from "@/components/announcements/announcement-toast";
import { AnnouncementsProvider } from "@/components/announcements/announcements-provider";
import { AuthProvider } from "@/components/auth/auth-provider";
import { RoutePreloader } from "@/components/route-preloader";
import { LegalDialog } from "@/components/legal/legal-dialog";
import { SiteChrome } from "@/components/site-chrome";
import { InitialLoadingScreen } from "@/components/initial-loading-screen";
import { SPLASH_BOOT_SCRIPT } from "@/components/splash-boot";
import { DevToolsWarning } from "@/components/devtools-warning";
import { CookieConsent } from "@/components/cookie-consent";
import { SiteAnalytics } from "@/components/site-analytics";
import { SITE_DESCRIPTION, SITE_NAME, SITE_URL, SOCIAL_IMAGE } from "@/lib/site";
import "./globals.css";

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: "CornFlix",
  description: SITE_DESCRIPTION,
  applicationName: SITE_NAME,
  manifest: "/manifest.json",
  keywords: ["anime", "streaming", "animes", "films", "séries", "mangas", "catalogue", "lecteur vidéo"],
  alternates: { canonical: "/" },
  robots: { index: true, follow: true },
  icons: {
    icon: [
      { url: "/favicon.ico", sizes: "any" },
      { url: "/images/icon-192.png", type: "image/png", sizes: "192x192" },
    ],
    apple: [{ url: "/apple-touch-icon.png", type: "image/png", sizes: "180x180" }],
  },
  openGraph: {
    type: "website",
    locale: "fr_FR",
    url: SITE_URL,
    siteName: SITE_NAME,
    title: "CornFlix — Films, séries, animes et mangas",
    description: SITE_DESCRIPTION,
    images: [SOCIAL_IMAGE],
  },
  twitter: {
    card: "summary_large_image",
    title: "CornFlix — Films, séries, animes et mangas",
    description: SITE_DESCRIPTION,
    images: [SOCIAL_IMAGE],
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#000000",
  colorScheme: "dark",
};

/** Tout le contenu du <body>. */
function SiteShell({ children }: { children: React.ReactNode }) {
  return (
    <>
      <AuthProvider>
        <InitialLoadingScreen />
        <Suspense fallback={null}><RoutePreloader /></Suspense>
        <AnnouncementsProvider>
          {/* En-tête, pied de page et navigation : masqués sur la page de
              lecture, où le lecteur occupe tout l'écran. */}
          <SiteChrome>{children}</SiteChrome>
          <AnnouncementToast />
          <AnnouncementImageViewer />
          <LegalDialog />
          <CookieConsent />
          <SiteAnalytics />
        </AnnouncementsProvider>
      </AuthProvider>
      <DevToolsWarning />
    </>
  );
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="fr" suppressHydrationWarning>
      <head><script dangerouslySetInnerHTML={{ __html: SPLASH_BOOT_SCRIPT }} /></head>
      <body suppressHydrationWarning className="min-h-dvh bg-bg text-ink antialiased">
        <Suspense fallback={null}>
          <SiteShell>{children}</SiteShell>
        </Suspense>
      </body>
    </html>
  );
}
