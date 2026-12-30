import { Suspense } from "react";
import type { Metadata, Viewport } from "next";
import { AnnouncementImageViewer } from "@/components/announcements/announcement-image-viewer";
import { AnnouncementToast } from "@/components/announcements/announcement-toast";
import { AnnouncementsProvider } from "@/components/announcements/announcements-provider";
import { AuthProvider } from "@/components/auth/auth-provider";
import { RoutePreloader } from "@/components/route-preloader";
import { LegalDialog } from "@/components/legal/legal-dialog";
import { SiteChrome } from "@/components/site-chrome";
import "./globals.css";

export const metadata: Metadata = {
  metadataBase: new URL("http://localhost:3000"),
  title: {
    default: "CornFlix",
    template: "%s",
  },
  description:
    "Catalogue d'animes, lecteur HD, reprise de lecture et liste personnelle. Projet de démonstration CornFlix.",
  applicationName: "CornFlix",
  manifest: "/manifest.json",
  keywords: ["anime", "streaming", "animes", "catalogue", "lecteur vidéo"],
  icons: {
    icon: [{ url: "/images/cornflix-logo.png", type: "image/png" }],
    apple: [{ url: "/images/cornflix-logo.png", type: "image/png" }],
  },
  openGraph: {
    type: "website",
    locale: "fr_FR",
    siteName: "CornFlix",
    title: "CornFlix — Animes en streaming",
    description: "Catalogue d'animes, lecteur HD et reprise de lecture.",
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#000000",
  colorScheme: "dark",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="fr" suppressHydrationWarning>
      <body suppressHydrationWarning className="min-h-dvh bg-bg text-ink antialiased">
        <AuthProvider>
          <Suspense fallback={null}><RoutePreloader /></Suspense>
          <AnnouncementsProvider>
            {/* En-tête, pied de page et navigation : masqués sur la page de
                lecture, où le lecteur occupe tout l'écran. */}
            <SiteChrome>{children}</SiteChrome>
            <AnnouncementToast />
            <AnnouncementImageViewer />
            <LegalDialog />
          </AnnouncementsProvider>
        </AuthProvider>
      </body>
    </html>
  );
}
