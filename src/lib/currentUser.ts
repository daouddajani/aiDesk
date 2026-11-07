import { cache } from "react";
import { createClient } from "@/lib/supabase/server";

// React cache() runs each of these once per request, so the dashboard layout
// and the page it wraps share one auth check and one profile query instead
// of each making their own round trips to Supabase.
export const getCurrentUser = cache(async () => {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  return user;
});

export const getCurrentProfile = cache(async () => {
  const user = await getCurrentUser();
  if (!user) return null;
  const supabase = await createClient();
  const { data } = await supabase
    .from("profiles")
    .select(
      "role, company_id, full_name, disabled, auto_refresh_enabled, auto_refresh_interval_minutes",
    )
    .eq("id", user.id)
    .single();
  return data;
});
