import { cache } from "react";
import { notFound } from "next/navigation";
import { catalogueBrowserData } from "@/lib/animes";
import { catalogueCollection } from "@/lib/catalogue-db";
import { imageUrl, tmdbCached } from "@/lib/tmdb";

type Person = {
  name: string; biography?: string; profile_path?: string; birthday?: string;
  deathday?: string; place_of_birth?: string;
  combined_credits?: { cast: { id: number; media_type: "movie" | "tv"; character?: string; backdrop_path?: string; popularity?: number }[] };
};

export type ActorFilm = {
  id: string;
  title: string;
  poster: string | null;
  year: number | null;
  type: string;
  role: string;
};

export type ActorData = {
  name: string;
  photo: string | null;
  backdrop: string | null;
  birthday?: string;
  deathday?: string;
  placeOfBirth?: string;
  bio: string | null;
  bioEnglish: boolean;
  items: ActorFilm[];
};

export const personFor = cache(async (id: string) => {
  if (!/^[1-9]\d{0,8}$/.test(id)) notFound();
  const person = await tmdbCached<Person>(`/person/${id}`, { language: "fr-FR", append_to_response: "combined_credits" }, 86400000);
  if (!person?.name) notFound();
  return person;
});

async function credits(person: Person, id: number): Promise<ActorFilm[]> {
  const [catalogue, local] = await Promise.all([
    catalogueBrowserData(),
    catalogueCollection().then(c => c.find({ "cast.id": id }, { projection: { id: 1, "cast.$": 1 } }).toArray()).catch(() => []),
  ]);
  const roles = new Map<string, Set<string>>();
  function add(key: string, role?: string | null) {
    if (!roles.has(key)) roles.set(key, new Set());
    if (role?.trim()) roles.get(key)!.add(role.trim().replace(/\(voice\)/gi, "(voix)").replace(/\(uncredited\)/gi, "(non crédité)"));
  }
  for (const credit of person.combined_credits?.cast ?? []) add(`${credit.media_type}-${credit.id}`, credit.character);
  for (const item of local) if (!roles.get(item.id)?.size) add(item.id, item.cast?.[0]?.role);
  return catalogue.items.filter(item => roles.has(item.id)).map(item => ({
    id: item.id, title: item.titre, poster: item.affiche, year: Number(item.date?.slice(0,4)) || null,
    type: item.type, role: [...roles.get(item.id)!].join(" · "),
  })).sort((a,b) => (b.year ?? 0) - (a.year ?? 0) || a.title.localeCompare(b.title,"fr"));
}

async function bio(person: Person, id: string) {
  const fr = person.biography?.trim();
  const text = fr || (await tmdbCached<Person>(`/person/${id}`, { language: "en-US" }, 86400000).catch(() => null))?.biography?.trim();
  return { text: text || null, english: !fr };
}

/** Données sérialisables d'une fiche acteur (rendues côté client). */
export async function actorData(id: string): Promise<ActorData> {
  const person = await personFor(id);
  const featured = person.combined_credits?.cast
    .filter(credit => credit.backdrop_path)
    .sort((a,b) => (b.popularity ?? 0) - (a.popularity ?? 0))[0];
  const [biography, items] = await Promise.all([bio(person, id), credits(person, Number(id))]);
  return {
    name: person.name,
    photo: imageUrl(person.profile_path),
    backdrop: imageUrl(featured?.backdrop_path ?? null, "w1280"),
    birthday: person.birthday,
    deathday: person.deathday,
    placeOfBirth: person.place_of_birth,
    bio: biography.text,
    bioEnglish: biography.english,
    items,
  };
}
