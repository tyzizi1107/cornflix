import { NextResponse } from "next/server";
export const dynamic = "force-dynamic";
// Compatibilité des anciens clients : aucune vérification externe, aucune écriture.
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  if (params.has("ids")) return NextResponse.json({ hidden: [] });
  return NextResponse.json({ id: params.get("id"), status: "unknown", count: 0, hidden: false, checkedAt: null });
}
export async function POST() { return NextResponse.json({ hidden: [], results: [], disabled: true }); }
