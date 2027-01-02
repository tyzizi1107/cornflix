import { revalidateTag } from "next/cache";
import { getSessionUser } from "@/lib/auth";
import { isSameOrigin, jsonError, readJson } from "@/lib/api";
import { catalogueBrowserData } from "@/lib/animes";
import { parseLayout } from "@/lib/home-editor";
import { shelfSuggestions } from "@/lib/shelf-suggestions";
import { homeLayouts } from "@/lib/home-layout";

export async function GET(request: Request) {
  if ((await getSessionUser())?.role !== "admin") return jsonError(403, "Accès réservé.");
  const query = (new URL(request.url).searchParams.get("q") ?? "").trim().slice(0, 70);
  if (query.length < 3) return Response.json({ items: [] }, { headers: { "Cache-Control": "no-store" } });
  const { items } = await catalogueBrowserData();
  const picks = shelfSuggestions(items, query, 12);
  return Response.json(
    {
      items: picks.map((item) => ({
        id: item.id,
        title: item.titre,
        poster: item.affiche,
        year: /^\d{4}/.test(item.date ?? "") ? Number(item.date.slice(0, 4)) : undefined,
      })),
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}

export async function PUT(request: Request) {
  if (!isSameOrigin(request) || (await getSessionUser())?.role !== "admin")
    return jsonError(403, "Accès réservé.");
  const layout = parseLayout(await readJson(request));
  if (!layout) return jsonError(400, "Chaque sélection doit avoir un titre et au moins un programme.");
  const ids = new Set((await catalogueBrowserData()).items.map((item) => item.id));
  const configured = [
    ...layout.hero,
    ...layout.shelves.flatMap((row) => row.ids),
    ...layout.sections.flatMap((section) => section.ids ?? []),
  ];
  if (configured.some((id) => !ids.has(id))) {
    return jsonError(400, "Un programme a quitté le catalogue. Retirez-le avant de publier.");
  }
  await (await homeLayouts()).updateOne({ _id: "home" }, { $set: layout }, { upsert: true });
  revalidateTag("home-layout");
  return Response.json({ ok: true });
}
