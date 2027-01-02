import { ActorLink } from "./actor-popup";
import { parseCatalogId } from "@/lib/animes";
import { getCatalogueDocument } from "@/lib/catalogue-db";
import { imageUrl, tmdbCached } from "@/lib/tmdb";
import { SectionRow } from "./section-row";
import { LazyImage } from "./lazy-image";

type Credit = {
  id: number;
  name: string;
  profile_path?: string | null;
  character?: string;
  roles?: Array<{ character: string; episode_count: number }>;
};

async function loadCast(id: string) {
  const parsed = parseCatalogId(id);
  if (parsed?.tmdbId) {
    const endpoint = parsed.mediaType === "tv" ? "aggregate_credits" : "credits";
    const data = await tmdbCached<{ cast?: Credit[] }>(
      `/${parsed.mediaType}/${parsed.tmdbId}/${endpoint}`, { language: "fr-FR" }, 24 * 3600_000
    ).catch(() => null);
    if (data?.cast?.length) {
      return data.cast.map(person => ({
        id: person.id,
        name: person.name,
        photo: person.profile_path,
        role: person.character || person.roles?.slice().sort((a, b) => b.episode_count - a.episode_count)[0]?.character,
      }));
    }
  }
  return (await getCatalogueDocument(id).catch(() => null))?.cast ?? [];
}

export async function CastRow({ id }: { id: string }) {
  const cast = await loadCast(id);
  const people = cast.filter((person, i) => person.id > 0 && person.name && cast.findIndex(p => p.id === person.id) === i).slice(0, 20);
  if (!people.length) return null;
  return (
    <div id="distribution" className="mx-auto max-w-[1480px] scroll-mt-24 px-4 pt-12 sm:px-6 lg:px-10">
      <SectionRow title="Distribution">
        {people.map(person => {
          const photo = imageUrl(person.photo, "w185");
          const role = person.role?.replace(/\(voice\)/gi, "(voix)").replace(/\(uncredited\)/gi, "(non crédité)");
          return (
            <ActorLink key={person.id} id={person.id} name={person.name} className="group/person relative w-32 shrink-0 snap-start overflow-hidden rounded-xl focus-visible:outline-brand sm:w-40">
              <div className="relative grid aspect-[3/4] place-items-center bg-black text-xl font-semibold text-muted">
                <LazyImage
                  src={photo}
                  fallbackSrc="/images/distribution-indisponible.png"
                  alt=""
                  fallbackAlt="Photo non disponible"
                  className="absolute inset-0 size-full object-cover object-[center_35%] transition-[opacity,transform] duration-300 group-hover/person:scale-105"
                  fallbackClassName="absolute inset-0 size-full object-contain transition-opacity duration-300"
                />
              </div>
              <div className="absolute inset-x-0 bottom-0 bg-linear-to-t from-black via-black/80 to-transparent px-3 pb-3 pt-12">
                <p className="text-sm font-bold leading-tight text-white">{person.name}</p>
              {role && <p className="mt-1 truncate text-xs text-white/75" title={role}>{role}</p>}
              </div>
            </ActorLink>
          );
        })}
      </SectionRow>
    </div>
  );
}
