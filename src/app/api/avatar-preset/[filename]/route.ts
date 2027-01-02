import { readFile } from "node:fs/promises";
import path from "node:path";
import { legacyAvatarReplacement } from "@/lib/avatar";
import { detectImage } from "@/lib/avatar-store";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const SAFE_FILENAME = /^[a-z0-9][a-z0-9._-]{0,100}\.(?:gif|png|jpe?g|webp)$/i;

function contentType(filename: string) {
  const extension = filename.slice(filename.lastIndexOf(".") + 1).toLowerCase();
  if (extension === "gif") return "image/gif";
  if (extension === "png") return "image/png";
  if (extension === "webp") return "image/webp";
  return "image/jpeg";
}

function imageResponse(bytes: Uint8Array, mime: string, cache: string) {
  return new Response(new Uint8Array(bytes), {
    headers: {
      "Content-Type": mime,
      "Cache-Control": cache,
      "X-Content-Type-Options": "nosniff",
    },
  });
}

export async function GET(_: Request, { params }: { params: Promise<{ filename: string }> }) {
  const { filename: requestedFilename } = await params;
  const filename = legacyAvatarReplacement(requestedFilename) ?? requestedFilename;
  if (!SAFE_FILENAME.test(filename)) return new Response("Introuvable", { status: 404 });

  const candidates = [
    path.join(process.cwd(), "data", "avatar-presets", filename),
    path.join(process.cwd(), "public", "images", "avatar", filename),
  ];
  for (const candidate of candidates) {
    try {
      const bytes = await readFile(candidate);
      return imageResponse(bytes, detectImage(bytes)?.mime ?? contentType(filename), "public, no-cache");
    } catch {
      // Essaye le dossier suivant.
    }
  }

  // Un avatar supprimé ou introuvable retombe sur l'avatar par défaut.
  try {
    const fallback = await readFile(path.join(process.cwd(), "public", "images", "avatar", "default.jpg"));
    return imageResponse(fallback, detectImage(fallback)?.mime ?? "image/jpeg", "no-store");
  } catch {
    return new Response("Introuvable", { status: 404 });
  }
}
