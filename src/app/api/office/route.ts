import { NextResponse } from "next/server";
import { isAdmin } from "@/lib/auth";
import { listBusinesses } from "@/lib/data";
import { officeState } from "@/lib/office";

export const dynamic = "force-dynamic";

/** État des agents du bureau (accueil), relu toutes les 30 secondes par la scène animée. */
export async function GET() {
  if (!(await isAdmin())) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const businesses = await listBusinesses();
  const slug = businesses.find((b) => b.modules.includes("prospection"))?.slug ?? null;
  return NextResponse.json(await officeState(slug), { headers: { "Cache-Control": "no-store" } });
}
