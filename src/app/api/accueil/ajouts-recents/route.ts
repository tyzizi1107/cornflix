import { NextResponse } from "next/server";
import { getLiveRecentAdditions } from "@/lib/live-additions";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  const data = await getLiveRecentAdditions();
  return NextResponse.json(data, { headers: { "Cache-Control": "no-store" } });
}
