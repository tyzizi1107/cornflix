import { NextResponse } from "next/server";
import { catalogueQueryFromSearchParams, queryCatalogueBrowser } from "@/lib/catalogue-query";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const { query } = catalogueQueryFromSearchParams(new URL(request.url).searchParams);
  const data = await queryCatalogueBrowser(query);
  return NextResponse.json(
    { ok: true, total: data.total, page: data.page, pages: data.pages },
    { headers: { "Cache-Control": "no-store, max-age=0" } },
  );
}
