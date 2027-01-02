import { NextResponse } from "next/server";
import { listAvatars } from "@/lib/avatar-store";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  try {
    const avatars = await listAvatars();
    return NextResponse.json(
      { avatars: avatars.map(({ id, name, src }) => ({ id, name, src })) },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    console.error("[avatars] liste:", error);
    return NextResponse.json({ error: "Avatars indisponibles." }, { status: 503 });
  }
}
