"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { sendTicketReply } from "@/lib/sendTicketReply";
import { getAIProviderForCompany } from "@/lib/ai";
import { canonicalTag, tagKey } from "@/lib/ai/tagLearning";
import { checkRateLimit } from "@/lib/rateLimit";
import { getCompanyTimezone } from "@/lib/companyTimezone";
import { localDateStringToUtcISO } from "@/lib/timezone";
import { attachmentStorageKey } from "@/lib/ticketIngestion";
import { sendSurveyInvitation } from "@/lib/survey";
import { awardMilestoneBadges } from "@/lib/badges";
import { loadCompanyTags } from "@/lib/companyTags";

// The inbox view shows the ticket inside /dashboard/tickets, next to a list
// and counts that the same change can affect.
function revalidateTicket(ticketId: string) {
  revalidatePath(`/dashboard/tickets/${ticketId}`);
  revalidatePath("/dashboard/tickets");
}

async function requireCompanyMember() {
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

  if (
    (profile?.role !== "company_admin" &&
      profile?.role !== "company_agent" &&
      profile?.role !== "supervisor") ||
    !profile.company_id ||
    profile.disabled
  ) {
    return null;
  }

  return { supabase, userId: user.id, companyId: profile.company_id };
}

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

  if (
    profile?.role !== "company_admin" ||
    !profile.company_id ||
    profile.disabled
  ) {
    return null;
  }

  return { supabase, userId: user.id, companyId: profile.company_id };
}

async function assignTicket(
  ctx: NonNullable<Awaited<ReturnType<typeof requireCompanyMember>>>,
  ticketId: string,
  newAgentId: string,
): Promise<"closed" | "failed" | null> {
  const { data: ticket } = await ctx.supabase
    .from("tickets")
    .select("status, assigned_agent_id")
    .eq("id", ticketId)
    .single();

  if (!ticket) return "failed";
  if (ticket.status === "closed") return "closed";

  const { error } = await ctx.supabase
    .from("tickets")
    .update({
      assigned_agent_id: newAgentId,
      status: ticket.status === "new" ? "pending" : ticket.status,
    })
    .eq("id", ticketId);

  if (error) return "failed";

  // Skip logging a no-op reassignment (e.g. taking ownership of a ticket
  // already assigned to you).
  if (ticket.assigned_agent_id !== newAgentId) {
    await ctx.supabase.from("ticket_assignment_log").insert({
      ticket_id: ticketId,
      company_id: ctx.companyId,
      changed_by: ctx.userId,
      previous_agent_id: ticket.assigned_agent_id,
      new_agent_id: newAgentId,
    });
  }

  return null;
}

export async function createTicket(_prevState: unknown, formData: FormData) {
  const t = await getTranslations("tickets.newTicket.errors");
  const ctx = await requireCompanyMember();
  if (!ctx) return { error: t("unauthorized") };

  const subject = String(formData.get("subject") ?? "").trim();
  const description = String(formData.get("description") ?? "").trim();
  const senderEmail = String(formData.get("senderEmail") ?? "").trim();
  const senderName = String(formData.get("senderName") ?? "").trim();
  const agentId = String(formData.get("agentId") ?? "").trim();

  if (!subject || !description || !senderEmail) {
    return { error: t("fieldsRequired") };
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(senderEmail)) {
    return { error: t("invalidEmail") };
  }

  if (agentId) {
    // Same company/role/enabled check reassignTicket() already does —
    // assigned_agent_id has no FK-level company check.
    const { data: agent } = await ctx.supabase
      .from("profiles")
      .select("id")
      .eq("id", agentId)
      .eq("company_id", ctx.companyId)
      .in("role", ["company_admin", "company_agent", "supervisor"])
      .eq("disabled", false)
      .maybeSingle();
    if (!agent) return { error: t("invalidAgent") };
  }

  const { data: ticket, error } = await ctx.supabase
    .from("tickets")
    .insert({
      company_id: ctx.companyId,
      subject,
      description,
      sender_email: senderEmail,
      sender_name: senderName || null,
      status: agentId ? "pending" : "new",
      assigned_agent_id: agentId || null,
      source_message_id: `manual:${crypto.randomUUID()}`,
      received_at: new Date().toISOString(),
      watcher_emails: [],
    })
    .select("id")
    .single();

  if (error || !ticket) {
    console.error("createTicket insert failed", error);
    return { error: t("failed") };
  }

  if (agentId) {
    await ctx.supabase.from("ticket_assignment_log").insert({
      ticket_id: ticket.id,
      company_id: ctx.companyId,
      changed_by: ctx.userId,
      previous_agent_id: null,
      new_agent_id: agentId,
    });
  }

  revalidatePath("/dashboard/tickets");
  redirect(`/dashboard/tickets/${ticket.id}`);
}

export async function takeOwnership(_prevState: unknown, formData: FormData) {
  const t = await getTranslations("tickets.takeOwnership.errors");
  const ctx = await requireCompanyMember();
  if (!ctx) return { error: t("unauthorized") };

  const ticketId = String(formData.get("ticketId") ?? "");
  if (!ticketId) return { error: t("ticketMissing") };

  const result = await assignTicket(ctx, ticketId, ctx.userId);
  if (result === "closed") return { error: t("closed") };
  if (result === "failed") return { error: t("failed") };

  revalidateTicket(ticketId);
  return { success: true };
}

export async function reassignTicket(_prevState: unknown, formData: FormData) {
  const t = await getTranslations("tickets.reassign.errors");
  const ctx = await requireCompanyMember();
  if (!ctx) return { error: t("unauthorized") };

  const ticketId = String(formData.get("ticketId") ?? "");
  const agentId = String(formData.get("agentId") ?? "");
  if (!ticketId || !agentId) return { error: t("agentRequired") };

  // Confirms the target is an agent/admin of the caller's own company —
  // tickets.assigned_agent_id has no FK-level company check, so this is
  // the only thing stopping a cross-company assignment.
  const { data: agent } = await ctx.supabase
    .from("profiles")
    .select("id")
    .eq("id", agentId)
    .eq("company_id", ctx.companyId)
    .in("role", ["company_admin", "company_agent", "supervisor"])
    .eq("disabled", false)
    .maybeSingle();

  if (!agent) return { error: t("invalidAgent") };

  const result = await assignTicket(ctx, ticketId, agentId);
  if (result === "closed") return { error: t("closed") };
  if (result === "failed") return { error: t("failed") };

  revalidateTicket(ticketId);
  return { success: true };
}

export async function startTimer(_prevState: unknown, formData: FormData) {
  const t = await getTranslations("tickets.timer.errors");
  const ctx = await requireCompanyMember();
  if (!ctx) return { error: t("unauthorized") };

  const ticketId = String(formData.get("ticketId") ?? "");
  if (!ticketId) return { error: t("ticketMissing") };

  const { data: ticket } = await ctx.supabase
    .from("tickets")
    .select("status")
    .eq("id", ticketId)
    .single();

  if (ticket?.status === "closed") return { error: t("closed") };

  // An agent can only work on one ticket at a time — stop any other
  // running timer of theirs before starting this one.
  await ctx.supabase
    .from("ticket_time_entries")
    .update({ ended_at: new Date().toISOString() })
    .eq("agent_id", ctx.userId)
    .is("ended_at", null);

  const { error } = await ctx.supabase.from("ticket_time_entries").insert({
    ticket_id: ticketId,
    company_id: ctx.companyId,
    agent_id: ctx.userId,
  });

  if (error) return { error: t("failed") };

  revalidateTicket(ticketId);
  return { success: true };
}

export async function stopTimer(_prevState: unknown, formData: FormData) {
  const t = await getTranslations("tickets.timer.errors");
  const ctx = await requireCompanyMember();
  if (!ctx) return { error: t("unauthorized") };

  const ticketId = String(formData.get("ticketId") ?? "");
  if (!ticketId) return { error: t("ticketMissing") };

  const { error } = await ctx.supabase
    .from("ticket_time_entries")
    .update({ ended_at: new Date().toISOString() })
    .eq("ticket_id", ticketId)
    .eq("agent_id", ctx.userId)
    .is("ended_at", null);

  if (error) return { error: t("failed") };

  revalidateTicket(ticketId);
  return { success: true };
}

// A "~email@address" token anywhere in a non-internal reply adds that
// address as a ticket watcher and is stripped from both the stored comment
// and the outbound email — it's a command, not content. Falls back to the
// untouched text if stripping would leave nothing (a comment that's only a
// mention) rather than storing/sending an empty body.
const MENTION_PATTERN = /~([A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})/g;

function extractAndStripMentions(
  text: string,
): { cleanedBody: string; mentions: string[] } {
  const mentions = Array.from(text.matchAll(MENTION_PATTERN), (m) => m[1]);
  const stripped = text
    .replace(MENTION_PATTERN, "")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return { cleanedBody: stripped || text.trim(), mentions };
}

// An "@[Full Name](agentId)" token is inserted by the comment box's agent
// picker so a mentioned teammate gets notified (handled entirely by the
// notify_assigned_agent_on_comment DB trigger — no app code needed for
// that part). It stays in the stored body so the Activity feed can render
// it as a highlighted mention, but the requester's inbox shouldn't see
// internal markdown/ids, so it's flattened to plain "@Full Name" text
// before any outbound reply email is sent.
const MENTION_AGENT_PATTERN = /@\[([^\]]+)\]\([0-9a-fA-F-]{36}\)/g;

function stripMentionMarkup(text: string): string {
  return text.replace(MENTION_AGENT_PATTERN, "@$1");
}

export async function addComment(_prevState: unknown, formData: FormData) {
  const t = await getTranslations("tickets.comment.errors");
  const ctx = await requireCompanyMember();
  if (!ctx) return { error: t("unauthorized") };

  const ticketId = String(formData.get("ticketId") ?? "");
  const rawBody = String(formData.get("body") ?? "").trim();
  const isInternal = formData.get("isInternal") === "on";
  const attachmentFile = formData.get("attachment");

  if (!ticketId || !rawBody) {
    return { error: t("bodyRequired") };
  }

  // Mentions only have meaning on replies that actually get emailed — a
  // literal "~" typed into an internal note is left untouched.
  const { cleanedBody: body, mentions } = isInternal
    ? { cleanedBody: rawBody, mentions: [] as string[] }
    : extractAndStripMentions(rawBody);

  // 20 comments per 5 minutes per agent — generous for real use, blocks
  // scripted spam/abuse of the (email-sending) reply path.
  const allowed = await checkRateLimit(`comment:${ctx.userId}`, 20, 5 * 60);
  if (!allowed) {
    return { error: t("rateLimited") };
  }

  const { data: ticket } = await ctx.supabase
    .from("tickets")
    .select(
      "id, company_id, status, subject, sender_email, source_message_id, watcher_emails, description",
    )
    .eq("id", ticketId)
    .single();

  if (!ticket) return { error: t("notFound") };

  const { data: comment, error: insertError } = await ctx.supabase
    .from("ticket_comments")
    .insert({
      ticket_id: ticketId,
      author_id: ctx.userId,
      body,
      is_internal: isInternal,
    })
    .select("id")
    .single();

  if (insertError || !comment) {
    return { error: t("saveFailed") };
  }

  let attachmentBuffer: Buffer | null = null;
  let attachmentMeta: { filename: string; mimeType: string; size: number } | null =
    null;
  let attachmentError: string | null = null;

  if (attachmentFile instanceof File && attachmentFile.size > 0) {
    attachmentBuffer = Buffer.from(await attachmentFile.arrayBuffer());
    attachmentMeta = {
      filename: attachmentFile.name,
      mimeType: attachmentFile.type || "application/octet-stream",
      size: attachmentFile.size,
    };

    const path = `${ctx.companyId}/${comment.id}/${attachmentStorageKey(attachmentMeta.filename)}`;
    const { error: uploadError } = await ctx.supabase.storage
      .from("attachments")
      .upload(path, attachmentBuffer, { contentType: attachmentMeta.mimeType });

    if (uploadError) {
      attachmentError = uploadError.message;
    } else {
      const { error: attachmentInsertError } = await ctx.supabase
        .from("attachments")
        .insert({
          comment_id: comment.id,
          storage_path: path,
          filename: attachmentMeta.filename,
          mime_type: attachmentMeta.mimeType,
          size: attachmentMeta.size,
        });

      if (attachmentInsertError) {
        attachmentError = attachmentInsertError.message;
      }
    }
  }

  // "On Process" means the agent has responded at least once — only an
  // external reply counts as a response; internal notes don't advance it.
  if (!isInternal && ticket.status === "pending") {
    await ctx.supabase
      .from("tickets")
      .update({ status: "on_process" })
      .eq("id", ticketId);
  }

  if (!isInternal) {
    const adminClient = createAdminClient();
    const { data: company } = await adminClient
      .from("companies")
      .select("id, mailbox_provider, mailbox_imap_config, mailbox_email")
      .eq("id", ticket.company_id)
      .single();

    if (company) {
      const { data: authorProfile } = await ctx.supabase
        .from("profiles")
        .select("full_name")
        .eq("id", ctx.userId)
        .single();
      const agentName = authorProfile?.full_name?.trim() || "Support Agent";
      const existingWatchers = (ticket.watcher_emails ?? []) as {
        name: string | null;
        address: string;
      }[];
      const existingAddresses = new Set(
        existingWatchers.map((w) => w.address.toLowerCase()),
      );
      const excluded = new Set(
        [ticket.sender_email, company.mailbox_email]
          .filter((e): e is string => Boolean(e))
          .map((e) => e.toLowerCase()),
      );
      const seen = new Set<string>();
      const newMentions = mentions.filter((address) => {
        const lower = address.toLowerCase();
        if (existingAddresses.has(lower) || excluded.has(lower) || seen.has(lower)) {
          return false;
        }
        seen.add(lower);
        return true;
      });

      const watchers =
        newMentions.length > 0
          ? [
              ...existingWatchers,
              ...newMentions.map((address) => ({ name: null, address })),
            ]
          : existingWatchers;

      if (newMentions.length > 0) {
        await ctx.supabase
          .from("tickets")
          .update({ watcher_emails: watchers })
          .eq("id", ticketId);
      }

      // The client has no other way to see who answered — the reply comes
      // from the shared company mailbox, not the agent's own address.
      const signedBody = `${body}\n\n— ${agentName}`;

      // Watchers only ever see this thread through Cc, with no native
      // mail-client context (they're not the ticket's original recipient) —
      // every reply that goes out to at least one watcher gets the original
      // ticket description prepended, not just the turn a watcher is newly
      // added on.
      const outboundBody =
        watchers.length > 0
          ? `${ticket.description}\n\n---\n\n${signedBody}`
          : signedBody;

      const { error: sendError } = await sendTicketReply(
        adminClient,
        company,
        {
          source_message_id: ticket.source_message_id,
          sender_email: ticket.sender_email,
          subject: ticket.subject,
        },
        stripMentionMarkup(outboundBody),
        attachmentBuffer && attachmentMeta
          ? [
              {
                filename: attachmentMeta.filename,
                mimeType: attachmentMeta.mimeType,
                content: attachmentBuffer,
              },
            ]
          : [],
        watchers,
      );

      if (sendError) {
        revalidateTicket(ticketId);
        return {
          error: t("sendFailed", { message: sendError }),
        };
      }
    }
  }

  revalidateTicket(ticketId);

  if (attachmentError) {
    return { error: t("attachmentFailed", { message: attachmentError }) };
  }

  return { success: true };
}

export async function closeTicket(_prevState: unknown, formData: FormData) {
  const t = await getTranslations("tickets.closeForm.errors");
  const ctx = await requireCompanyMember();
  if (!ctx) return { error: t("unauthorized") };

  const ticketId = String(formData.get("ticketId") ?? "");
  const solutionText = String(formData.get("solutionText") ?? "").trim();

  if (!ticketId) return { error: t("ticketMissing") };
  if (!solutionText) {
    return { error: t("solutionRequired") };
  }

  const { data: ticket } = await ctx.supabase
    .from("tickets")
    .select("company_id, subject, description, assigned_agent_id")
    .eq("id", ticketId)
    .single();

  const { error } = await ctx.supabase
    .from("tickets")
    .update({
      status: "closed",
      solution_text: solutionText,
      closed_at: new Date().toISOString(),
    })
    .eq("id", ticketId);

  if (error) return { error: t("failed") };

  // Closed tickets feed the AI's suggested-answer knowledge base — best
  // effort, a failed embedding (or AI simply being disabled for this
  // company) shouldn't block the close itself.
  if (ticket) {
    try {
      const adminClient = createAdminClient();
      const aiProvider = await getAIProviderForCompany(
        adminClient,
        ticket.company_id,
      );
      if (aiProvider) {
        const content = `${ticket.subject}\n\n${ticket.description}\n\nSolution: ${solutionText}`;
        const embedding = await aiProvider.embed(content);
        await ctx.supabase.from("ticket_embeddings").upsert({
          ticket_id: ticketId,
          company_id: ticket.company_id,
          content,
          embedding,
        });
      }
    } catch {
      // Non-fatal, see comment above.
    }
  }

  // Customer satisfaction survey — also best effort, never blocks the close.
  try {
    await sendSurveyInvitation(createAdminClient(), ticketId);
  } catch (err) {
    console.error(`survey invitation failed for ${ticketId}:`, err);
  }

  // Closed-ticket milestone badges for the assignee — best effort too.
  if (ticket?.assigned_agent_id) {
    try {
      await awardMilestoneBadges(
        createAdminClient(),
        ticket.company_id,
        ticket.assigned_agent_id,
      );
    } catch (err) {
      console.error(`milestone badge award failed for ${ticketId}:`, err);
    }
  }

  revalidateTicket(ticketId);
  return { success: true };
}

export async function reopenTicket(_prevState: unknown, formData: FormData) {
  const t = await getTranslations("tickets.reopenForm.errors");
  const ctx = await requireCompanyMember();
  if (!ctx) return { error: t("unauthorized") };

  const ticketId = String(formData.get("ticketId") ?? "");
  const reason = String(formData.get("reason") ?? "").trim();

  if (!ticketId) return { error: t("ticketMissing") };
  if (!reason) return { error: t("reasonRequired") };

  const { data: ticket } = await ctx.supabase
    .from("tickets")
    .select("status")
    .eq("id", ticketId)
    .single();

  if (ticket?.status !== "closed") return { error: t("notClosed") };

  const { error } = await ctx.supabase
    .from("tickets")
    .update({ status: "pending", closed_at: null })
    .eq("id", ticketId);

  if (error) return { error: t("failed") };

  // The reopen reason is logged as an internal activity comment — not
  // emailed to the requester, same convention as other internal notes.
  const logTranslate = await getTranslations("tickets.reopenForm");
  await ctx.supabase.from("ticket_comments").insert({
    ticket_id: ticketId,
    author_id: ctx.userId,
    body: logTranslate("logEntry", { reason }),
    is_internal: true,
  });

  revalidateTicket(ticketId);
  return { success: true };
}

export async function addReminder(_prevState: unknown, formData: FormData) {
  const t = await getTranslations("tickets.addReminder.errors");
  const ctx = await requireCompanyMember();
  if (!ctx) return { error: t("unauthorized") };

  const ticketId = String(formData.get("ticketId") ?? "");
  const date = String(formData.get("date") ?? "").trim();
  const time = String(formData.get("time") ?? "").trim();
  const comment = String(formData.get("comment") ?? "").trim();

  if (!ticketId) return { error: t("ticketMissing") };
  if (!date || !time) return { error: t("dateRequired") };
  if (!comment) return { error: t("commentRequired") };

  const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  const timeMatch = /^(\d{2}):(\d{2})$/.exec(time);
  if (!dateMatch || !timeMatch) return { error: t("invalidDateTime") };

  const { data: ticket } = await ctx.supabase
    .from("tickets")
    .select("id, company_id, status, archived_at")
    .eq("id", ticketId)
    .eq("company_id", ctx.companyId)
    .single();

  if (!ticket) return { error: t("notFound") };
  if (ticket.archived_at || ticket.status === "closed") {
    return { error: t("closed") };
  }

  const timezone = await getCompanyTimezone(ctx.supabase, ctx.companyId);
  const hour = Number(timeMatch[1]);
  const minute = Number(timeMatch[2]);
  const remindAtIso = localDateStringToUtcISO(date, timezone, hour, minute, 0, 0);

  if (new Date(remindAtIso).getTime() <= Date.now()) {
    return { error: t("mustBeFuture") };
  }

  const { error } = await ctx.supabase.from("reminders").insert({
    company_id: ctx.companyId,
    ticket_id: ticketId,
    agent_id: ctx.userId,
    remind_at: remindAtIso,
    comment,
  });

  if (error) return { error: t("failed") };

  revalidateTicket(ticketId);
  revalidatePath("/dashboard/reminders");
  return { success: true };
}

export async function archiveTicket(_prevState: unknown, formData: FormData) {
  const t = await getTranslations("tickets.archiveForm.errors");
  const ctx = await requireCompanyAdmin();
  if (!ctx) return { error: t("unauthorized") };

  const ticketId = String(formData.get("ticketId") ?? "");
  if (!ticketId) return { error: t("ticketMissing") };

  const { data: ticket } = await ctx.supabase
    .from("tickets")
    .select("status, archived_at")
    .eq("id", ticketId)
    .single();

  if (!ticket) return { error: t("ticketMissing") };
  if (ticket.archived_at) return { error: t("alreadyArchived") };

  const now = new Date().toISOString();
  const updates: {
    archived_at: string;
    status?: "closed";
    solution_text?: string;
    closed_at?: string;
  } = { archived_at: now };

  // A ticket already closed with its own solution keeps that solution —
  // "Archived" only stands in when archiving is what force-closes it.
  if (ticket.status !== "closed") {
    updates.status = "closed";
    updates.solution_text = "Archived";
    updates.closed_at = now;
  }

  const { error } = await ctx.supabase
    .from("tickets")
    .update(updates)
    .eq("id", ticketId);

  if (error) return { error: t("failed") };

  // Logged the same way reopenTicket logs its reason: an internal activity
  // comment. author_id captures who archived it — the Activity feed already
  // resolves that to a name, so the log text doesn't need to embed one.
  const archiveLogTranslate = await getTranslations("tickets.archiveForm");
  await ctx.supabase.from("ticket_comments").insert({
    ticket_id: ticketId,
    author_id: ctx.userId,
    body: archiveLogTranslate("logEntry"),
    is_internal: true,
  });

  revalidateTicket(ticketId);
  revalidatePath("/dashboard/archived");
  return { success: true };
}

// Same 100-char cap the AI classifier applies, and the existing spelling when
// the company already uses this tag.
async function cleanTag(
  ctx: NonNullable<Awaited<ReturnType<typeof requireCompanyAdmin>>>,
  raw: FormDataEntryValue | null,
): Promise<string | null> {
  const tag = String(raw ?? "").trim().slice(0, 100);
  if (!tag) return null;
  const tags = await loadCompanyTags(ctx.supabase, ctx.companyId).catch(() => []);
  return canonicalTag(tag, tags.map((row) => row.tag));
}

export async function updateTicketCategory(
  _prevState: unknown,
  formData: FormData,
) {
  const t = await getTranslations("tickets.category.errors");
  const ctx = await requireCompanyAdmin();
  if (!ctx) return { error: t("unauthorized") };

  const ticketId = String(formData.get("ticketId") ?? "");
  if (!ticketId) return { error: t("ticketMissing") };

  const category = await cleanTag(ctx, formData.get("category"));

  const { error } = await ctx.supabase
    .from("tickets")
    // Saving counts as confirming, even when the tag didn't change — only
    // confirmed tags teach the AI (see lib/ai/tagLearning.ts).
    .update({
      category,
      category_confirmed_at: category ? new Date().toISOString() : null,
    })
    .eq("id", ticketId);

  if (error) return { error: t("failed") };

  revalidateTicket(ticketId);
  revalidatePath("/dashboard/tags");
  return { success: true };
}

const UUID_RE = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
// The largest page size on /dashboard/tags.
const MAX_BULK_TICKETS = 100;

// Gives one tag to every selected ticket, confirming it like a single save.
export async function tagTickets(
  formData: FormData,
): Promise<{ error: string } | { error?: undefined; count: number }> {
  const t = await getTranslations("tagsPage.bulk.errors");
  const ctx = await requireCompanyAdmin();
  if (!ctx) return { error: t("unauthorized") };

  const ids = [...new Set(formData.getAll("ticketId").map(String))];
  if (
    ids.length === 0 ||
    ids.length > MAX_BULK_TICKETS ||
    !ids.every((id) => UUID_RE.test(id))
  ) {
    return { error: t("selectionInvalid") };
  }

  const category = await cleanTag(ctx, formData.get("category"));
  if (!category) return { error: t("tagRequired") };

  const { data, error } = await ctx.supabase
    .from("tickets")
    .update({ category, category_confirmed_at: new Date().toISOString() })
    .in("id", ids)
    .eq("company_id", ctx.companyId)
    .is("archived_at", null)
    .select("id");
  if (error || !data?.length) return { error: t("failed") };

  revalidatePath("/dashboard/tags");
  revalidatePath("/dashboard/tickets", "layout");
  return { count: data.length };
}

// Renames a tag on every ticket that has it; naming another existing tag
// merges the two.
export async function renameTag(_prevState: unknown, formData: FormData) {
  const t = await getTranslations("tagsPage.rename.errors");
  const ctx = await requireCompanyAdmin();
  if (!ctx) return { error: t("unauthorized") };

  const from = String(formData.get("from") ?? "").trim();
  const to = String(formData.get("to") ?? "").trim().slice(0, 100).trim();
  if (!from || !to) return { error: t("nameRequired") };

  const { error } = await ctx.supabase.rpc("rename_ticket_category", {
    p_from: from,
    p_to: to,
  });
  if (error) return { error: t("failed") };

  revalidatePath("/dashboard/tags");
  revalidatePath("/dashboard/tickets");
  redirect(`/dashboard/tags?tag=${encodeURIComponent(tagKey(to))}`);
}

export async function deleteComment(_prevState: unknown, formData: FormData) {
  const t = await getTranslations("tickets.comment.delete.errors");
  const ctx = await requireCompanyAdmin();
  if (!ctx) return { error: t("unauthorized") };

  const ticketId = String(formData.get("ticketId") ?? "");
  const commentId = String(formData.get("commentId") ?? "");
  if (!ticketId || !commentId) return { error: t("commentMissing") };

  const { error } = await ctx.supabase
    .from("ticket_comments")
    .delete()
    .eq("id", commentId)
    .eq("ticket_id", ticketId);

  if (error) return { error: t("failed") };

  revalidateTicket(ticketId);
  return { success: true };
}
