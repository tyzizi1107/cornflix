"use client";

import { usePathname } from "next/navigation";
import { MediaLoading } from "@/components/page-placeholders";

export default function Loading() {
  const path = usePathname();
  if (path === "/") return <MediaLoading />;
  const form = /^\/(connexion|inscription)/.test(path);
  return (
    <div
      role="status"
      aria-label="Chargement"
      className={form ? "mx-auto max-w-md px-5 pt-[20vh]" : "mx-auto max-w-4xl px-6 pt-28"}
    >
      <div className="mb-6 h-9 w-2/5 rounded-xl bg-black" />
      {[1, 2, 3].map((i) => (
        <div key={i} className={form ? "mb-4 h-12 rounded-xl bg-black" : "mb-5 h-24 rounded-2xl bg-black"} />
      ))}
    </div>
  );
}
