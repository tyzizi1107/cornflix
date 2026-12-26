"use client";

import { ChevronRightIcon } from "@/components/icons";
import Link from "next/link";
import type { ReactNode } from "react";
import { ScrollRow } from "@/components/scroll-row";
import { cn } from "@/lib/utils";

type Props = {
  title: string;
  subtitle?: string;
  href?: string;
  children: ReactNode;
  className?: string;
  showArrows?: boolean;
};

export function SectionRow({ title, subtitle, href, children, className, showArrows }: Props) {
  return (
    <section className={cn("group/row relative", className)}>
      <div className="mb-5 flex items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-2xl font-semibold tracking-tight text-ink sm:text-[30px]">
            {title}
          </h2>
          {subtitle && <p className="mt-1 text-[13px] leading-relaxed text-muted">{subtitle}</p>}
        </div>
        {href && (
          <Link
            href={href}
            aria-label={`Tout voir · ${title}`}
            title="Tout voir"
            className="grid size-10 shrink-0 place-items-center rounded-full bg-brand text-white"
          >
            <ChevronRightIcon className="size-5" />
          </Link>
        )}
      </div>

      <ScrollRow label={title} mobileGutter showArrows={showArrows}>
        {children}
      </ScrollRow>
    </section>
  );
}
