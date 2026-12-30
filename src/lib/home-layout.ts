import { unstable_cache } from "next/cache";
import { COLLECTIONS, KINDS, getDb, scopedCollection } from "./mongodb";
import { normalizeHomeLayout, type HomeLayout } from "./home-editor";

export async function homeLayouts() {
  return scopedCollection<HomeLayout & { _id: string }>(await getDb(), COLLECTIONS.accueil, KINDS.homeLayout);
}

export async function readHomeLayout(): Promise<HomeLayout> {
  const doc = await (await homeLayouts()).findOne({ _id: "home" });
  return normalizeHomeLayout(doc);
}

export const cachedHomeLayout = unstable_cache(readHomeLayout, ["home-layout-v2"], { revalidate: 300, tags: ["home-layout"] });
