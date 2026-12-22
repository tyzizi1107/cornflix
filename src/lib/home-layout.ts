import { unstable_cache } from "next/cache";
import { getDb } from "./mongodb";
import { normalizeHomeLayout, type HomeLayout } from "./home-editor";

export async function homeLayouts() {
  return (await getDb()).collection<HomeLayout & { _id: string }>("homeLayouts");
}

export async function readHomeLayout(): Promise<HomeLayout> {
  const doc = await (await homeLayouts()).findOne({ _id: "home" });
  return normalizeHomeLayout(doc);
}

export const cachedHomeLayout = unstable_cache(readHomeLayout, ["home-layout"], { revalidate: 300, tags: ["home-layout"] });
