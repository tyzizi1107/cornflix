"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useAuth } from "@/components/auth/auth-provider";
import { BrandLogo } from "@/components/brand-logo";
import { LegalLink } from "@/components/legal/legal-dialog";
import styles from "./site-footer.module.css";

const WATCH_LINKS = [
  { href: "/", label: "Accueil" },
  { href: "/catalogue?type=film", label: "Films" },
  { href: "/catalogue?type=serie", label: "Séries" },
  { href: "/catalogue?type=anime", label: "Animes" },
  { href: "/catalogue?type=manga", label: "Mangas" },
];

const DISCOVER_LINKS = [
  { href: "/catalogue", label: "Catalogue" },
  { href: "/catalogue?sort=recent", label: "Derniers ajouts" },
  { href: "/catalogue?sort=populaire", label: "Les plus populaires" },
  { href: "/calendrier", label: "Calendrier" },
  { href: "/watch-party", label: "Watch Party" },
  { href: "/annonces", label: "Annonces" },
];

const MEMBER_LINKS = [
  { href: "/compte", label: "Mon compte" },
  { href: "/ma-liste", label: "Ma liste" },
  { href: "/compte?tab=preferences", label: "Préférences" },
  { href: "/notifications", label: "Notifications" },
];

const GUEST_LINKS = [
  { href: "/connexion", label: "Se connecter" },
  { href: "/inscription", label: "Créer un compte" },
];

function FooterLinks({ links }: { links: { href: string; label: string }[] }) {
  return <>{links.map(({ href, label }) => (
    <li key={href}><Link href={href} prefetch={false} className={styles.link}>{label}</Link></li>
  ))}</>;
}

function FooterColumn({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className={styles.column}>
      <h2>{title}</h2>
      <ul>{children}</ul>
    </section>
  );
}

export function SiteFooter() {
  const pathname = usePathname() ?? "";
  const { user, loading } = useAuth();
  if (pathname.startsWith("/connexion") || pathname.startsWith("/inscription")) return null;

  return (
    <footer className={`${styles.footer} mt-12`}>
      <div className={styles.container}>
        <div className={styles.main}>
          <div className={styles.brand}>
            <Link href="/" prefetch={false} className={styles.logo} aria-label="CornFlix, accueil">
              <BrandLogo size="header" />
            </Link>
            <p className={styles.description}>Films, séries, animes et mangas réunis au même endroit.</p>
          </div>

          <nav aria-label="Navigation du pied de page" className={styles.navigation}>
            <FooterColumn title="Regarder & lire"><FooterLinks links={WATCH_LINKS} /></FooterColumn>
            <FooterColumn title="Découvrir"><FooterLinks links={DISCOVER_LINKS} /></FooterColumn>
            <FooterColumn title="Mon espace">
              <FooterLinks links={user ? MEMBER_LINKS : GUEST_LINKS} />
              {!user && !loading && <li><Link href="/ma-liste" prefetch={false} className={styles.link}>Ma liste</Link></li>}
            </FooterColumn>
            <FooterColumn title="Informations">
              <li><LegalLink document="terms" className={styles.link}>Conditions d’utilisation</LegalLink></li>
              <li><LegalLink document="privacy" className={styles.link}>Confidentialité</LegalLink></li>
            </FooterColumn>
          </nav>
        </div>
        <div className={styles.bottom}>
          <p>© {new Date().getFullYear()} CornFlix.</p>
          <p>CornFlix n’héberge aucune vidéo. <Link className={styles.credit} href="/dmca" prefetch={false}>DMCA</Link></p>
        </div>
      </div>
    </footer>
  );
}
