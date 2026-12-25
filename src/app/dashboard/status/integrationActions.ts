"use server";

import { randomBytes } from "crypto";
import { revalidatePath } from "next/cache";
import { getTranslations } from "next-intl/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { sha256Hex } from "@/lib/secretHash";
import { telegram } from "@/lib/telegram";
import { getOrigin } from "@/lib/url";

const TOKEN_RE = /^\d+:[\w-]{30,}$/;
const LINK_CODE_TTL_MS = 15 * 60_000;
const MAX_KEY_NAME = 60;

// The integration tables have no RLS policies (they hold credentials), so
// after this check everything goes through the service-role client, always
// filtered by the admin's own company.
async function requireStatusAdmin() {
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
  if (profile?.role !== "company_admin" || !profile.company_id || profile.disabled) return null;

  return {
    admin: createAdminClient(),
    userId: user.id,
    companyId: profile.company_id as string,
  };
}

export async function connectTelegram(_prev: unknown, formData: FormData) {
  const t = await getTranslations("statusPage.integrations.errors");
  const ctx = await requireStatusAdmin();
  if (!ctx) return { error: t("unauthorized") };

  const token = String(formData.get("token") ?? "").trim();
  if (!TOKEN_RE.test(token)) return { error: t("invalidToken") };

  const origin = await getOrigin();
  if (!origin.startsWith("https://")) return { error: t("needsHttps") };

  let username: string;
  try {
    username = (await telegram<{ username: string }>(token, "getMe")).username;
  } catch {
    return { error: t("invalidToken") };
  }

  const { data: oldToken } = await ctx.admin.rpc("get_company_telegram_secret", {
    p_company_id: ctx.companyId,
  });

  const webhookSecret = randomBytes(32).toString("hex");
  const { error } = await ctx.admin.rpc("set_company_telegram_secret", {
    p_company_id: ctx.companyId,
    p_secret: token,
    p_bot_username: username,
    p_webhook_secret_hash: sha256Hex(webhookSecret),
  });
  if (error) return { error: t("failed") };

  try {
    await telegram(token, "setWebhook", {
      url: `${origin}/api/telegram/${ctx.companyId}`,
      secret_token: webhookSecret,
      allowed_updates: ["message", "callback_query"],
      drop_pending_updates: true,
    });
  } catch (err) {
    console.error(err instanceof Error ? err.message : err);
    revalidatePath("/dashboard/status");
    return { error: t("webhookFailed") };
  }

  if (oldToken && oldToken !== token) {
    await telegram(oldToken, "deleteWebhook").catch(() => {});
  }

  revalidatePath("/dashboard/status");
  return { success: true };
}

export async function disconnectTelegram() {
  const t = await getTranslations("statusPage.integrations.errors");
  const ctx = await requireStatusAdmin();
  if (!ctx) return { error: t("unauthorized") };

  const { data: token } = await ctx.admin.rpc("get_company_telegram_secret", {
    p_company_id: ctx.companyId,
  });
  // Best effort: the bot may already be deleted in Telegram.
  if (token) await telegram(token, "deleteWebhook").catch(() => {});

  const { error } = await ctx.admin.rpc("clear_company_telegram_secret", {
    p_company_id: ctx.companyId,
  });
  if (error) return { error: t("failed") };

  revalidatePath("/dashboard/status");
  return { success: true };
}

export async function createTelegramLink(): Promise<{ error?: string; url?: string }> {
  const t = await getTranslations("statusPage.integrations.errors");
  const ctx = await requireStatusAdmin();
  if (!ctx) return { error: t("unauthorized") };

  const { data: bot } = await ctx.admin
    .from("status_telegram_bots")
    .select("bot_username")
    .eq("company_id", ctx.companyId)
    .maybeSingle();
  if (!bot) return { error: t("failed") };

  const code = randomBytes(16).toString("hex");
  const { error } = await ctx.admin.from("status_telegram_links").upsert(
    {
      company_id: ctx.companyId,
      profile_id: ctx.userId,
      code_hash: sha256Hex(code),
      code_expires_at: new Date(Date.now() + LINK_CODE_TTL_MS).toISOString(),
    },
    { onConflict: "company_id,profile_id" },
  );
  if (error) return { error: t("failed") };

  return { url: `https://t.me/${bot.bot_username}?start=${code}` };
}

export async function unlinkTelegram(_prev: unknown, formData: FormData) {
  const t = await getTranslations("statusPage.integrations.errors");
  const ctx = await requireStatusAdmin();
  if (!ctx) return { error: t("unauthorized") };

  const { error } = await ctx.admin
    .from("status_telegram_links")
    .delete()
    .eq("id", String(formData.get("linkId") ?? ""))
    .eq("company_id", ctx.companyId);
  if (error) return { error: t("failed") };

  revalidatePath("/dashboard/status");
  return { success: true };
}

export async function createApiKey(
  _prev: unknown,
  formData: FormData,
): Promise<{ error?: string; key?: string }> {
  const t = await getTranslations("statusPage.integrations.errors");
  const ctx = await requireStatusAdmin();
  if (!ctx) return { error: t("unauthorized") };

  const name = String(formData.get("name") ?? "").trim();
  if (!name || name.length > MAX_KEY_NAME) return { error: t("keyNameRequired") };

  const key = `adsk_${randomBytes(32).toString("base64url")}`;
  const { error } = await ctx.admin.from("status_api_keys").insert({
    company_id: ctx.companyId,
    name,
    key_hash: sha256Hex(key),
    key_prefix: key.slice(0, 10),
    created_by: ctx.userId,
  });
  if (error) return { error: t("failed") };

  revalidatePath("/dashboard/status");
  return { key };
}

export async function revokeApiKey(_prev: unknown, formData: FormData) {
  const t = await getTranslations("statusPage.integrations.errors");
  const ctx = await requireStatusAdmin();
  if (!ctx) return { error: t("unauthorized") };

  const { error } = await ctx.admin
    .from("status_api_keys")
    .update({ revoked_at: new Date().toISOString() })
    .eq("id", String(formData.get("keyId") ?? ""))
    .eq("company_id", ctx.companyId);
  if (error) return { error: t("failed") };

  revalidatePath("/dashboard/status");
  return { success: true };
}
