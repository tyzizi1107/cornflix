import { NextResponse } from "next/server";
import { isSameOrigin, jsonError, readJson } from "@/lib/api";
import { getSessionUser } from "@/lib/auth";
import {
  MAX_AVATAR_BYTES,
  addAvatar,
  cleanAvatarName,
  deleteAvatar,
  detectImage,
  listAvatars,
  renameAvatar,
} from "@/lib/avatar-store";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

async function requireAdmin() {
  const session = await getSessionUser();
  return session?.role === "admin" ? session : null;
}

function listPayload() {
  return listAvatars({ withUsage: true });
}

export async function GET() {
  if (!(await requireAdmin())) return jsonError(403, "Accès réservé à l’administration.");
  try {
    return NextResponse.json(
      { avatars: await listPayload() },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    console.error("[admin/avatars] liste:", error);
    return jsonError(500, "Impossible de charger les avatars.");
  }
}

export async function POST(request: Request) {
  if (!isSameOrigin(request)) return jsonError(403, "Origine non autorisée.");
  if (!(await requireAdmin())) return jsonError(403, "Accès réservé à l’administration.");

  const contentLength = Number(request.headers.get("content-length") ?? 0);
  if (contentLength > MAX_AVATAR_BYTES + 64 * 1024) {
    return jsonError(413, "Image trop volumineuse (5 Mo maximum).");
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return jsonError(400, "Fichier invalide.");
  }

  const name = cleanAvatarName(form.get("name"));
  if (!name) return jsonError(422, "Nom invalide (1 à 40 caractères).");

  const file = form.get("file");
  if (!(file instanceof File)) return jsonError(422, "Sélectionnez une image ou un GIF.");
  if (file.size === 0 || file.size > MAX_AVATAR_BYTES) {
    return jsonError(413, "Image trop volumineuse (5 Mo maximum).");
  }

  const bytes = new Uint8Array(await file.arrayBuffer());
  const image = detectImage(bytes);
  if (!image) return jsonError(422, "Formats acceptés : GIF, PNG, JPEG et WebP.");

  try {
    const avatar = await addAvatar({ name, bytes, extension: image.extension });
    return NextResponse.json(
      { avatar, avatars: await listPayload() },
      { status: 201 },
    );
  } catch (error) {
    console.error("[admin/avatars] ajout:", error);
    return jsonError(500, "Impossible d’enregistrer l’avatar.");
  }
}

export async function PATCH(request: Request) {
  if (!isSameOrigin(request)) return jsonError(403, "Origine non autorisée.");
  if (!(await requireAdmin())) return jsonError(403, "Accès réservé à l’administration.");

  const body = await readJson<{ id?: unknown; name?: unknown }>(request);
  if (!body || typeof body.id !== "string" || body.id.length === 0) {
    return jsonError(422, "Avatar invalide.");
  }
  const name = cleanAvatarName(body.name);
  if (!name) return jsonError(422, "Nom invalide (1 à 40 caractères).");

  try {
    const ok = await renameAvatar(body.id, name);
    if (!ok) return jsonError(404, "Avatar introuvable.");
    return NextResponse.json({ ok: true, avatars: await listPayload() });
  } catch (error) {
    console.error("[admin/avatars] renommage:", error);
    return jsonError(500, "Impossible de renommer l’avatar.");
  }
}

export async function DELETE(request: Request) {
  if (!isSameOrigin(request)) return jsonError(403, "Origine non autorisée.");
  if (!(await requireAdmin())) return jsonError(403, "Accès réservé à l’administration.");

  const id = new URL(request.url).searchParams.get("id") ?? "";
  if (!id) return jsonError(422, "Avatar invalide.");

  try {
    const result = await deleteAvatar(id);
    if (result === "default") return jsonError(422, "L’avatar par défaut ne peut pas être supprimé.");
    if (result === "missing") return jsonError(404, "Avatar introuvable.");
    return NextResponse.json({ ok: true, avatars: await listPayload() });
  } catch (error) {
    console.error("[admin/avatars] suppression:", error);
    return jsonError(500, "Impossible de supprimer l’avatar.");
  }
}
