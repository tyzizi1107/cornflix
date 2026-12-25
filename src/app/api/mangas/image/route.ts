import { NextResponse } from "next/server";

import { impersonateRequest } from "@/lib/impersonate";
import { mangaPageSourceUrl } from "@/lib/manga-pages";
import { BASE_HEADERS } from "@/lib/providers/constants";
import { hostRequiresImpersonation, rememberImpersonationHost } from "@/lib/providers/types";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const IMAGE_TIMEOUT_MS = 45_000;
const IMPERSONATE_STATUSES = new Set([401, 403, 429, 451, 503]);

type ImagePayload = { body: ArrayBuffer; contentType: string };

function positiveInt(value: string | null, max: number): number | null {
  if (!value || !/^\d{1,6}$/.test(value)) return null;
  const number = Number(value);
  return Number.isInteger(number) && number >= 1 && number <= max ? number : null;
}

function validOeuvre(value: string | null): string | null {
  if (!value || !value.trim()) return null;
  if (value.length > 200) return null;
  if (/[\\/]/.test(value) || value === "." || value === ".." || /[\u0000-\u001f]/.test(value)) return null;
  // On conserve les espaces (y compris finaux) : le nom du dossier de scans
  // chez Anime-Sama peut en contenir et l'API source y est sensible.
  return value;
}

async function loadImage(url: string): Promise<{ payload: ImagePayload | null; status: number }> {
  const headers = {
    ...BASE_HEADERS,
    Accept: "image/avif,image/webp,image/apng,image/*,*/*;q=0.8",
    Referer: "https://anime-sama.tv/",
  };
  let requiresImpersonation = hostRequiresImpersonation(url);
  if (!requiresImpersonation) {
    try {
      const response = await fetch(url, {
        headers,
        redirect: "follow",
        cache: "no-store",
        signal: AbortSignal.timeout(IMAGE_TIMEOUT_MS),
      });
      if (response.ok) {
        const contentType = response.headers.get("content-type") || "image/jpeg";
        const buffer = await response.arrayBuffer();
        if (!buffer.byteLength) return { payload: null, status: 502 };
        return { payload: { body: buffer, contentType }, status: 200 };
      }
      if (IMPERSONATE_STATUSES.has(response.status)) {
        requiresImpersonation = true;
        try { await response.body?.cancel(); } catch { /* corps déjà libéré */ }
      } else {
        try { await response.body?.cancel(); } catch { /* corps déjà libéré */ }
        return { payload: null, status: response.status };
      }
    } catch {
      // Timeout ou erreur réseau : on tente l'empreinte navigateur ci-dessous.
      requiresImpersonation = true;
    }
  }

  const relayed = await impersonateRequest(url, {
    headers,
    timeoutMs: IMAGE_TIMEOUT_MS,
    followRedirects: true,
    priority: true,
  }).catch(() => null);
  if (relayed && relayed.status >= 200 && relayed.status < 300 && relayed.body.byteLength) {
    if (requiresImpersonation) rememberImpersonationHost(url);
    const body = new Uint8Array(relayed.body.byteLength);
    body.set(relayed.body);
    return {
      payload: {
        body: body.buffer,
        contentType: relayed.headers["content-type"] || "image/jpeg",
      },
      status: 200,
    };
  }
  return { payload: null, status: relayed?.status || 502 };
}

/**
 * GET /api/mangas/image?o=<oeuvre>&c=<chapitre>&p=<page>
 * Relaie une page de scan d'Anime-Sama (même User-Agent et Referer que la
 * lecture sur le site) quand l'URL directe est bloquée.
 */
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const oeuvre = validOeuvre(params.get("o"));
  const chapter = positiveInt(params.get("c"), 20_000);
  const page = positiveInt(params.get("p"), 500);
  if (!oeuvre || chapter === null || page === null) {
    return NextResponse.json({ error: "Paramètres de page invalides." }, { status: 400 });
  }

  const source = mangaPageSourceUrl(oeuvre, chapter, page);
  const { payload, status } = await loadImage(source);
  if (!payload) {
    if (status === 404) {
      return NextResponse.json({ error: "Page introuvable." }, { status: 404 });
    }
    console.warn(`[mangas:image] page indisponible (${status})`);
    return NextResponse.json({ error: "Image indisponible." }, { status: status >= 400 && status < 500 ? status : 502 });
  }

  return new NextResponse(payload.body, {
    status: 200,
    headers: {
      "Content-Type": payload.contentType,
      "Content-Length": String(payload.body.byteLength),
      "Cache-Control": "public, max-age=86400, stale-while-revalidate=604800, immutable",
    },
  });
}
