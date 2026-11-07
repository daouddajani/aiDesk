import { createAdminClient } from "@/lib/supabase/admin";

// Agents are invited by email only (no full_name collection), so most
// profiles have a null full_name — fall back to their email rather than a
// bare "Unnamed", which reads like the ticket has no assignee at all.
export async function buildAgentNameMap(
  agents: { id: string; full_name: string | null; disabled?: boolean }[],
): Promise<Map<string, string>> {
  // The email lookup lists auth users across the whole platform, so skip it
  // entirely when every agent already has a name.
  let emailById = new Map<string, string | null>();
  if (agents.some((a) => !a.full_name)) {
    const { data: usersPage } = await createAdminClient().auth.admin.listUsers({
      perPage: 1000,
    });
    emailById = new Map((usersPage?.users ?? []).map((u) => [u.id, u.email ?? null]));
  }

  return new Map(
    agents.map((a) => [
      a.id,
      `${a.full_name ?? emailById.get(a.id) ?? "Unnamed"}${a.disabled ? " (disabled)" : ""}`,
    ]),
  );
}
