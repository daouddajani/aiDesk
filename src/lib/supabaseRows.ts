// Supabase (PostgREST max_rows) returns at most 1000 rows per request, and
// .limit() can't raise that. Anything that counts or aggregates rows must
// either count in the database (countRows) or page through every row
// (fetchAllRows) — never count a single downloaded response.

const PAGE_SIZE = 1000;

type RangeResult<T> = PromiseLike<{ data: T[] | null; error: unknown }>;

/**
 * Loads every row by paging with .range(). `build` must return a fresh query
 * with a deterministic order (add .order("id") as a tie-breaker) so pages
 * neither overlap nor skip rows.
 */
export async function fetchAllRows<T>(
  build: (from: number, to: number) => RangeResult<T>,
): Promise<T[]> {
  const rows: T[] = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await build(from, from + PAGE_SIZE - 1);
    if (error) throw error;
    const page = data ?? [];
    rows.push(...page);
    if (page.length < PAGE_SIZE) return rows;
  }
}

/** Resolves a `select("id", { count: "exact", head: true })` query to its count. */
export async function countRows(
  query: PromiseLike<{ count: number | null }>,
): Promise<number> {
  const { count } = await query;
  return count ?? 0;
}
