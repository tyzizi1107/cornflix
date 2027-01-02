import { redirect } from "next/navigation";

// Les anciennes adresses du catalogue manga restent valables.
export default async function MangasPage({ searchParams }: { searchParams: Promise<{ q?: string; lang?: string; sort?: string }> }) {
  const query = await searchParams;
  const params = new URLSearchParams({ type: "manga" });
  for (const key of ["q", "lang", "sort"] as const) {
    if (typeof query[key] === "string" && query[key]) params.set(key, query[key]);
  }
  redirect(`/catalogue?${params.toString()}`);
}
