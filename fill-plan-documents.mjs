/**
 * Complète les affiches et synopsis manquants des entrées Miaw et des anciennes
 * fiches catalogue qui possèdent un identifiant TMDB.
 *
 *   node fill-plan-documents.mjs [limite] [décalage]
 *
 * Sans limite, le plan et les fiches TMDB hors plan sont parcourus par lots.
 * Les fiches complètes sont ignorées ; les autres sont enrichies depuis TMDB.
 *
 * Passer par le serveur du site (`/api/admin/fiches`) plutôt que par un import
 * direct : `src/lib/miaw-fiches.ts` est en TypeScript avec des alias `@/`, que
 * Node ne résout pas. Le serveur, lui, les résout déjà.
 */
import { readFileSync } from "node:fs";

const env = readFileSync(new URL("./.env.local", import.meta.url), "utf8");
const read = (key) => {
  const match = new RegExp(`^${key}=(.*)$`, "m").exec(env);
  return match ? match[1].trim() : process.env[key];
};

const base = process.env.SITE_URL || "http://127.0.0.1:3000";
const limit = Number(process.argv[2] || 0) || undefined;
const offset = Number(process.argv[3] || 0);
const token = read("VEILLE_TOKEN");
if (!token) {
  console.error("VEILLE_TOKEN manquant dans .env.local");
  process.exit(1);
}

let done = 0;
let written = 0;
let skipped = 0;
let remaining = Infinity;
while (remaining > 0) {
  // Un lot lent peut couper la connexion (ECONNRESET) : on réessaie plutôt que
  // de laisser le script mourir, et le lot suivant reprend au même endroit.
  let body = null;
  for (let attempt = 1; attempt <= 4 && !body; attempt += 1) {
    try {
      const response = await fetch(`${base}/api/administration/fiches`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-veille-token": token },
        body: JSON.stringify({ limit: limit && limit <= 40 ? limit : 40, offset: offset + done }),
      });
      if (!response.ok) {
        console.error("réponse", response.status, await response.text().catch(() => ""));
        await new Promise((resolve) => setTimeout(resolve, 3000 * attempt));
        continue;
      }
      body = await response.json();
    } catch (error) {
      console.error(`lot interrompu (${error?.message ?? error}), essai ${attempt}/4`);
      await new Promise((resolve) => setTimeout(resolve, 4000 * attempt));
    }
  }
  if (!body) {
    console.error("abandon après 4 essais");
    process.exit(1);
  }
  done += body.total;
  written += body.written;
  skipped += body.skipped;
  remaining = body.remaining;
  console.log(`${done} traitées · ${written} écrites · ${skipped} sans réponse · ${remaining} restantes`);
  if (body.total === 0 || remaining === 0 || (limit && done >= limit)) break;
}
console.log("terminé", { done, written, skipped, remaining });
