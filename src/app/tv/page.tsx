import type { Metadata } from "next";
import Link from "next/link";
import { ChevronRightIcon, TvIcon } from "@/components/icons";

export const metadata: Metadata = { title: "CornFlix · TV en direct" };

export default function LiveTvPage() {
  return (
    <div className="mx-auto max-w-[1376px] px-4 pb-20 pt-24 sm:px-7">
      <header className="mb-7">
        <h1 className="page-title text-4xl text-ink sm:text-5xl lg:text-6xl">TV en direct</h1>
        <p className="mt-3 max-w-xl text-sm leading-relaxed text-muted sm:text-base">
          Les chaînes en direct seront disponibles ici.
        </p>
      </header>

      <section className="flex flex-col items-center justify-center rounded-[24px] border border-dashed border-line bg-panel/60 px-6 py-20 text-center">
        <span className="grid size-14 place-items-center rounded-2xl border border-brand/25 bg-brand/10 text-brand-2">
          <TvIcon className="size-7" />
        </span>
        <h2 className="mt-4 font-display text-xl font-semibold text-ink">Aucune chaîne en direct pour le moment</h2>
        <p className="mt-2 max-w-sm text-sm leading-relaxed text-muted">
          En attendant, retrouve les films, séries, animes et mangas dans le catalogue.
        </p>
        <Link
          href="/catalogue"
          className="mt-5 inline-flex h-10 items-center gap-2 rounded-full bg-white px-4 text-xs font-bold text-black transition hover:bg-white/85"
        >
          Explorer le catalogue
          <ChevronRightIcon className="size-3.5" />
        </Link>
      </section>
    </div>
  );
}
