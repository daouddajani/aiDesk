import type { SupabaseClient } from "@supabase/supabase-js";

// PostgREST's .or() filter syntax treats commas/parentheses as structural, so
// any value containing them must be double-quoted, with backslashes and
// double quotes within it escaped.
function escapeOrValue(value: string) {
  return value.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

/**
 * The company's unarchived tickets, optionally narrowed by a search term.
 * Shared by the table and inbox views, which add their own filters.
 */
export function companyTicketsQuery(
  supabase: SupabaseClient,
  companyId: string,
  columns: string,
  { count, search }: { count?: { count: "exact"; head: true }; search?: string } = {},
) {
  const query = supabase
    .from("tickets")
    .select(columns, count)
    .eq("company_id", companyId)
    .is("archived_at", null);

  const term = search?.trim();
  if (!term) return query;
  const escaped = escapeOrValue(term);
  return query.or(
    `subject.ilike."%${escaped}%",sender_name.ilike."%${escaped}%",sender_email.ilike."%${escaped}%"`,
  );
}
