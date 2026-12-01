import { NextResponse, type NextRequest } from "next/server";
import { isAdmin } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { STATUS_LABEL, type ProspectStatus } from "@/lib/prospects";

export const dynamic = "force-dynamic";

const cell = (v: unknown) => {
  const s = v === null || v === undefined ? "" : String(v);
  // Protection contre les formules (=, +, -, @) à l'ouverture dans Excel.
  const safe = /^[=+\-@]/.test(s) ? `'${s}` : s;
  return /[";\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};

/** Toutes les entreprises trouvées, en CSV (séparateur « ; », lisible directement par Excel en Suisse). */
export async function GET(req: NextRequest) {
  if (!(await isAdmin())) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const businessId = req.nextUrl.searchParams.get("business") ?? "";
  if (!/^[0-9a-f-]{36}$/i.test(businessId)) return NextResponse.json({ error: "business" }, { status: 400 });
  const supabase = await createClient();
  const rows: Record<string, unknown>[] = [];
  for (let from = 0; ; from += 1000) {
    const { data } = await supabase
      .from("prospects")
      .select("name, category, city, address, website, email, phone, rating, reviews, language, score, status, summary, last_contact_at, created_at")
      .eq("business_id", businessId)
      .order("created_at")
      .range(from, from + 999);
    rows.push(...(data ?? []));
    if (!data || data.length < 1000) break;
  }
  const head = ["Entreprise", "Métier", "Ville", "Adresse", "Site", "E-mail", "Téléphone", "Note Google", "Avis", "Langue", "Score", "Statut", "Résumé", "Dernier contact", "Trouvée le"];
  const lines = rows.map((r) =>
    [r.name, r.category, r.city, r.address, r.website, r.email, r.phone, r.rating, r.reviews, r.language, r.score, STATUS_LABEL[r.status as ProspectStatus] ?? r.status, r.summary, r.last_contact_at, r.created_at]
      .map(cell)
      .join(";"),
  );
  const csv = "﻿" + [head.join(";"), ...lines].join("\r\n");
  return new NextResponse(csv, {
    headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="prospects-${new Date().toISOString().slice(0, 10)}.csv"`, "Cache-Control": "no-store" },
  });
}
