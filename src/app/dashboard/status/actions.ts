"use server";

import { getTranslations } from "next-intl/server";
import { createClient } from "@/lib/supabase/server";
import { getCompanyTimezone } from "@/lib/companyTimezone";
import { executeStatusAction, parseStatusAction, revalidateStatus } from "@/lib/statusActions";

const MAX_NAME = 80;
const MAX_DESCRIPTION = 200;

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

/** Runs a change through the logic shared with the Telegram bot and the API. */
async function runStatusAction(ctx: Ctx, raw: Record<string, unknown>, timeZone?: string) {
  const parsed = parseStatusAction(raw, timeZone);
  const result = parsed.ok
    ? await executeStatusAction(ctx.supabase, ctx.companyId, ctx.userId, parsed.action)
    : parsed;
  if (result.ok) return { success: true };

  const t = await getTranslations("statusPage.errors");
  switch (result.error) {
    case "titleRequired":
    case "messageRequired":
    case "tooLong":
    case "invalidWindow":
      return { error: t(result.error) };
    default:
      return { error: t("failed") };
  }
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

  await revalidateStatus(ctx.supabase, ctx.companyId);
  return { success: true };
}

export async function updateComponentStatus(_prev: unknown, formData: FormData) {
  const ctx = await requireCompanyAdmin();
  if (!ctx) return { error: (await getTranslations("statusPage.errors"))("unauthorized") };

  return runStatusAction(ctx, {
    type: "set_service_status",
    service_ids: [String(formData.get("componentId") ?? "")],
    service_status: formData.get("status"),
  });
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

  await revalidateStatus(ctx.supabase, ctx.companyId);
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

  await revalidateStatus(ctx.supabase, ctx.companyId);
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

  await revalidateStatus(ctx.supabase, ctx.companyId);
  return { success: true };
}

// ── Incidents & maintenance ─────────────────────────────────────────────────

export async function reportIncident(_prev: unknown, formData: FormData) {
  const ctx = await requireCompanyAdmin();
  if (!ctx) return { error: (await getTranslations("statusPage.errors"))("unauthorized") };

  return runStatusAction(ctx, {
    type: "report_incident",
    title: formData.get("title"),
    impact: formData.get("impact"),
    message: formData.get("message"),
    service_ids: formData.getAll("componentIds"),
    service_status: formData.get("setStatus"),
  });
}

export async function scheduleMaintenance(_prev: unknown, formData: FormData) {
  const ctx = await requireCompanyAdmin();
  if (!ctx) return { error: (await getTranslations("statusPage.errors"))("unauthorized") };

  // datetime-local inputs hold the company's wall clock.
  const timezone = await getCompanyTimezone(ctx.supabase, ctx.companyId);
  return runStatusAction(
    ctx,
    {
      type: "schedule_maintenance",
      title: formData.get("title"),
      message: formData.get("message"),
      service_ids: formData.getAll("componentIds"),
      start: formData.get("start"),
      end: formData.get("end"),
    },
    timezone,
  );
}

export async function postIncidentUpdate(_prev: unknown, formData: FormData) {
  const ctx = await requireCompanyAdmin();
  if (!ctx) return { error: (await getTranslations("statusPage.errors"))("unauthorized") };

  return runStatusAction(ctx, {
    type: "post_update",
    incident_id: formData.get("incidentId"),
    status: formData.get("status"),
    message: formData.get("message"),
    mark_operational: formData.get("markOperational") === "on",
  });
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

  await revalidateStatus(ctx.supabase, ctx.companyId);
  return { success: true };
}
