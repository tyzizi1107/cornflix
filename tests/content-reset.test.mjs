import test from "node:test";
import assert from "node:assert/strict";
import { readFile, access } from "node:fs/promises";
import { resetContent, CONTENT_KINDS } from "../scripts/reset-content.mjs";
const root = new URL("../", import.meta.url);

test("suppression ciblée du contenu, sans comptes, annonces ni sessions", async () => {
  const data = {
    "catalogue:anime": 3, "catalogue:catalogueImport": 2, "mangas:manga": 5, "mangas:mangaScan": 7,
    "comptes:user": 2, "comptes:session": 4, "accueil:annonce": 1, "accueil:veille": 4, watchParties: 1,
  };
  const collections = new Set(Object.keys(data).map((key) => key.split(":")[0]));
  const db = {
    listCollections: () => ({ toArray: async () => [...collections].map((name) => ({ name })) }),
    collection: (name) => ({
      countDocuments: async (filter) => data[filter.kind ? `${name}:${filter.kind}` : name] ?? 0,
      deleteMany: async (filter) => {
        const key = filter.kind ? `${name}:${filter.kind}` : name;
        const count = data[key] ?? 0;
        data[key] = 0;
        return { deletedCount: count };
      },
      updateMany: async () => ({ modifiedCount: 0 }),
    }),
  };
  await resetContent(db);
  assert.equal(data["catalogue:anime"], 3);
  await resetContent(db, { confirm: true });
  assert.equal(data["catalogue:anime"], 0);
  assert.equal(data["catalogue:catalogueImport"], 0);
  assert.equal(data["mangas:manga"], 0);
  assert.equal(data["mangas:mangaScan"], 0);
  assert.equal(data["accueil:veille"], 0);
  assert.equal(data["comptes:user"], 2);
  assert.equal(data["comptes:session"], 4);
  assert.equal(data["accueil:annonce"], 1);
  assert.equal(data.watchParties, 0);
  assert.ok(!CONTENT_KINDS.some((entry) => entry.collection === "comptes" || (entry.collection === "accueil" && entry.kind !== "veille")));
});

test("plus de routes ni de modules de lecture vidéo", async () => {
  for (const path of ["src/app/api/streams/route.ts", "src/app/api/media-relay/route.ts", "src/app/api/proxy/route.ts", "src/app/admin/providers/page.tsx", "src/lib/media/registry.mjs", "src/components/embed-player.tsx", "src/lib/miaw-catalogue.ts", "src/lib/moviez-catalogue.mjs", "src/lib/franime-catalogue.mjs"]) {
    await assert.rejects(access(new URL(path, root)));
  }
  const panel = await readFile(new URL("src/components/admin/watch-panel.tsx", root), "utf8");
  assert.deepEqual([...panel.matchAll(/key: "([^"]+)" as const/g)].map((m) => m[1]), ["catalogue", "mangas", "calendar"]);
  assert.ok(!panel.includes("Catalogue Miaw"));
  const manga = await readFile(new URL("src/lib/mangas.ts", root), "utf8");
  assert.ok(!manga.slice(manga.indexOf("export async function listMangas"), manga.indexOf("export async function getMangaEntry")).includes("refreshMangaCatalogue("));
});
