import { getAnimeDetail, parseCatalogId } from "@/lib/animes";

export async function GET(request: Request) {
  const id = new URL(request.url).searchParams.get("id");
  if (!id || !/^[\w-]+$/.test(id) || !parseCatalogId(id)) {
    return Response.json({ seasons: [] }, { status: 400 });
  }
  const detail = await getAnimeDetail(id);
  if (!detail) return Response.json({ seasons: [] }, { status: 404 });
  const today = new Date().toISOString().slice(0, 10);
  const seasons = detail.seasons
    .map(({ slug, name, episodes }) => ({
      slug,
      name,
      episodes: episodes
        .filter((ep) => ep.number > 0 && (!ep.airDate || ep.airDate <= today))
        .map(({ number, titre, still }) => ({ number, titre, still: still?.replace("/t/p/original/", "/t/p/w300/").replace("/t/p/w780/", "/t/p/w300/") })),
    }))
    .filter((season) => season.episodes.length);
  return Response.json({ seasons });
}
