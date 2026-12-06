"use server";

import { revalidatePath } from "next/cache";
import { getTranslations } from "next-intl/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  BADGE_COLORS,
  BADGE_KINDS,
  DEFAULT_MONTHLY_MIN_TICKETS,
  awardMilestoneBadges,
  type BadgeKind,
} from "@/lib/badges";

const MAX_NAME_LENGTH = 60;
const MAX_DESCRIPTION_LENGTH = 200;
const MAX_EMOJI_LENGTH = 16;
const MAX_THRESHOLD = 1_000_000;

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

  return { supabase, userId: user.id, companyId: profile.company_id };
}

export async function createBadge(_prevState: unknown, formData: FormData) {
  const t = await getTranslations("badgesPage.errors");
  const ctx = await requireCompanyAdmin();
  if (!ctx) return { error: t("unauthorized") };

  const name = String(formData.get("name") ?? "").trim();
  const description = String(formData.get("description") ?? "").trim();
  const emoji = String(formData.get("emoji") ?? "").trim();
  const color = String(formData.get("color") ?? "");
  const kind = String(formData.get("kind") ?? "") as BadgeKind;
  const thresholdRaw = String(formData.get("threshold") ?? "").trim();

  if (!name) return { error: t("nameRequired") };
  if (name.length > MAX_NAME_LENGTH) return { error: t("nameTooLong") };
  if (description.length > MAX_DESCRIPTION_LENGTH) {
    return { error: t("descriptionTooLong") };
  }
  if (!emoji || emoji.length > MAX_EMOJI_LENGTH) return { error: t("emojiRequired") };
  if (!(color in BADGE_COLORS)) return { error: t("invalidColor") };
  if (!BADGE_KINDS.includes(kind)) return { error: t("invalidKind") };

  let threshold: number | null = null;
  if (kind === "closed_milestone" || kind === "fastest_responder" || kind === "quickest_closer") {
    const parsed = thresholdRaw
      ? Number(thresholdRaw)
      : kind === "closed_milestone"
        ? NaN
        : DEFAULT_MONTHLY_MIN_TICKETS;
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > MAX_THRESHOLD) {
      return { error: t("invalidThreshold") };
    }
    threshold = parsed;
  }

  const { error } = await ctx.supabase.from("badges").insert({
    company_id: ctx.companyId,
    name,
    description: description || null,
    emoji,
    color,
    kind,
    threshold,
  });
  if (error) return { error: t("failed") };

  // A new milestone is awarded straight away to everyone already past it.
  if (kind === "closed_milestone") {
    try {
      const adminClient = createAdminClient();
      const { data: agents } = await adminClient
        .from("profiles")
        .select("id")
        .eq("company_id", ctx.companyId)
        .eq("disabled", false);
      for (const agent of agents ?? []) {
        await awardMilestoneBadges(adminClient, ctx.companyId, agent.id);
      }
    } catch (err) {
      console.error("Retroactive milestone award failed", err);
    }
  }

  revalidatePath("/dashboard/badges");
  return { success: true };
}

export async function archiveBadge(_prevState: unknown, formData: FormData) {
  const t = await getTranslations("badgesPage.errors");
  const ctx = await requireCompanyAdmin();
  if (!ctx) return { error: t("unauthorized") };

  const badgeId = String(formData.get("badgeId") ?? "");
  if (!badgeId) return { error: t("badgeMissing") };

  // Soft delete: agents keep badges they already earned.
  const { error } = await ctx.supabase
    .from("badges")
    .update({ archived_at: new Date().toISOString() })
    .eq("id", badgeId)
    .eq("company_id", ctx.companyId);
  if (error) return { error: t("failed") };

  revalidatePath("/dashboard/badges");
  return { success: true };
}

export async function awardMonthlyBadge(_prevState: unknown, formData: FormData) {
  const t = await getTranslations("badgesPage.errors");
  const ctx = await requireCompanyAdmin();
  if (!ctx) return { error: t("unauthorized") };

  const badgeId = String(formData.get("badgeId") ?? "");
  const agentId = String(formData.get("agentId") ?? "");
  const month = String(formData.get("month") ?? "");

  if (!badgeId) return { error: t("badgeMissing") };
  if (!agentId) return { error: t("agentMissing") };
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return { error: t("invalidMonth") };

  const [{ data: badge }, { data: agent }] = await Promise.all([
    ctx.supabase
      .from("badges")
      .select("id, kind")
      .eq("id", badgeId)
      .eq("company_id", ctx.companyId)
      .is("archived_at", null)
      .single(),
    ctx.supabase
      .from("profiles")
      .select("id")
      .eq("id", agentId)
      .eq("company_id", ctx.companyId)
      .single(),
  ]);
  if (badge?.kind !== "manual_monthly") return { error: t("badgeMissing") };
  if (!agent) return { error: t("agentMissing") };

  const { error } = await ctx.supabase.from("agent_badges").insert({
    company_id: ctx.companyId,
    badge_id: badgeId,
    agent_id: agentId,
    period_month: `${month}-01`,
    awarded_by: ctx.userId,
  });
  if (error) {
    // 23505 = the (badge_id, period_month) unique index: month already taken.
    return { error: error.code === "23505" ? t("monthTaken") : t("failed") };
  }

  revalidatePath("/dashboard/badges");
  return { success: true };
}

export async function removeBadgeAward(_prevState: unknown, formData: FormData) {
  const t = await getTranslations("badgesPage.errors");
  const ctx = await requireCompanyAdmin();
  if (!ctx) return { error: t("unauthorized") };

  const awardId = String(formData.get("awardId") ?? "");
  if (!awardId) return { error: t("failed") };

  const { error } = await ctx.supabase
    .from("agent_badges")
    .delete()
    .eq("id", awardId)
    .eq("company_id", ctx.companyId);
  if (error) return { error: t("failed") };

  revalidatePath("/dashboard/badges");
  return { success: true };
}
