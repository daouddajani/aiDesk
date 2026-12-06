import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { awardMonthlyBadges } from "@/lib/badges";

export const maxDuration = 300;

// Runs daily; always awards the *previous* month per company timezone. The
// (badge_id, period_month) unique index makes re-runs no-ops, so a failed or
// early run simply gets picked up the next day.
export async function GET(request: Request) {
  const authHeader = request.headers.get("authorization");
  if (authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const adminClient = createAdminClient();
  const { data: companies, error } = await adminClient
    .from("companies")
    .select("id, timezone")
    .eq("badges_enabled", true);

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  const results: { id: string; awarded?: number; error?: string }[] = [];
  for (const company of companies ?? []) {
    try {
      const awarded = await awardMonthlyBadges(adminClient, company);
      results.push({ id: company.id, awarded });
    } catch (err) {
      results.push({
        id: company.id,
        error: err instanceof Error ? err.message : "Unknown error",
      });
    }
  }

  return NextResponse.json({ results });
}
