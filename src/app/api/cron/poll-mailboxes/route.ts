import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  refreshAccessToken,
  listNewInboxMessages,
  listMessageAttachments,
} from "@/lib/microsoftGraph";
import { fetchNewImapMessages } from "@/lib/imapPoll";
import {
  ingestIncomingEmail,
  type AgentEmailMap,
  type IncomingEmail,
} from "@/lib/ticketIngestion";
import { getAIProviderForCompany, type AIProvider, type AgentSkills } from "@/lib/ai";
import {
  canonicalTag,
  loadTagLearning,
  pickExamples,
  type TagLearning,
} from "@/lib/ai/tagLearning";
import { stripQuotedReply } from "@/lib/emailQuote";
import { isAutomatedEmail } from "@/lib/automatedEmail";
import type { WorkingHoursConfig } from "@/lib/workingHours";

export const maxDuration = 300;

// Runs classify() + suggestAgent() for one message. checkJunk gates whether
// the AI's isJunk verdict is honored — Graph's own inferenceClassification
// already filters junk for the Microsoft path, so only IMAP (no such signal)
// relies on the AI fallback, per app.md's junk-detection rule. A null
// provider (AI disabled/unconfigured for this company) and any AI failure
// are both non-fatal: the ticket still gets created, just without a
// suggestion. The quoted-reply chain is always stripped first (deterministic,
// no AI needed) — the AI's cleanBody only strips signature blocks on top of
// that when a provider is configured.
async function classifyForTicket(
  aiProvider: AIProvider | null,
  getTagLearning: () => Promise<TagLearning>,
  agents: AgentSkills[],
  subject: string,
  bodyText: string,
  checkJunk: boolean,
): Promise<{
  isJunk: boolean;
  suggestedAgentId: string | null;
  cleanBody: string;
  category: string | null;
}> {
  const quoteStripped = stripQuotedReply(bodyText);

  if (!aiProvider)
    return {
      isJunk: false,
      suggestedAgentId: null,
      cleanBody: quoteStripped,
      category: null,
    };
  try {
    const { tags, confirmed } = await getTagLearning();
    const classification = await aiProvider.classify(subject, quoteStripped, {
      tags,
      examples: pickExamples(confirmed, subject, quoteStripped),
    });
    if (checkJunk && classification.isJunk) {
      return {
        isJunk: true,
        suggestedAgentId: null,
        cleanBody: classification.cleanBody,
        category: null,
      };
    }
    const category = canonicalTag(classification.category, tags);
    const suggestedAgentId = await aiProvider.suggestAgent(
      category,
      agents,
    );
    return {
      isJunk: false,
      suggestedAgentId,
      cleanBody: classification.cleanBody,
      category,
    };
  } catch {
    return {
      isJunk: false,
      suggestedAgentId: null,
      cleanBody: quoteStripped,
      category: null,
    };
  }
}

// Loaded on the first message that needs it, then reused for the rest of the
// poll — most polls find no new email. A failure only means the AI tags
// without the company's history; it must never stop email intake.
function lazyTagLearning(
  adminClient: ReturnType<typeof createAdminClient>,
  companyId: string,
): () => Promise<TagLearning> {
  let loading: Promise<TagLearning> | null = null;
  return () =>
    (loading ??= loadTagLearning(adminClient, companyId).catch((err) => {
      console.error(`loading tag history failed for ${companyId}:`, err);
      return { tags: [], confirmed: [] };
    }));
}

async function loadAgentSkills(
  adminClient: ReturnType<typeof createAdminClient>,
  companyId: string,
): Promise<AgentSkills[]> {
  const { data } = await adminClient
    .from("profiles")
    .select("id, skills")
    .eq("company_id", companyId)
    .in("role", ["company_admin", "company_agent", "supervisor"])
    .eq("disabled", false);

  return (data ?? []).map((p) => ({ id: p.id, skills: p.skills ?? [] }));
}

// Maps an agent's own mailbox address to their profile id, so a reply
// polled from the company mailbox that was actually sent by one of the
// company's own agents (not the requester) can be attributed correctly.
async function loadAgentEmailMap(
  adminClient: ReturnType<typeof createAdminClient>,
  agents: AgentSkills[],
): Promise<AgentEmailMap> {
  const map: AgentEmailMap = new Map();
  if (agents.length === 0) return map;

  const agentIds = new Set(agents.map((a) => a.id));
  const { data } = await adminClient.auth.admin.listUsers({ perPage: 1000 });

  for (const user of data?.users ?? []) {
    if (user.email && agentIds.has(user.id)) {
      map.set(user.email.toLowerCase(), user.id);
    }
  }

  return map;
}

type MailboxCompany = {
  id: string;
  default_agent_id: string | null;
  blocked_sender_emails: string[] | null;
  mailbox_email: string | null;
  mailbox_provider: "microsoft" | "imap";
  mailbox_last_synced_at: string | null;
  mailbox_last_uid: number | null;
  mailbox_imap_config: {
    imapHost: string;
    imapPort: number;
    smtpHost: string;
    smtpPort: number;
    username: string;
  } | null;
  new_ticket_notification_enabled: boolean;
  new_ticket_notification_email: string | null;
  helpdesk_url: string | null;
  timezone: string;
  working_hours_config: WorkingHoursConfig | null;
};

async function pollMicrosoftCompany(
  adminClient: ReturnType<typeof createAdminClient>,
  company: MailboxCompany,
) {
  const { data: refreshToken } = await adminClient.rpc(
    "get_company_mailbox_secret",
    { p_company_id: company.id },
  );
  if (!refreshToken)
    return {
      created: 0,
      matchedReplies: 0,
      skippedJunk: 0,
      skippedBlocked: 0,
      errors: [],
    };

  const blockedSenderEmails = new Set(company.blocked_sender_emails ?? []);

  const tokens = await refreshAccessToken(refreshToken);

  // Microsoft rotates the refresh token on every use — persist immediately
  // or the connection breaks on the next poll.
  await adminClient.rpc("set_company_mailbox_secret", {
    p_company_id: company.id,
    p_secret: tokens.refresh_token,
    p_mailbox_email: null,
    p_provider: "microsoft",
  });

  const sinceIso = company.mailbox_last_synced_at ?? new Date().toISOString();
  const messages = await listNewInboxMessages(tokens.access_token, sinceIso);
  const agents = await loadAgentSkills(adminClient, company.id);
  const agentEmailMap = await loadAgentEmailMap(adminClient, agents);
  const aiProvider = await getAIProviderForCompany(adminClient, company.id);
  const getTagLearning = lazyTagLearning(adminClient, company.id);
  // company.default_agent_id may point at an agent who's since been
  // disabled (loadAgentSkills already excludes disabled agents) — fall back
  // to unassigned rather than assigning a disabled agent.
  const effectiveDefaultAgentId = agents.some(
    (a) => a.id === company.default_agent_id,
  )
    ? company.default_agent_id
    : null;

  let created = 0;
  let matchedReplies = 0;
  let skippedJunk = 0;
  let skippedBlocked = 0;
  const errors: string[] = [];
  let latestReceivedAt = company.mailbox_last_synced_at;

  for (const message of messages) {
    if (
      !latestReceivedAt ||
      message.receivedDateTime > latestReceivedAt
    ) {
      latestReceivedAt = message.receivedDateTime;
    }

    // Company-level ignore list, checked first so a blocked sender never
    // costs an attachment fetch or an AI classify call.
    if (
      message.fromEmail &&
      blockedSenderEmails.has(message.fromEmail.toLowerCase())
    ) {
      skippedBlocked += 1;
      continue;
    }

    if (isAutomatedEmail(message.fromEmail, message.subject)) {
      skippedJunk += 1;
      continue;
    }

    // Graph's own Focused/Other classification is the junk signal here —
    // "other" is treated as junk outright, no AI call needed.
    if (message.inferenceClassification === "other") {
      skippedJunk += 1;
      continue;
    }

    const attachments = message.hasAttachments
      ? await listMessageAttachments(tokens.access_token, message.id)
      : [];

    const { suggestedAgentId, cleanBody, category } = await classifyForTicket(
      aiProvider,
      getTagLearning,
      agents,
      message.subject ?? "",
      message.bodyText,
      false,
    );

    const email: IncomingEmail = {
      subject: message.subject,
      fromEmail: message.fromEmail,
      fromName: message.fromName,
      bodyText: cleanBody,
      receivedAt: message.receivedDateTime,
      conversationId: message.conversationId,
      threadRefs: [],
      sourceMessageId: message.id,
      recipients: message.recipients,
      attachments: [
        ...attachments.map((a) => ({
          filename: a.filename,
          mimeType: a.mimeType,
          size: a.size,
          content: Buffer.from(a.contentBytes, "base64"),
          contentId: a.contentId,
          isInline: a.isInline,
        })),
        ...message.inlineImages.map((img) => ({
          filename: img.filename,
          mimeType: img.mimeType,
          size: img.content.length,
          content: img.content,
          contentId: null,
          isInline: true,
        })),
      ],
    };

    const result = await ingestIncomingEmail(
      adminClient,
      company.id,
      effectiveDefaultAgentId,
      email,
      suggestedAgentId,
      agentEmailMap,
      category,
      {
        helpdeskUrl: company.helpdesk_url,
        notification: {
          enabled: company.new_ticket_notification_enabled,
          email: company.new_ticket_notification_email,
        },
        mailboxProvider: company.mailbox_provider,
        mailboxImapConfig: company.mailbox_imap_config,
        mailboxEmail: company.mailbox_email,
        companyTimezone: company.timezone || "UTC",
        workingHoursConfig: company.working_hours_config ?? null,
      },
    );
    if ("ticketId" in result) {
      if (result.matched) matchedReplies += 1;
      else created += 1;
    } else if ("error" in result) errors.push(`${message.id}: ${result.error}`);
  }

  // When no messages matched (most commonly: a never-yet-synced mailbox,
  // where sinceIso is freshly computed as "now" on every poll),
  // latestReceivedAt stays null forever and this cursor would never advance
  // past company.mailbox_last_synced_at — permanently re-querying from a
  // moving "now" and silently dropping any mail that arrives between polls.
  // Falling back to sinceIso locks in the boundary this poll actually
  // covered, so the next poll starts from a fixed point instead of racing
  // "now" forward.
  const nextSyncCursor = latestReceivedAt ?? sinceIso;
  if (nextSyncCursor !== company.mailbox_last_synced_at) {
    await adminClient
      .from("companies")
      .update({ mailbox_last_synced_at: nextSyncCursor })
      .eq("id", company.id);
  }

  return { created, matchedReplies, skippedJunk, skippedBlocked, errors };
}

async function pollImapCompany(
  adminClient: ReturnType<typeof createAdminClient>,
  company: MailboxCompany,
) {
  if (!company.mailbox_imap_config)
    return {
      created: 0,
      matchedReplies: 0,
      skippedJunk: 0,
      skippedBlocked: 0,
      errors: [],
    };

  const { data: password } = await adminClient.rpc(
    "get_company_mailbox_secret",
    { p_company_id: company.id },
  );
  if (!password)
    return {
      created: 0,
      matchedReplies: 0,
      skippedJunk: 0,
      skippedBlocked: 0,
      errors: [],
    };

  const blockedSenderEmails = new Set(company.blocked_sender_emails ?? []);

  const { messages, newUidNext } = await fetchNewImapMessages(
    {
      host: company.mailbox_imap_config.imapHost,
      port: company.mailbox_imap_config.imapPort,
      username: company.mailbox_imap_config.username,
      password,
    },
    company.mailbox_last_uid ?? 0,
  );
  const agents = await loadAgentSkills(adminClient, company.id);
  const agentEmailMap = await loadAgentEmailMap(adminClient, agents);
  const aiProvider = await getAIProviderForCompany(adminClient, company.id);
  const getTagLearning = lazyTagLearning(adminClient, company.id);
  // company.default_agent_id may point at an agent who's since been
  // disabled (loadAgentSkills already excludes disabled agents) — fall back
  // to unassigned rather than assigning a disabled agent.
  const effectiveDefaultAgentId = agents.some(
    (a) => a.id === company.default_agent_id,
  )
    ? company.default_agent_id
    : null;

  let created = 0;
  let matchedReplies = 0;
  let skippedJunk = 0;
  let skippedBlocked = 0;
  const errors: string[] = [];

  // No Graph-style classification signal exists over plain IMAP, so the AI
  // classifier's isJunk verdict is the junk filter here, per app.md. If AI
  // is disabled for this company, every message becomes a ticket, same as
  // before this feature existed.
  for (const message of messages) {
    // Company-level ignore list, checked first so a blocked sender never
    // costs an AI classify call.
    if (
      message.fromEmail &&
      blockedSenderEmails.has(message.fromEmail.toLowerCase())
    ) {
      skippedBlocked += 1;
      continue;
    }

    if (isAutomatedEmail(message.fromEmail, message.subject)) {
      skippedJunk += 1;
      continue;
    }

    const { isJunk, suggestedAgentId, cleanBody, category } = await classifyForTicket(
      aiProvider,
      getTagLearning,
      agents,
      message.subject ?? "",
      message.bodyText,
      true,
    );
    if (isJunk) {
      skippedJunk += 1;
      continue;
    }

    const email: IncomingEmail = {
      subject: message.subject,
      fromEmail: message.fromEmail,
      fromName: message.fromName,
      bodyText: cleanBody,
      receivedAt: message.receivedAt,
      conversationId: null,
      threadRefs: message.threadRefs,
      sourceMessageId: message.messageId ?? `imap-uid-${message.uid}`,
      recipients: message.recipients,
      attachments: message.attachments,
    };

    const result = await ingestIncomingEmail(
      adminClient,
      company.id,
      effectiveDefaultAgentId,
      email,
      suggestedAgentId,
      agentEmailMap,
      category,
      {
        helpdeskUrl: company.helpdesk_url,
        notification: {
          enabled: company.new_ticket_notification_enabled,
          email: company.new_ticket_notification_email,
        },
        mailboxProvider: company.mailbox_provider,
        mailboxImapConfig: company.mailbox_imap_config,
        mailboxEmail: company.mailbox_email,
        companyTimezone: company.timezone || "UTC",
        workingHoursConfig: company.working_hours_config ?? null,
      },
    );
    if ("ticketId" in result) {
      if (result.matched) matchedReplies += 1;
      else created += 1;
    } else if ("error" in result)
      errors.push(`${message.messageId ?? message.uid}: ${result.error}`);
  }

  if (newUidNext !== company.mailbox_last_uid) {
    await adminClient
      .from("companies")
      .update({ mailbox_last_uid: newUidNext })
      .eq("id", company.id);
  }

  return { created, matchedReplies, skippedJunk, skippedBlocked, errors };
}

export async function GET(request: Request) {
  const authHeader = request.headers.get("authorization");
  if (authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const adminClient = createAdminClient();
  const { data: companies, error } = await adminClient
    .from("companies")
    .select(
      "id, default_agent_id, blocked_sender_emails, mailbox_email, mailbox_provider, mailbox_last_synced_at, mailbox_last_uid, mailbox_imap_config, new_ticket_notification_enabled, new_ticket_notification_email, helpdesk_url, timezone, working_hours_config",
    )
    .not("mailbox_provider", "is", null);

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  const results = [];

  for (const company of (companies ?? []) as MailboxCompany[]) {
    try {
      const summary =
        company.mailbox_provider === "microsoft"
          ? await pollMicrosoftCompany(adminClient, company)
          : await pollImapCompany(adminClient, company);
      results.push({ companyId: company.id, ...summary });
    } catch (err) {
      results.push({
        companyId: company.id,
        error: err instanceof Error ? err.message : "Unknown error",
      });
    }
  }

  return NextResponse.json({ polled: results.length, results });
}
