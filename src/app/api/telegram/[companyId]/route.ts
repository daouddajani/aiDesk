import { NextResponse } from "next/server";
import { createTranslator } from "next-intl";
import type { SupabaseClient } from "@supabase/supabase-js";
import en from "../../../../../messages/en.json";
import ar from "../../../../../messages/ar.json";
import { createAdminClient } from "@/lib/supabase/admin";
import { checkRateLimit } from "@/lib/rateLimit";
import { getAIProviderForCompany } from "@/lib/ai";
import type { StatusDraftContext } from "@/lib/ai/statusPrompt";
import { formatDateTime } from "@/lib/formatDate";
import { matchesHash, sha256Hex } from "@/lib/secretHash";
import { isClosingStatus } from "@/lib/statusPage";
import { loadStatusData } from "@/lib/statusPageData";
import {
  executeStatusAction,
  isStatusAllowed,
  parseStatusAction,
  type StatusAction,
} from "@/lib/statusActions";
import { telegram, type TelegramMessage, type TelegramUpdate } from "@/lib/telegram";

export const maxDuration = 60;

const UUID_RE = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const DRAFT_TTL_MS = 30 * 60_000;
const MAX_INPUT = 3000;
// Telegram allows 4096; leave room for the "Published" line added afterwards.
const MAX_PREVIEW = 3800;

type T = (key: string, values?: Record<string, string>) => string;
type Company = { timezone: string; status_slug: string | null };
type Ctx = {
  admin: SupabaseClient;
  companyId: string;
  profileId: string;
  company: Company;
  token: string;
  chatId: number;
  t: T;
  origin: string;
};

// Keys are dynamic here, so the typed-key signature is narrowed to strings.
function translatorFor(languageCode?: string): T {
  const arabic = languageCode?.startsWith("ar");
  return createTranslator({
    locale: arabic ? "ar" : "en",
    messages: arabic ? ar : en,
  }) as unknown as T;
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ companyId: string }> },
) {
  const { companyId } = await params;
  const unauthorized = NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const secret = request.headers.get("x-telegram-bot-api-secret-token");
  if (!secret || !UUID_RE.test(companyId)) return unauthorized;

  const admin = createAdminClient();
  const { data: bot } = await admin
    .from("status_telegram_bots")
    .select("webhook_secret_hash")
    .eq("company_id", companyId)
    .maybeSingle();
  if (!bot || !matchesHash(secret, bot.webhook_secret_hash)) return unauthorized;

  // Always 200 from here on: any other status makes Telegram resend the update.
  try {
    await handleUpdate(admin, companyId, await request.json(), new URL(request.url).origin);
  } catch (err) {
    console.error("Telegram update failed", err instanceof Error ? err.message : err);
  }
  return NextResponse.json({ ok: true });
}

async function handleUpdate(
  admin: SupabaseClient,
  companyId: string,
  update: TelegramUpdate,
  origin: string,
) {
  const callback = update.callback_query;
  const message = callback?.message ?? update.message;
  const from = callback?.from ?? update.message?.from;
  if (!message || !from || message.chat.type !== "private") return;

  const { data: token } = await admin.rpc("get_company_telegram_secret", {
    p_company_id: companyId,
  });
  if (!token) return;

  const t = translatorFor(from.language_code);
  const chatId = message.chat.id;
  const say = (key: string) =>
    telegram(token, "sendMessage", { chat_id: chatId, text: t(`statusBot.${key}`) });

  if (!(await checkRateLimit(`telegram:${companyId}:${from.id}`, 20, 60))) return;

  const code = !callback && /^\/start (\S+)$/.exec(message.text ?? "")?.[1];
  if (code) {
    await say((await linkAccount(admin, companyId, from.id, code)) ? "linked" : "linkInvalid");
    return;
  }

  // Rechecked on every update, so a demoted or disabled admin loses access at once.
  const { data: link } = await admin
    .from("status_telegram_links")
    .select("profile_id")
    .eq("company_id", companyId)
    .eq("telegram_user_id", from.id)
    .maybeSingle();
  if (!link || !(await isActiveAdmin(admin, companyId, link.profile_id))) {
    // Say why, or a new admin who hasn't linked yet just sees a dead bot.
    if (!callback) await say("notLinked");
    return;
  }

  const { data: company } = await admin
    .from("companies")
    .select("timezone, status_page_enabled, status_slug")
    .eq("id", companyId)
    .single();
  if (!company?.status_page_enabled) {
    if (callback) await telegram(token, "answerCallbackQuery", { callback_query_id: callback.id });
    await say("pageDisabled");
    return;
  }

  const ctx: Ctx = {
    admin,
    companyId,
    profileId: link.profile_id,
    company: { timezone: company.timezone || "UTC", status_slug: company.status_slug },
    token,
    chatId,
    t,
    origin,
  };

  if (callback) {
    await handleButton(ctx, callback.id, callback.data ?? "", message);
  } else if (!message.text) {
    await say("textOnly");
  } else if (message.text.startsWith("/")) {
    await say("help");
  } else if (message.text.length > MAX_INPUT) {
    await say("tooLong");
  } else {
    await handleText(ctx, message.text);
  }
}

async function isActiveAdmin(admin: SupabaseClient, companyId: string, profileId: string) {
  const { data } = await admin
    .from("profiles")
    .select("role, company_id, disabled")
    .eq("id", profileId)
    .maybeSingle();
  return data?.role === "company_admin" && data.company_id === companyId && !data.disabled;
}

async function linkAccount(
  admin: SupabaseClient,
  companyId: string,
  telegramUserId: number,
  code: string,
) {
  // Clearing the code in the same conditional update makes it single use.
  const { data: link } = await admin
    .from("status_telegram_links")
    .update({ code_hash: null, code_expires_at: null })
    .eq("company_id", companyId)
    .eq("code_hash", sha256Hex(code))
    .gt("code_expires_at", new Date().toISOString())
    .select("id, profile_id")
    .maybeSingle();
  if (!link || !(await isActiveAdmin(admin, companyId, link.profile_id))) return false;

  // One Telegram account acts as one admin: the newest link wins.
  await admin
    .from("status_telegram_links")
    .update({ telegram_user_id: null })
    .eq("company_id", companyId)
    .eq("telegram_user_id", telegramUserId);
  const { error } = await admin
    .from("status_telegram_links")
    .update({ telegram_user_id: telegramUserId })
    .eq("id", link.id);
  return !error;
}

async function handleText(ctx: Ctx, text: string) {
  const { admin, companyId, profileId, company, token, chatId, t } = ctx;
  const say = (key: string) =>
    telegram(token, "sendMessage", { chat_id: chatId, text: t(`statusBot.${key}`) });

  const provider = await getAIProviderForCompany(admin, companyId);
  if (!provider) {
    await say("aiOff");
    return;
  }

  // Cosmetic, so its failure is ignored.
  await telegram(token, "sendChatAction", { chat_id: chatId, action: "typing" }).catch(() => {});

  const [status, { data: previous }] = await Promise.all([
    loadStatusData(admin, companyId),
    admin
      .from("status_telegram_drafts")
      .select("source_message, action, question")
      .eq("company_id", companyId)
      .eq("profile_id", profileId)
      .is("consumed_at", null)
      .gt("created_at", new Date(Date.now() - DRAFT_TTL_MS).toISOString())
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
  ]);

  const context: StatusDraftContext = {
    timezone: company.timezone,
    services: status.components.map(({ id, name, status }) => ({ id, name, status })),
    openItems: [...status.activeIncidents, ...status.openMaintenance].map((i) => ({
      id: i.id,
      kind: i.kind,
      title: i.title,
      status: i.status,
      service_ids: i.component_ids ?? [],
      start: i.scheduled_start,
      end: i.scheduled_end,
    })),
    previous: previous && {
      message: previous.source_message,
      draft: previous.action,
      question: previous.question,
    },
  };

  let raw: unknown;
  try {
    raw = await provider.draftStatusUpdate(text, context);
  } catch (err) {
    console.error("Status draft failed", err instanceof Error ? err.message : err);
    await say("aiFailed");
    return;
  }

  const question = (raw as { question?: unknown } | null)?.question;
  let action: StatusAction | null = null;
  let reply: string;
  if (typeof question === "string" && question.trim()) {
    reply = question.trim().slice(0, 1000);
  } else {
    const parsed = parseStatusAction(raw, company.timezone);
    if (!parsed.ok || !refersToKnownItems(parsed.action, context)) {
      await say("notUnderstood");
      return;
    }
    action = parsed.action;
    reply = preview(action, context, t);
    if (reply.length > MAX_PREVIEW) {
      await say("tooLong");
      return;
    }
  }

  // The new reply replaces whatever was still open, so old buttons stop working.
  await admin
    .from("status_telegram_drafts")
    .update({ consumed_at: new Date().toISOString() })
    .eq("company_id", companyId)
    .eq("profile_id", profileId)
    .is("consumed_at", null);
  const { data: draft, error } = await admin
    .from("status_telegram_drafts")
    .insert({
      company_id: companyId,
      profile_id: profileId,
      source_message: [previous?.source_message, text].filter(Boolean).join("\n").slice(-4000),
      action,
      question: action ? null : reply,
    })
    .select("id")
    .single();
  if (error || !draft) {
    await say("failed");
    return;
  }

  await telegram(token, "sendMessage", {
    chat_id: chatId,
    text: reply,
    ...(action && {
      reply_markup: {
        inline_keyboard: [
          [
            { text: t("statusBot.publish"), callback_data: `p:${draft.id}` },
            { text: t("statusBot.cancel"), callback_data: `c:${draft.id}` },
          ],
        ],
      },
    }),
  });
}

/** The model must only reference ids it was given, with a status that fits. */
function refersToKnownItems(action: StatusAction, context: StatusDraftContext) {
  if (action.type === "post_update") {
    const item = context.openItems.find((i) => i.id === action.incident_id);
    return Boolean(item && isStatusAllowed(item.kind, action.status));
  }
  const known = new Set(context.services.map((s) => s.id));
  return action.service_ids.every((id) => known.has(id));
}

/** Plain text showing everything that Publish will change. */
function preview(action: StatusAction, context: StatusDraftContext, t: T) {
  const nameById = new Map(context.services.map((s) => [s.id, s.name]));
  const names = (ids: string[]) =>
    ids.flatMap((id) => nameById.get(id) ?? []).join(", ");
  const serviceLine = (ids: string[], status: string | null) => {
    const services = names(ids);
    if (!services) return null;
    return status
      ? `${services} → ${t(`statusPublic.componentStatus.${status}`)}`
      : t("statusPublic.affects", { services });
  };

  let lines: (string | null)[];
  switch (action.type) {
    case "report_incident":
      lines = [
        `${t("statusBot.newIncident")}: ${action.title}`,
        `${t("statusPage.incident.impact")}: ${t(`statusPublic.impact.${action.impact}`)}`,
        serviceLine(action.service_ids, action.service_status),
        "",
        action.message,
      ];
      break;
    case "schedule_maintenance":
      lines = [
        `${t("statusBot.newMaintenance")}: ${action.title}`,
        `${formatDateTime(action.start, context.timezone)} – ${formatDateTime(action.end, context.timezone)} (${context.timezone})`,
        serviceLine(action.service_ids, null),
        "",
        action.message,
      ];
      break;
    case "post_update": {
      const item = context.openItems.find((i) => i.id === action.incident_id)!;
      const serviceStatus =
        isClosingStatus(action.status) && action.mark_operational
          ? "operational"
          : item.kind === "maintenance" && action.status === "in_progress"
            ? "maintenance"
            : null;
      lines = [
        `${t("statusBot.updateTo")}: ${item.title}`,
        `${t("statusPage.update.status")}: ${t(`statusPublic.incidentStatus.${action.status}`)}`,
        serviceStatus && serviceLine(item.service_ids, serviceStatus),
        "",
        action.message,
      ];
      break;
    }
    case "set_service_status":
      lines = [
        t("statusBot.serviceStatus"),
        serviceLine(action.service_ids, action.service_status),
      ];
  }
  return lines.filter((line) => line !== null).join("\n");
}

async function handleButton(
  ctx: Ctx,
  callbackId: string,
  data: string,
  message: TelegramMessage,
) {
  const { admin, companyId, profileId, company, token, chatId, t, origin } = ctx;
  const answer = (text?: string) =>
    telegram(token, "answerCallbackQuery", { callback_query_id: callbackId, text }).catch(() => {});
  const [kind, draftId] = data.split(":");
  if ((kind !== "p" && kind !== "c") || !UUID_RE.test(draftId ?? "")) {
    await answer();
    return;
  }

  // Claiming the draft in one conditional update means a double tap publishes once.
  const { data: draft } = await admin
    .from("status_telegram_drafts")
    .update({ consumed_at: new Date().toISOString() })
    .eq("id", draftId)
    .eq("company_id", companyId)
    .eq("profile_id", profileId)
    .is("consumed_at", null)
    .gt("created_at", new Date(Date.now() - DRAFT_TTL_MS).toISOString())
    .select("action")
    .maybeSingle();
  if (!draft?.action) {
    await answer(t("statusBot.draftGone"));
    return;
  }
  await answer();

  let outcome = t("statusBot.cancelled");
  if (kind === "p") {
    const result = await executeStatusAction(admin, companyId, profileId, draft.action);
    outcome = result.ok
      ? `${t("statusBot.published")} ✓\n${origin}/status/${company.status_slug}`
      : t(result.error === "incidentNotFound" ? "statusBot.alreadyClosed" : "statusBot.failed");
  }

  // Editing also removes the buttons. If the edit fails, still report the outcome.
  await telegram(token, "editMessageText", {
    chat_id: chatId,
    message_id: message.message_id,
    text: `${message.text ?? ""}\n\n${outcome}`,
  }).catch(() => telegram(token, "sendMessage", { chat_id: chatId, text: outcome }));
}
