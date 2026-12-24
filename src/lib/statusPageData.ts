import type { SupabaseClient } from "@supabase/supabase-js";
import { fetchAllRows } from "@/lib/supabaseRows";
import { isClosingStatus } from "@/lib/statusPage";
import type { StatusIncident, StatusUpdate } from "@/components/StatusIncidentCard";

export const STATUS_HISTORY_DAYS = 30;

export type StatusComponentRow = {
  id: string;
  name: string;
  description: string | null;
  status: string;
  position: number;
  updated_at: string;
};

/**
 * Everything the status pages show for one company: active services, open
 * incidents/maintenance, those closed in the last 30 days, and their update
 * timelines (newest first). Works with the RLS client (admin page) and the
 * service-role client (public page) alike.
 */
export async function loadStatusData(client: SupabaseClient, companyId: string) {
  const since = new Date(Date.now() - STATUS_HISTORY_DAYS * 86_400_000).toISOString();

  const [{ data: components }, { data: incidents }] = await Promise.all([
    client
      .from("status_components")
      .select("id, name, description, status, position, updated_at")
      .eq("company_id", companyId)
      .is("archived_at", null)
      .order("position", { ascending: true })
      .order("created_at", { ascending: true }),
    client
      .from("status_incidents")
      .select(
        "id, kind, title, impact, status, component_ids, scheduled_start, scheduled_end, created_at, resolved_at",
      )
      .eq("company_id", companyId)
      .or(`resolved_at.is.null,resolved_at.gte.${since}`)
      .order("created_at", { ascending: false }),
  ]);

  const incidentRows = (incidents ?? []) as StatusIncident[];
  const ids = incidentRows.map((i) => i.id);
  const updates = ids.length
    ? await fetchAllRows<StatusUpdate>((from, to) =>
        client
          .from("status_incident_updates")
          .select("id, incident_id, status, message, created_at")
          .in("incident_id", ids)
          .order("created_at", { ascending: false })
          .order("id", { ascending: false })
          .range(from, to),
      )
    : [];

  const updatesByIncident = new Map<string, StatusUpdate[]>();
  for (const update of updates) {
    const list = updatesByIncident.get(update.incident_id) ?? [];
    list.push(update);
    updatesByIncident.set(update.incident_id, list);
  }

  const open = incidentRows.filter((i) => !isClosingStatus(i.status));
  return {
    components: (components ?? []) as StatusComponentRow[],
    activeIncidents: open.filter((i) => i.kind === "incident"),
    // Soonest first.
    openMaintenance: open
      .filter((i) => i.kind === "maintenance")
      .sort((a, b) => (a.scheduled_start ?? "").localeCompare(b.scheduled_start ?? "")),
    pastIncidents: incidentRows
      .filter((i) => isClosingStatus(i.status))
      .sort((a, b) => (b.resolved_at ?? "").localeCompare(a.resolved_at ?? "")),
    updatesByIncident,
  };
}
