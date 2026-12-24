"use server";

import { revalidatePath } from "next/cache";
import { getTranslations } from "next-intl/server";
import { createClient } from "@/lib/supabase/server";
import { getCompanyTimezone } from "@/lib/companyTimezone";
import { localDateStringToUtcISO } from "@/lib/timezone";
import {
  COMPONENT_STATUSES,
  INCIDENT_IMPACTS,
  INCIDENT_STATUSES,
  MAINTENANCE_STATUSES,
  isClosingStatus,
  type ComponentStatus,
} from "@/lib/statusPage";

const MAX_NAME = 80;
const MAX_DESCRIPTION = 200;
const MAX_TITLE = 150;
const MAX_MESSAGE = 4000;

async function requireCompanyAdmin() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;

  const { data: profile } = await supabase
    .from("profiles")
    .select("role, company_id, disabled")
    .eq("id", user.id)
    .single();

  if (profile?.role !== "company_admin" || !profile.company_id || profile.disabled) {
    return null;
  }

  return { supabase, userId: user.id, companyId: profile.company_id as string };
}

type Ctx = NonNullable<Awaited<ReturnType<typeof requireCompanyAdmin>>>;

// The public page reads the same data, so refresh both.
async function revalidateStatus(ctx: Ctx) {
  revalidatePath("/dashboard/status");
  const { data } = await ctx.supabase
    .from("companies")
    .select("status_slug")
    .eq("id", ctx.companyId)
    .single();
  if (data?.status_slug) revalidatePath(`/status/${data.status_slug}`);
}

function isComponentStatus(value: string): value is ComponentStatus {
  return (COMPONENT_STATUSES as readonly string[]).includes(value);
}

/** Affected-service ids from checkboxes, kept only if they belong to the company. */
async function readComponentIds(ctx: Ctx, formData: FormData) {
  const ids = formData.getAll("componentIds").map(String).filter(Boolean);
  if (ids.length === 0) return [];
  const { data } = await ctx.supabase
    .from("status_components")
    .select("id")
    .eq("company_id", ctx.companyId)
    .in("id", ids);
  return (data ?? []).map((c) => c.id as string);
}

async function setComponentsStatus(ctx: Ctx, ids: string[], status: ComponentStatus) {
  if (ids.length === 0) return;
  await ctx.supabase
    .from("status_components")
    .update({ status, updated_at: new Date().toISOString() })
    .eq("company_id", ctx.companyId)
    .in("id", ids);
}

// ── Services ────────────────────────────────────────────────────────────────

export async function addComponent(_prev: unknown, formData: FormData) {
  const t = await getTranslations("statusPage.errors");
  const ctx = await requireCompanyAdmin();
  if (!ctx) return { error: t("unauthorized") };

  const name = String(formData.get("name") ?? "").trim();
  const description = String(formData.get("description") ?? "").trim();
  if (!name) return { error: t("nameRequired") };
  if (name.length > MAX_NAME || description.length > MAX_DESCRIPTION) {
    return { error: t("tooLong") };
  }

  const { data: last } = await ctx.supabase
    .from("status_components")
    .select("position")
    .eq("company_id", ctx.companyId)
    .is("archived_at", null)
    .order("position", { ascending: false })
    .limit(1)
    .maybeSingle();

  const { error } = await ctx.supabase.from("status_components").insert({
    company_id: ctx.companyId,
    name,
    description: description || null,
    position: (last?.position ?? -1) + 1,
  });
  if (error) return { error: t("failed") };

  await revalidateStatus(ctx);
  return { success: true };
}

export async function updateComponentStatus(_prev: unknown, formData: FormData) {
  const t = await getTranslations("statusPage.errors");
  const ctx = await requireCompanyAdmin();
  if (!ctx) return { error: t("unauthorized") };

  const componentId = String(formData.get("componentId") ?? "");
  const status = String(formData.get("status") ?? "");
  if (!componentId || !isComponentStatus(status)) return { error: t("failed") };

  await setComponentsStatus(ctx, [componentId], status);
  await revalidateStatus(ctx);
  return { success: true };
}

export async function renameComponent(_prev: unknown, formData: FormData) {
  const t = await getTranslations("statusPage.errors");
  const ctx = await requireCompanyAdmin();
  if (!ctx) return { error: t("unauthorized") };

  const componentId = String(formData.get("componentId") ?? "");
  const name = String(formData.get("name") ?? "").trim();
  if (!componentId) return { error: t("failed") };
  if (!name) return { error: t("nameRequired") };
  if (name.length > MAX_NAME) return { error: t("tooLong") };

  const { error } = await ctx.supabase
    .from("status_components")
    .update({ name })
    .eq("id", componentId)
    .eq("company_id", ctx.companyId);
  if (error) return { error: t("failed") };

  await revalidateStatus(ctx);
  return { success: true };
}

export async function moveComponent(_prev: unknown, formData: FormData) {
  const t = await getTranslations("statusPage.errors");
  const ctx = await requireCompanyAdmin();
  if (!ctx) return { error: t("unauthorized") };

  const componentId = String(formData.get("componentId") ?? "");
  const direction = String(formData.get("direction") ?? "");

  const { data: rows } = await ctx.supabase
    .from("status_components")
    .select("id, position")
    .eq("company_id", ctx.companyId)
    .is("archived_at", null)
    .order("position", { ascending: true })
    .order("created_at", { ascending: true });
  const list = rows ?? [];
  const index = list.findIndex((r) => r.id === componentId);
  const swapWith = direction === "up" ? index - 1 : index + 1;
  if (index < 0 || swapWith < 0 || swapWith >= list.length) return { success: true };

  // Renumber the whole list so duplicate positions can't make a swap a no-op.
  const reordered = [...list];
  [reordered[index], reordered[swapWith]] = [reordered[swapWith], reordered[index]];
  await Promise.all(
    reordered.map((row, position) =>
      ctx.supabase
        .from("status_components")
        .update({ position })
        .eq("id", row.id)
        .eq("company_id", ctx.companyId),
    ),
  );

  await revalidateStatus(ctx);
  return { success: true };
}

export async function archiveComponent(_prev: unknown, formData: FormData) {
  const t = await getTranslations("statusPage.errors");
  const ctx = await requireCompanyAdmin();
  if (!ctx) return { error: t("unauthorized") };

  const componentId = String(formData.get("componentId") ?? "");
  if (!componentId) return { error: t("failed") };

  const { error } = await ctx.supabase
    .from("status_components")
    .update({ archived_at: new Date().toISOString() })
    .eq("id", componentId)
    .eq("company_id", ctx.companyId);
  if (error) return { error: t("failed") };

  await revalidateStatus(ctx);
  return { success: true };
}

// ── Incidents & maintenance ─────────────────────────────────────────────────

export async function reportIncident(_prev: unknown, formData: FormData) {
  const t = await getTranslations("statusPage.errors");
  const ctx = await requireCompanyAdmin();
  if (!ctx) return { error: t("unauthorized") };

  const title = String(formData.get("title") ?? "").trim();
  const impact = String(formData.get("impact") ?? "");
  const message = String(formData.get("message") ?? "").trim();
  const setStatus = String(formData.get("setStatus") ?? "");

  if (!title) return { error: t("titleRequired") };
  if (!message) return { error: t("messageRequired") };
  if (title.length > MAX_TITLE || message.length > MAX_MESSAGE) return { error: t("tooLong") };
  if (!(INCIDENT_IMPACTS as readonly string[]).includes(impact)) return { error: t("failed") };
  if (setStatus && !isComponentStatus(setStatus)) return { error: t("failed") };

  const componentIds = await readComponentIds(ctx, formData);

  const { data: incident, error } = await ctx.supabase
    .from("status_incidents")
    .insert({
      company_id: ctx.companyId,
      kind: "incident",
      title,
      impact,
      status: "investigating",
      component_ids: componentIds,
    })
    .select("id")
    .single();
  if (error || !incident) return { error: t("failed") };

  await ctx.supabase.from("status_incident_updates").insert({
    company_id: ctx.companyId,
    incident_id: incident.id,
    status: "investigating",
    message,
    created_by: ctx.userId,
  });

  if (setStatus && isComponentStatus(setStatus)) {
    await setComponentsStatus(ctx, componentIds, setStatus);
  }

  await revalidateStatus(ctx);
  return { success: true };
}

/** `2026-12-25T14:30` (datetime-local, company wall clock) → UTC ISO. */
function localDateTimeToUtc(value: string, timeZone: string) {
  const match = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})$/.exec(value);
  if (!match) return null;
  return localDateStringToUtcISO(match[1], timeZone, Number(match[2]), Number(match[3]));
}

export async function scheduleMaintenance(_prev: unknown, formData: FormData) {
  const t = await getTranslations("statusPage.errors");
  const ctx = await requireCompanyAdmin();
  if (!ctx) return { error: t("unauthorized") };

  const title = String(formData.get("title") ?? "").trim();
  const message = String(formData.get("message") ?? "").trim();
  if (!title) return { error: t("titleRequired") };
  if (!message) return { error: t("messageRequired") };
  if (title.length > MAX_TITLE || message.length > MAX_MESSAGE) return { error: t("tooLong") };

  const timezone = await getCompanyTimezone(ctx.supabase, ctx.companyId);
  const start = localDateTimeToUtc(String(formData.get("start") ?? ""), timezone);
  const end = localDateTimeToUtc(String(formData.get("end") ?? ""), timezone);
  if (!start || !end || end <= start) return { error: t("invalidWindow") };

  const componentIds = await readComponentIds(ctx, formData);

  const { data: incident, error } = await ctx.supabase
    .from("status_incidents")
    .insert({
      company_id: ctx.companyId,
      kind: "maintenance",
      title,
      status: "scheduled",
      component_ids: componentIds,
      scheduled_start: start,
      scheduled_end: end,
    })
    .select("id")
    .single();
  if (error || !incident) return { error: t("failed") };

  await ctx.supabase.from("status_incident_updates").insert({
    company_id: ctx.companyId,
    incident_id: incident.id,
    status: "scheduled",
    message,
    created_by: ctx.userId,
  });

  await revalidateStatus(ctx);
  return { success: true };
}

export async function postIncidentUpdate(_prev: unknown, formData: FormData) {
  const t = await getTranslations("statusPage.errors");
  const ctx = await requireCompanyAdmin();
  if (!ctx) return { error: t("unauthorized") };

  const incidentId = String(formData.get("incidentId") ?? "");
  const status = String(formData.get("status") ?? "");
  const message = String(formData.get("message") ?? "").trim();
  const markOperational = formData.get("markOperational") === "on";

  if (!message) return { error: t("messageRequired") };
  if (message.length > MAX_MESSAGE) return { error: t("tooLong") };

  const { data: incident } = await ctx.supabase
    .from("status_incidents")
    .select("id, kind, component_ids")
    .eq("id", incidentId)
    .eq("company_id", ctx.companyId)
    .single();
  if (!incident) return { error: t("failed") };

  const allowed: readonly string[] =
    incident.kind === "maintenance" ? MAINTENANCE_STATUSES : INCIDENT_STATUSES;
  if (!allowed.includes(status)) return { error: t("failed") };

  const closing = isClosingStatus(status);
  const { error } = await ctx.supabase
    .from("status_incidents")
    .update({ status, resolved_at: closing ? new Date().toISOString() : null })
    .eq("id", incident.id)
    .eq("company_id", ctx.companyId);
  if (error) return { error: t("failed") };

  await ctx.supabase.from("status_incident_updates").insert({
    company_id: ctx.companyId,
    incident_id: incident.id,
    status,
    message,
    created_by: ctx.userId,
  });

  const componentIds = (incident.component_ids ?? []) as string[];
  if (closing && markOperational) {
    await setComponentsStatus(ctx, componentIds, "operational");
  } else if (incident.kind === "maintenance" && status === "in_progress") {
    await setComponentsStatus(ctx, componentIds, "maintenance");
  }

  await revalidateStatus(ctx);
  return { success: true };
}

export async function deleteIncident(_prev: unknown, formData: FormData) {
  const t = await getTranslations("statusPage.errors");
  const ctx = await requireCompanyAdmin();
  if (!ctx) return { error: t("unauthorized") };

  const incidentId = String(formData.get("incidentId") ?? "");
  const { error } = await ctx.supabase
    .from("status_incidents")
    .delete()
    .eq("id", incidentId)
    .eq("company_id", ctx.companyId);
  if (error) return { error: t("failed") };

  await revalidateStatus(ctx);
  return { success: true };
}
