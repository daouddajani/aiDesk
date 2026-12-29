import { cache } from "react";
import { createClient } from "@/lib/supabase/server";

// React cache() runs each of these once per request, so the dashboard layout
// and the page it wraps share one auth check and one profile query instead
// of each making their own round trips to Supabase.
// getClaims() verifies the session JWT's signature locally against the
// project's ES256 public keys (JWKS, cached in memory) — no Auth server round
// trip per page, unlike getUser(). A disabled agent is still caught by the
// dashboard layout's profile check.
export const getCurrentUser = cache(async () => {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  if (!data?.claims?.sub) return null;
  return { id: data.claims.sub, email: (data.claims.email as string | undefined) ?? null };
});

export const getCurrentProfile = cache(async () => {
  const user = await getCurrentUser();
  if (!user) return null;
  const supabase = await createClient();
  const { data } = await supabase
    .from("profiles")
    .select(
      "role, company_id, full_name, disabled, auto_refresh_enabled, auto_refresh_interval_minutes, ticket_view",
    )
    .eq("id", user.id)
    .single();
  return data;
});
