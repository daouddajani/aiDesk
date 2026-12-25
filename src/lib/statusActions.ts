import { revalidatePath } from "next/cache";
import type { SupabaseClient } from "@supabase/supabase-js";
import { localDateStringToUtcISO } from "@/lib/timezone";
import {
  COMPONENT_STATUSES,
  INCIDENT_IMPACTS,
  INCIDENT_STATUSES,
  MAINTENANCE_STATUSES,
  isClosingStatus,
  type ComponentStatus,
  type IncidentImpact,
} from "@/lib/statusPage";

// The one place status page changes are validated and written, shared by the
// dashboard forms, the Telegram bot and the agent API. The last two run on the
// service-role client (no RLS), so every query here filters by company_id.

const MAX_TITLE = 150;
const MAX_MESSAGE = 4000;

export type StatusAction =
  | {
      type: "report_incident";
      title: string;
      impact: IncidentImpact;
      message: string;
      service_ids: string[];
      // null leaves the affected services as they are.
      service_status: ComponentStatus | null;
    }
  | {
      type: "post_update";
      incident_id: string;
      status: string;
      message: string;
      // Only applies when the status closes the incident.
      mark_operational: boolean;
    }
  | {
      type: "schedule_maintenance";
      title: string;
      message: string;
      service_ids: string[];
      start: string; // UTC ISO
      end: string;
    }
  | { type: "set_service_status"; service_ids: string[]; service_status: ComponentStatus };

export type StatusActionError =
  | "invalidType"
  | "titleRequired"
  | "messageRequired"
  | "tooLong"
  | "invalidImpact"
  | "invalidStatus"
  | "invalidWindow"
  | "servicesRequired"
  | "unknownService"
  | "incidentNotFound"
  | "failed";

type ParseResult =
  | { ok: true; action: StatusAction }
  | { ok: false; error: StatusActionError };

const fail = (error: StatusActionError) => ({ ok: false as const, error });

function isComponentStatus(value: unknown): value is ComponentStatus {
  return (COMPONENT_STATUSES as readonly unknown[]).includes(value);
}

const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");

const LOCAL_TIME_RE = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})(?::\d{2})?$/;
const OFFSET_TIME_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;

/** ISO with an offset, or (only when `timeZone` is given) that zone's wall clock. */
function toUtc(value: string, timeZone?: string) {
  const local = timeZone ? LOCAL_TIME_RE.exec(value) : null;
  if (!local && !OFFSET_TIME_RE.test(value)) return null;
  try {
    return local
      ? localDateStringToUtcISO(local[1], timeZone!, Number(local[2]), Number(local[3]))
      : new Date(value).toISOString();
  } catch {
    return null; // e.g. month 13
  }
}

/** Validates untrusted input (form, AI output, API body). Ids are checked on execute. */
export function parseStatusAction(raw: unknown, timeZone?: string): ParseResult {
  if (!raw || typeof raw !== "object") return fail("invalidType");
  const input = raw as Record<string, unknown>;

  const title = text(input.title);
  const message = text(input.message);
  if (title.length > MAX_TITLE || message.length > MAX_MESSAGE) return fail("tooLong");

  if (input.service_ids != null && !Array.isArray(input.service_ids)) return fail("unknownService");
  const service_ids = [...new Set(((input.service_ids ?? []) as unknown[]).map(String))];

  switch (input.type) {
    case "report_incident": {
      if (!title) return fail("titleRequired");
      if (!message) return fail("messageRequired");
      if (!(INCIDENT_IMPACTS as readonly unknown[]).includes(input.impact)) {
        return fail("invalidImpact");
      }
      const service_status = input.service_status || null;
      if (service_status && !isComponentStatus(service_status)) return fail("invalidStatus");
      return {
        ok: true,
        action: {
          type: "report_incident",
          title,
          impact: input.impact as IncidentImpact,
          message,
          service_ids,
          service_status: service_status as ComponentStatus | null,
        },
      };
    }
    case "post_update": {
      const status = text(input.status);
      const incident_id = text(input.incident_id);
      if (!message) return fail("messageRequired");
      if (!incident_id) return fail("incidentNotFound");
      if (!([...INCIDENT_STATUSES, ...MAINTENANCE_STATUSES] as string[]).includes(status)) {
        return fail("invalidStatus");
      }
      return {
        ok: true,
        action: {
          type: "post_update",
          incident_id,
          status,
          message,
          mark_operational: input.mark_operational === true,
        },
      };
    }
    case "schedule_maintenance": {
      if (!title) return fail("titleRequired");
      if (!message) return fail("messageRequired");
      const start = toUtc(text(input.start), timeZone);
      const end = toUtc(text(input.end), timeZone);
      if (!start || !end || end <= start) return fail("invalidWindow");
      return {
        ok: true,
        action: { type: "schedule_maintenance", title, message, service_ids, start, end },
      };
    }
    case "set_service_status":
      if (service_ids.length === 0) return fail("servicesRequired");
      if (!isComponentStatus(input.service_status)) return fail("invalidStatus");
      return {
        ok: true,
        action: { type: "set_service_status", service_ids, service_status: input.service_status },
      };
    default:
      return fail("invalidType");
  }
}

export function isStatusAllowed(kind: string, status: string) {
  const allowed: readonly string[] =
    kind === "maintenance" ? MAINTENANCE_STATUSES : INCIDENT_STATUSES;
  return allowed.includes(status);
}

/** The public page reads the same data as the dashboard, so refresh both. */
export async function revalidateStatus(client: SupabaseClient, companyId: string) {
  revalidatePath("/dashboard/status");
  const { data } = await client
    .from("companies")
    .select("status_slug")
    .eq("id", companyId)
    .single();
  if (data?.status_slug) revalidatePath(`/status/${data.status_slug}`);
}

type ExecuteResult =
  | { ok: true; incidentId: string | null }
  | { ok: false; error: StatusActionError };

export async function executeStatusAction(
  client: SupabaseClient,
  companyId: string,
  userId: string | null,
  action: StatusAction,
): Promise<ExecuteResult> {
  if ("service_ids" in action && action.service_ids.length > 0) {
    const { data } = await client
      .from("status_components")
      .select("id")
      .eq("company_id", companyId)
      .in("id", action.service_ids);
    if (data?.length !== action.service_ids.length) return fail("unknownService");
  }

  const result = await write(client, companyId, userId, action);
  if (result.ok) await revalidateStatus(client, companyId);
  return result;
}

async function setComponentsStatus(
  client: SupabaseClient,
  companyId: string,
  ids: string[],
  status: ComponentStatus,
) {
  if (ids.length === 0) return true;
  const { error } = await client
    .from("status_components")
    .update({ status, updated_at: new Date().toISOString() })
    .eq("company_id", companyId)
    .in("id", ids);
  if (error) console.error("Setting service status failed", error.message);
  return !error;
}

async function write(
  client: SupabaseClient,
  companyId: string,
  userId: string | null,
  action: StatusAction,
): Promise<ExecuteResult> {
  if (action.type === "set_service_status") {
    const ok = await setComponentsStatus(
      client,
      companyId,
      action.service_ids,
      action.service_status,
    );
    return ok ? { ok: true, incidentId: null } : fail("failed");
  }

  if (action.type === "post_update") {
    const { data: incident } = await client
      .from("status_incidents")
      .select("id, kind, status, component_ids")
      .eq("id", action.incident_id)
      .eq("company_id", companyId)
      .maybeSingle();
    if (!incident || isClosingStatus(incident.status)) return fail("incidentNotFound");
    if (!isStatusAllowed(incident.kind, action.status)) return fail("invalidStatus");

    const { data: update, error: updateError } = await client
      .from("status_incident_updates")
      .insert({
        company_id: companyId,
        incident_id: incident.id,
        status: action.status,
        message: action.message,
        created_by: userId,
      })
      .select("id")
      .single();
    if (updateError || !update) return fail("failed");

    const closing = isClosingStatus(action.status);
    const { error } = await client
      .from("status_incidents")
      .update({
        status: action.status,
        resolved_at: closing ? new Date().toISOString() : null,
      })
      .eq("id", incident.id)
      .eq("company_id", companyId);
    if (error) {
      await client
        .from("status_incident_updates")
        .delete()
        .eq("id", update.id)
        .eq("company_id", companyId);
      return fail("failed");
    }

    const componentIds = (incident.component_ids ?? []) as string[];
    if (closing && action.mark_operational) {
      await setComponentsStatus(client, companyId, componentIds, "operational");
    } else if (incident.kind === "maintenance" && action.status === "in_progress") {
      await setComponentsStatus(client, companyId, componentIds, "maintenance");
    }
    return { ok: true, incidentId: incident.id };
  }

  const isIncident = action.type === "report_incident";
  const status = isIncident ? "investigating" : "scheduled";
  const { data: incident, error } = await client
    .from("status_incidents")
    .insert({
      company_id: companyId,
      kind: isIncident ? "incident" : "maintenance",
      title: action.title,
      status,
      component_ids: action.service_ids,
      ...(isIncident
        ? { impact: action.impact }
        : { scheduled_start: action.start, scheduled_end: action.end }),
    })
    .select("id")
    .single();
  if (error || !incident) return fail("failed");

  const { error: updateError } = await client.from("status_incident_updates").insert({
    company_id: companyId,
    incident_id: incident.id,
    status,
    message: action.message,
    created_by: userId,
  });
  if (updateError) {
    // Don't leave a public incident with no message behind.
    await client
      .from("status_incidents")
      .delete()
      .eq("id", incident.id)
      .eq("company_id", companyId);
    return fail("failed");
  }

  if (isIncident && action.service_status) {
    await setComponentsStatus(client, companyId, action.service_ids, action.service_status);
  }
  return { ok: true, incidentId: incident.id };
}
