import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { checkRateLimit } from "@/lib/rateLimit";
import { sha256Hex } from "@/lib/secretHash";
import { loadStatusData } from "@/lib/statusPageData";
import {
  executeStatusAction,
  parseStatusAction,
  type StatusActionError,
} from "@/lib/statusActions";

// Status page API for external agents and monitoring tools. Authorized by a
// per-company key created on /dashboard/status; changes publish immediately.

const ERRORS: Record<StatusActionError, { status: number; message: string }> = {
  invalidType: {
    status: 400,
    message:
      "Body must be a JSON object whose type is report_incident, post_update, schedule_maintenance or set_service_status.",
  },
  titleRequired: { status: 400, message: "title is required." },
  messageRequired: { status: 400, message: "message is required." },
  tooLong: { status: 400, message: "title (max 150) or message (max 4000) is too long." },
  invalidImpact: { status: 400, message: "impact must be minor, major or critical." },
  invalidStatus: {
    status: 400,
    message:
      "Invalid status. service_status: operational, degraded, partial_outage, major_outage, maintenance. Incident status: investigating, identified, monitoring, resolved. Maintenance status: scheduled, in_progress, completed.",
  },
  invalidWindow: {
    status: 400,
    message:
      "start and end must be ISO 8601 times with an offset (e.g. 2027-01-15T22:00:00Z), with end after start.",
  },
  servicesRequired: { status: 400, message: "service_ids must list at least one service." },
  unknownService: { status: 404, message: "service_ids contains an unknown service id." },
  incidentNotFound: { status: 404, message: "No open incident or maintenance has that incident_id." },
  failed: { status: 500, message: "The change could not be saved." },
};

const error = (status: number, message: string) =>
  NextResponse.json({ error: message }, { status });

async function authorize(request: Request) {
  const key = /^Bearer (adsk_\S+)$/.exec(request.headers.get("authorization") ?? "")?.[1];
  if (!key) return error(401, "Missing or invalid API key.");

  const admin = createAdminClient();
  const { data: row } = await admin
    .from("status_api_keys")
    .select("id, company_id")
    .eq("key_hash", sha256Hex(key))
    .is("revoked_at", null)
    .maybeSingle();
  if (!row) return error(401, "Missing or invalid API key.");
  if (!(await checkRateLimit(`status-api:${row.id}`, 60, 60))) {
    return error(429, "Too many requests. Try again in a minute.");
  }

  const { data: company } = await admin
    .from("companies")
    .select("status_page_enabled")
    .eq("id", row.company_id)
    .single();
  if (!company?.status_page_enabled) return error(403, "The status page is turned off.");

  await admin
    .from("status_api_keys")
    .update({ last_used_at: new Date().toISOString() })
    .eq("id", row.id);
  return { admin, companyId: row.company_id as string };
}

export async function GET(request: Request) {
  const auth = await authorize(request);
  if (auth instanceof NextResponse) return auth;

  const data = await loadStatusData(auth.admin, auth.companyId);
  return NextResponse.json({
    services: data.components.map(({ id, name, description, status }) => ({
      id,
      name,
      description,
      status,
    })),
    open_items: [...data.activeIncidents, ...data.openMaintenance].map((i) => ({
      id: i.id,
      kind: i.kind,
      title: i.title,
      impact: i.impact,
      status: i.status,
      service_ids: i.component_ids ?? [],
      start: i.scheduled_start,
      end: i.scheduled_end,
      created_at: i.created_at,
      last_message: data.updatesByIncident.get(i.id)?.[0]?.message ?? null,
    })),
  });
}

export async function POST(request: Request) {
  const auth = await authorize(request);
  if (auth instanceof NextResponse) return auth;

  const parsed = parseStatusAction(await request.json().catch(() => null));
  const result = parsed.ok
    ? await executeStatusAction(auth.admin, auth.companyId, null, parsed.action)
    : parsed;
  if (!result.ok) {
    const { status, message } = ERRORS[result.error];
    return error(status, message);
  }
  return NextResponse.json({ ok: true, incident_id: result.incidentId }, { status: 201 });
}
