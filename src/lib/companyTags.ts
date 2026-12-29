import type { SupabaseClient } from "@supabase/supabase-js";
import { fetchAllRows } from "@/lib/supabaseRows";

export type CompanyTag = {
  tag: string;
  ticket_count: number;
  // Archived tickets included.
  total_count: number;
};

/** Every tag the company uses, alphabetized. */
export async function loadCompanyTags(
  supabase: SupabaseClient,
  companyId: string,
): Promise<CompanyTag[]> {
  const rows = await fetchAllRows<CompanyTag>((from, to) =>
    supabase
      .rpc("company_ticket_tags", { p_company_id: companyId })
      .order("tag")
      .range(from, to),
  );
  return rows.sort((a, b) => a.tag.localeCompare(b.tag));
}
