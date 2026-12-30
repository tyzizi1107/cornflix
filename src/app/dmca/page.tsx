import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { ShieldIcon } from "@/components/icons";
import { DmcaForm } from "./report-form";

export const metadata: Metadata = {
  title: "DMCA & signalements — CornFlix",
  description: "Transmettez une demande relative aux contenus et aux droits d’auteur à l’équipe CornFlix.",
};

const sections = [
  { id: "a-propos", label: "À propos de CornFlix" },
  { id: "preparer", label: "Préparer une demande" },
  { id: "formulaire", label: "Envoyer un signalement" },
  { id: "traitement", label: "Suivi et traitement" },
  { id: "contestation", label: "Contester une décision" },
];

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section id={id} className="scroll-mt-24 border-t border-line pt-7 sm:pt-9">
      <h2 className="flex items-center gap-3 font-display text-xl font-semibold text-ink sm:text-2xl"><span className="h-5 w-1 shrink-0 rounded-full bg-brand" aria-hidden="true" />{title}</h2>
      <div className="mt-4 space-y-3 text-sm leading-7 text-muted">{children}</div>
    </section>
  );
}

export default function DmcaPage() {
  return (
    <div className="mx-auto max-w-[1160px] px-4 pb-20 pt-24 sm:px-7 lg:pt-28">
      <header className="relative isolate overflow-hidden rounded-3xl border border-line bg-panel px-5 py-8 sm:px-9 sm:py-11">
        <div className="pointer-events-none absolute inset-y-0 right-0 -z-10 w-2/3 bg-[radial-gradient(ellipse_at_right,rgba(165,17,32,0.22),transparent_70%)]" />
        <span className="mb-4 inline-flex size-11 items-center justify-center rounded-xl border border-brand/40 bg-brand/15 text-brand-2"><ShieldIcon className="size-6" /></span>
        <h1 className="font-display text-3xl font-semibold tracking-tight sm:text-5xl">DMCA & signalements</h1>
        <p className="mt-4 max-w-2xl text-sm leading-7 text-muted sm:text-base">Vous souhaitez signaler un contenu référencé sur CornFlix, faire valoir vos droits ou demander le réexamen d’une décision ? Cet espace vous permet de contacter directement l’administration du site.</p>
        <a href="#formulaire" className="mt-6 inline-flex rounded-xl bg-brand px-5 py-3 text-sm font-bold text-white transition hover:brightness-110">Envoyer un signalement</a>
      </header>
      <div className="mt-10 grid items-start gap-8 lg:grid-cols-[210px_minmax(0,1fr)] lg:gap-12">
        <aside className="rounded-2xl border border-line bg-bg-soft p-4 lg:sticky lg:top-24">
          <nav aria-label="Sommaire DMCA">
            <h2 className="mb-3 text-sm font-semibold text-ink">Sur cette page</h2>
            <ul className="grid gap-1 sm:grid-cols-2 lg:grid-cols-1">
              {sections.map(({ id, label }) => <li key={id}><a href={`#${id}`} className="block rounded-lg px-2 py-2 text-sm text-muted transition hover:bg-panel-2 hover:text-ink">{label}</a></li>)}
            </ul>
          </nav>
        </aside>
        <div className="min-w-0 space-y-9 sm:space-y-12">
          <Section id="a-propos" title="À propos de CornFlix">
            <p>CornFlix est un service de catalogue et de découverte de films, séries, animes et mangas. Certaines fiches comportent des références ou des liens vers des services tiers.</p>
            <p>Les signalements concernant une fiche, un visuel ou un lien présent sur CornFlix peuvent être transmis directement à notre administration. Les demandes concernant un autre service doivent être adressées au responsable de ce service.</p>
          </Section>
          <Section id="preparer" title="Préparer votre demande">
            <p>Des informations précises nous permettent d’identifier la référence concernée et d’examiner la demande.</p>
            <ul className="list-disc space-y-2 pl-5 marker:text-brand-2">
              <li>Vos coordonnées et, si nécessaire, le nom de l’organisme que vous représentez.</li>
              <li>Les adresses exactes des pages CornFlix concernées, une par ligne.</li>
              <li>L’œuvre ou le contenu que vous identifiez, et la raison du signalement.</li>
              <li>Les informations utiles pour vérifier votre demande ou retrouver un signalement précédent.</li>
            </ul>
            <div className="rounded-xl border-l-2 border-brand-2 bg-panel px-4 py-3"><p>Ne transmettez pas de mot de passe, de document d’identité ou d’autres informations confidentielles inutiles à l’examen de votre demande.</p></div>
          </Section>
          <Section id="formulaire" title="Envoyer un signalement">
            <p>Les champs indiqués comme facultatifs peuvent être laissés vides. Une référence vous sera attribuée après l'enregistrement de votre demande.</p>
            <div className="mt-4 rounded-2xl border border-line bg-panel p-4 text-ink sm:p-7"><DmcaForm /></div>
          </Section>
          <Section id="traitement" title="Ce qui se passe ensuite">
            <ol className="grid gap-3">
              {[
                ["Enregistrement", "Votre demande est enregistrée dans l’espace de gestion privé de CornFlix. Conservez votre numéro de référence."],
                ["Examen", "L’administration vérifie les informations communiquées et peut avoir besoin de précisions supplémentaires."],
                ["Décision", "Les mesures appropriées sont examinées en fonction du contenu et des éléments transmis. Le dépôt d’une demande n’entraîne pas automatiquement le retrait d’une fiche."],
              ].map(([title, detail], i) => <li key={title} className="flex gap-3 rounded-xl border border-line bg-bg-soft p-4"><span className="grid size-8 shrink-0 place-items-center rounded-lg bg-brand/15 font-semibold text-brand-2">{i + 1}</span><div><h3 className="font-semibold text-ink">{title}</h3><p className="mt-1 leading-6">{detail}</p></div></li>)}
            </ol>
          </Section>
          <Section id="contestation" title="Suivi ou contestation d’une décision">
            <p>Si vous souhaitez compléter une demande, corriger une erreur ou demander le réexamen d’un retrait, utilisez la catégorie « Suivi ou contestation » du formulaire. Indiquez la référence précédente si vous la connaissez, le lien concerné et les éléments qui motivent votre demande.</p>
            <p>Les coordonnées communiquées sont destinées au traitement de votre signalement. Pour en savoir plus sur les données personnelles, consultez la <Link href="/confidentialite" className="text-brand-2 underline underline-offset-3">politique de confidentialité</Link>.</p>
            <a href="#formulaire" className="inline-flex rounded-xl border border-line px-4 py-2 text-sm font-semibold text-brand-2 transition hover:border-brand-2">Revenir au formulaire</a>
          </Section>
        </div>
      </div>
    </div>
  );
}
