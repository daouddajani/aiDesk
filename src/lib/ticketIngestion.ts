import type { SupabaseClient } from "@supabase/supabase-js";
import crypto from "node:crypto";
import { sendCompanyMail } from "@/lib/sendTicketReply";
import {
  isOutsideWorkingHours,
  type WorkingHoursConfig,
} from "@/lib/workingHours";

export type IncomingEmailAttachment = {
  filename: string;
  mimeType: string;
  size: number;
  content: Buffer;
  // Content-ID and inline flag for images embedded in the email body
  // (<img src="cid:...">) rather than attached as a regular file. The body
  // is stored as plain text so the cid: reference itself is dropped, but
  // preserving these lets the attachment still show up (tagged) instead of
  // silently disappearing.
  contentId: string | null;
  isInline: boolean;
};

export type IncomingEmail = {
  subject: string | null;
  fromEmail: string | null;
  fromName: string | null;
  bodyText: string;
  receivedAt: string;
  // Graph's server-assigned thread id (Microsoft path only).
  conversationId: string | null;
  // IMAP path only: In-Reply-To / References header values, used to detect
  // "this is a reply to an earlier message" since IMAP has no equivalent of
  // Graph's conversationId.
  threadRefs: string[];
  // Stable per-message identifier (Graph message id, or IMAP Message-ID /
  // UID fallback) — the sole dedup key. Cursor timestamps/UIDs advance the
  // polling window but aren't precise enough on their own: Graph's
  // receivedDateTime can lose sub-second precision on the round trip
  // through Postgres, causing the same message to match a "gt cursor"
  // filter again on the next poll.
  sourceMessageId: string;
  attachments: IncomingEmailAttachment[];
  // Everyone in the To/Cc line of the original message — filtered down to
  // external, non-agent, non-mailbox addresses and stored as the ticket's
  // watcher list, so future replies can Cc them too.
  recipients: { name: string | null; address: string }[];
};

// email(lowercase) -> profile id, for agents of the company being polled.
export type AgentEmailMap = Map<string, string>;

// Threaded through ingestIncomingEmail -> createTicketFromEmail so a new
// ticket can email the company's configured notification address, sent from
// the company's own connected mailbox (not a shared Resend account) and
// linking to the company's own helpdesk URL (not the polling cron's host).
// Bundled as one object (rather than more positional params) since these
// fields are required and can't follow the existing optional params.
export type NewTicketNotificationOpts = {
  helpdeskUrl: string | null;
  notification: { enabled: boolean; email: string | null };
  mailboxProvider: "microsoft" | "imap" | null;
  mailboxImapConfig: { smtpHost: string; smtpPort: number; username: string } | null;
  // The company's own connected inbox address — excluded from the watcher
  // list derived from an inbound email's To/Cc (it's always in To, and must
  // never end up Cc'd on its own outbound notification).
  mailboxEmail: string | null;
  // Needed to interpret the company's configured working hours against the
  // email's own timestamp (not ingestion-time now()).
  companyTimezone: string;
  workingHoursConfig: WorkingHoursConfig | null;
};

// Dedupes an inbound message's To/Cc line down to the external parties who
// should be Cc'd on future replies: drops the sender (tracked separately as
// sender_email), the company's own mailbox address, and anyone who is a
// known agent (agents already get in-app notifications).
function deriveWatcherEmails(
  recipients: { name: string | null; address: string }[],
  fromEmail: string | null,
  mailboxEmail: string | null,
  agentEmailMap: AgentEmailMap,
): { name: string | null; address: string }[] {
  const excluded = new Set(
    [fromEmail, mailboxEmail].filter((e): e is string => Boolean(e)).map((e) => e.toLowerCase()),
  );

  const seen = new Set<string>();
  const watchers: { name: string | null; address: string }[] = [];

  for (const recipient of recipients) {
    const lower = recipient.address.toLowerCase();
    if (excluded.has(lower)) continue;
    if (agentEmailMap.has(lower)) continue;
    if (seen.has(lower)) continue;
    seen.add(lower);
    watchers.push(recipient);
  }

  return watchers;
}

// Supabase Storage rejects object keys containing non-ASCII characters
// (an Arabic filename gets a 400 "Invalid key"), so the key is a random id
// plus an ASCII-only form of the name. The original name is kept in the
// attachments.filename column, which is what the UI shows.
export function attachmentStorageKey(name: string) {
  return `${crypto.randomUUID()}-${name.replace(/[^A-Za-z0-9._-]/g, "_").slice(-100)}`;
}

async function sendNewTicketNotification(
  adminClient: SupabaseClient,
  mailboxCompany: {
    id: string;
    mailbox_provider: "microsoft" | "imap" | null;
    mailbox_imap_config: { smtpHost: string; smtpPort: number; username: string } | null;
  },
  notificationEmail: string,
  helpdeskUrl: string,
  ticket: { id: string; subject: string; senderName: string | null; senderEmail: string },
) {
  const ticketUrl = `${helpdeskUrl}/dashboard/tickets/${ticket.id}`;
  const openedBy = ticket.senderName
    ? `${ticket.senderName} (${ticket.senderEmail})`
    : ticket.senderEmail;

  const { error } = await sendCompanyMail(
    adminClient,
    mailboxCompany,
    notificationEmail,
    `New ticket: ${ticket.subject}`,
    `<p>A new ticket has been opened: <strong>${ticket.subject}</strong></p><p>Opened by: ${openedBy}</p><p><a href="${ticketUrl}">View ticket</a></p>`,
  );

  // Non-fatal: ticket creation has already succeeded by the time this runs.
  if (error) {
    console.error(`new-ticket notification failed for ${ticket.id}: ${error}`);
  }
}

async function sendOutOfHoursAutoReply(
  adminClient: SupabaseClient,
  mailboxCompany: {
    id: string;
    mailbox_provider: "microsoft" | "imap" | null;
    mailbox_imap_config: { smtpHost: string; smtpPort: number; username: string } | null;
  },
  toEmail: string,
  ticketSubject: string,
  autoReplyBody: string,
) {
  const subject = `We received your message: ${ticketSubject}`;
  const html = `<p>${autoReplyBody.replace(/\n/g, "<br>")}</p>`;

  const { error } = await sendCompanyMail(adminClient, mailboxCompany, toEmail, subject, html);

  // Non-fatal: ticket creation has already succeeded by the time this runs.
  if (error) {
    console.error(`out-of-hours auto-reply failed for ${toEmail}: ${error}`);
  }
}

async function persistAttachments(
  adminClient: SupabaseClient,
  companyId: string,
  ownerPathPrefix: string,
  attachments: IncomingEmailAttachment[],
  row: { ticket_id: string } | { comment_id: string },
) {
  for (const attachment of attachments) {
    let contentHash: string | null = null;

    if (attachment.isInline) {
      contentHash = crypto
        .createHash("sha256")
        .update(attachment.content)
        .digest("hex");

      // A recurring inline image (e.g. a signature/logo baked into every
      // outgoing email from this company's mailbox) already on file for
      // this company — skip it here, but keep processing the rest of this
      // message's attachments normally. First occurrence of any inline
      // image, logo included, still gets attached once.
      const { data: existing } = await adminClient
        .from("attachments")
        .select("id")
        .eq("company_id", companyId)
        .eq("content_hash", contentHash)
        .limit(1)
        .maybeSingle();

      if (existing) continue;
    }

    const path = `${ownerPathPrefix}/${attachmentStorageKey(attachment.filename)}`;

    const { error: uploadError } = await adminClient.storage
      .from("attachments")
      .upload(path, attachment.content, {
        contentType: attachment.mimeType,
        upsert: false,
      });

    // Storage bucket policies (mime type / 25MB size limit) reject
    // disallowed attachments here; skip just that attachment, not the
    // whole ticket/comment.
    if (uploadError) {
      console.error(
        `attachment upload failed for ${attachment.filename} on ${JSON.stringify(row)}: ${uploadError.message}`,
      );
      continue;
    }

    const { error: insertError } = await adminClient.from("attachments").insert({
      ...row,
      company_id: companyId,
      storage_path: path,
      filename: attachment.filename,
      mime_type: attachment.mimeType,
      size: attachment.size,
      content_id: attachment.contentId,
      is_inline: attachment.isInline,
      content_hash: contentHash,
    });

    if (insertError) {
      console.error(
        `attachment row insert failed for ${attachment.filename} on ${JSON.stringify(row)}: ${insertError.message}`,
      );
    }
  }
}

// Postgres ILIKE treats "%" and "_" as wildcards wherever they appear in the
// pattern — and both are legal characters in an email local-part (e.g.
// "john_doe@x.com"). Used unescaped, an ilike("sender_email", ...) lookup
// would also match "john.doe@x.com". Escaping turns the call below into an
// exact, only-case-insensitive comparison. This is a different concern from
// escapeOrValue (src/app/dashboard/tickets/page.tsx), which escapes
// PostgREST .or() filter-string syntax, not ILIKE pattern semantics — don't
// conflate the two.
function escapeIlikeWildcards(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/%/g, "\\%").replace(/_/g, "\\_");
}

// Strips a leading, possibly-repeated Re:/RE:/Fwd:/FW: prefix so a subject
// can be compared across a reply chain. Only handles the Latin conventions
// actually seen in production subjects — no invented support for other
// locales' reply-prefix conventions.
function normalizeSubject(subject: string | null): string {
  let s = (subject ?? "").trim();
  while (/^(re|fwd|fw)\s*:\s*/i.test(s)) {
    s = s.replace(/^(re|fwd|fw)\s*:\s*/i, "");
  }
  return s.toLowerCase();
}

// Looks for a ticket this reply belongs to: Graph conversationId first, then
// IMAP In-Reply-To/References chain, then (see the comment further down) a
// same-sender/same-subject fallback, then a same-watcher/same-subject
// fallback for a Cc'd watcher replying instead of the original sender.
// Picks the earliest ticket in the
// company if more than one somehow shares the same thread signal. A DB error
// here must not be treated as "no match" — that would silently create a
// duplicate ticket for what's actually a reply, so it's surfaced as an
// error instead and the caller skips the message rather than guessing.
//
// A ticket whose own source_message_id equals this email's is excluded from
// matching: that means this is the very message that created the ticket,
// re-fetched on a later poll (Graph's receivedDateTime can lose sub-second
// precision through Postgres, letting the same message pass the "gt cursor"
// filter again — see IncomingEmail.sourceMessageId). Matching it here would
// record it as a reply to itself, duplicating the original body as a fake
// activity entry. Falling through instead lets createTicketFromEmail's own
// (company_id, source_message_id) dedup correctly recognize it as a no-op.
export async function findMatchingTicketId(
  adminClient: SupabaseClient,
  companyId: string,
  email: IncomingEmail,
): Promise<{ ticketId: string | null } | { error: string }> {
  if (email.conversationId) {
    const { data, error } = await adminClient
      .from("tickets")
      .select("id, source_message_id")
      .eq("company_id", companyId)
      .eq("graph_conversation_id", email.conversationId)
      .order("created_at", { ascending: true })
      .limit(1)
      .maybeSingle();
    if (error) return { error: error.message };
    if (data && data.source_message_id !== email.sourceMessageId) {
      return { ticketId: data.id };
    }
  }

  if (email.threadRefs.length > 0) {
    const { data, error } = await adminClient
      .from("tickets")
      .select("id, source_message_id")
      .eq("company_id", companyId)
      .in("source_message_id", email.threadRefs)
      .order("created_at", { ascending: true })
      .limit(1)
      .maybeSingle();
    if (error) return { error: error.message };
    if (data && data.source_message_id !== email.sourceMessageId) {
      return { ticketId: data.id };
    }
  }

  // Last-resort fallback for when neither thread signal above matches: same
  // sender + normalized subject, most-recently-received ticket wins (the
  // opposite of the two tiers above, which take the earliest — with no
  // thread signal at all, a reused subject is presumed to continue whatever
  // conversation is currently active, not resurrect the original one).
  //
  // This exists because a Microsoft-connected company's agent reply that
  // carries an attachment or a Cc can't go out through Graph's native
  // /reply endpoint (the only one that preserves conversationId) — see the
  // comment on sendGraphReply in sendTicketReply.ts. It falls back to
  // /sendMail, a detached new message Exchange is free to assign a
  // different conversationId to, so the customer's next reply matches
  // neither tier above and would otherwise become a duplicate ticket.
  //
  // Closed tickets are excluded: once a ticket is resolved, a same-subject
  // reply weeks later is far more likely to be a new, unrelated issue than
  // a continuation, so it's better to start a fresh ticket than silently
  // reopen a closed one's comment thread.
  //
  // company_id + sender_email filtering happens at the DB level, bounded by
  // limit(10) so a prolific sender's whole history is never scanned; the
  // prefix-stripping comparison has no clean PostgREST equivalent, so it
  // runs in JS against this small bounded set. Self-exclusion is applied
  // across the whole candidate array (not just the top row), since here
  // multiple candidates are possible. An empty/absent subject normalizes to
  // "" and never matches — createTicketFromEmail always stores the literal
  // placeholder "(no subject)" for a blank subject, so subject-less repeats
  // simply fall through to creating their own ticket; no signal is the
  // least reliable signal, not worth guessing on.
  if (email.fromEmail) {
    const { data, error } = await adminClient
      .from("tickets")
      .select("id, subject, source_message_id")
      .eq("company_id", companyId)
      .neq("status", "closed")
      .ilike("sender_email", escapeIlikeWildcards(email.fromEmail))
      .order("received_at", { ascending: false })
      .limit(10);
    if (error) return { error: error.message };

    const incomingSubject = normalizeSubject(email.subject);
    const match = (data ?? []).find(
      (ticket) =>
        ticket.source_message_id !== email.sourceMessageId &&
        normalizeSubject(ticket.subject) === incomingSubject,
    );
    if (match) return { ticketId: match.id };
  }

  // Rescues a watcher's reply (as opposed to the original requester's — see
  // the tier above) from the same conversationId-loss failure mode: a
  // watcher's fromEmail is never equal to ticket.sender_email, so the
  // sender-ilike tier above can't produce candidate rows for them, and a
  // watcher's reply has no thread signal either (Graph loses conversationId
  // on the outbound Cc'd send; the watcher's mail client has no
  // In-Reply-To/References chain to a message it never received directly).
  // Only attempted when the sender-based tier above found nothing, so the
  // common path never pays for this extra round-trip.
  //
  // watcher_emails is a jsonb array of {name, address}; addresses are stored
  // in whatever case they were captured in (agent-typed ~mentions, or parsed
  // from an inbound email's To/Cc header) — never guaranteed lowercase.
  // PostgREST's jsonb containment operator requires exact object-shape+case
  // equality, so it can't reliably match just the address case-insensitively
  // — same reasoning as the subject-prefix comparison above, applied here.
  // There's also no way to pre-filter by watcher email at the DB level
  // cheaply, so this scans more broadly than the sender-scoped tier: bounded
  // to company_id only, capped at limit(25), ordered by received_at desc
  // (most-recently-received wins, same reasoning as the tier above).
  if (email.fromEmail) {
    const { data, error } = await adminClient
      .from("tickets")
      .select("id, subject, source_message_id, watcher_emails")
      .eq("company_id", companyId)
      .neq("status", "closed")
      .order("received_at", { ascending: false })
      .limit(25);
    if (error) return { error: error.message };

    const incomingSubject = normalizeSubject(email.subject);
    const lowerFrom = email.fromEmail.toLowerCase();
    const match = (data ?? []).find((ticket) => {
      if (ticket.source_message_id === email.sourceMessageId) return false;
      if (normalizeSubject(ticket.subject) !== incomingSubject) return false;
      const watchers = (ticket.watcher_emails ?? []) as { address: string }[];
      return watchers.some((w) => w.address.toLowerCase() === lowerFrom);
    });
    if (match) return { ticketId: match.id };
  }

  return { ticketId: null };
}

// A matched agent replying from their own mailbox is both "taking
// ownership" and "actively working" in one step — collapses assignTicket's
// new→pending and addComment's pending→on_process transitions. Closed
// tickets are left alone (same restriction as reassignment in the
// dashboard); the reply still gets recorded as a comment by the caller.
async function autoAssignFromAgentReply(
  adminClient: SupabaseClient,
  companyId: string,
  ticketId: string,
  agentId: string,
) {
  const { data: ticket } = await adminClient
    .from("tickets")
    .select("status, assigned_agent_id")
    .eq("id", ticketId)
    .single();

  if (!ticket || ticket.status === "closed") return;

  const nextStatus =
    ticket.status === "new" || ticket.status === "pending"
      ? "on_process"
      : ticket.status;

  if (ticket.assigned_agent_id !== agentId) {
    await adminClient
      .from("tickets")
      .update({ assigned_agent_id: agentId, status: nextStatus })
      .eq("id", ticketId);

    await adminClient.from("ticket_assignment_log").insert({
      ticket_id: ticketId,
      company_id: companyId,
      changed_by: agentId,
      previous_agent_id: ticket.assigned_agent_id,
      new_agent_id: agentId,
    });
  } else if (ticket.status !== nextStatus) {
    await adminClient
      .from("tickets")
      .update({ status: nextStatus })
      .eq("id", ticketId);
  }
}

// Records an inbound reply as a ticket_comments row instead of a new
// ticket. matchedAgentId set means the sender is a known agent replying
// from their own mailbox (author_id = their profile, non-internal, and
// triggers auto-assignment); null means an external sender (the requester,
// or anyone else on the thread), recorded via external_author_email/name.
async function attachReplyToTicket(
  adminClient: SupabaseClient,
  companyId: string,
  ticketId: string,
  email: IncomingEmail,
  matchedAgentId: string | null,
): Promise<{ commentId: string; duplicate?: false } | { duplicate: true } | { error: string }> {
  const { data: commentRows, error: insertError } = await adminClient
    .from("ticket_comments")
    .upsert(
      {
        ticket_id: ticketId,
        author_id: matchedAgentId,
        external_author_email: matchedAgentId ? null : email.fromEmail,
        external_author_name: matchedAgentId ? null : email.fromName,
        body: email.bodyText || "(empty message)",
        is_internal: false,
        source_message_id: email.sourceMessageId,
      },
      { onConflict: "ticket_id,source_message_id", ignoreDuplicates: true },
    )
    .select("id");

  if (insertError) {
    return { error: insertError.message };
  }
  if (!commentRows || commentRows.length === 0) {
    return { duplicate: true };
  }
  const comment = commentRows[0];

  await persistAttachments(
    adminClient,
    companyId,
    `${companyId}/${comment.id}`,
    email.attachments,
    { comment_id: comment.id },
  );

  if (matchedAgentId) {
    await autoAssignFromAgentReply(adminClient, companyId, ticketId, matchedAgentId);
  }

  return { commentId: comment.id };
}

// Uses the admin (service-role) client — mailbox polling runs unauthenticated
// as a cron job, not on behalf of any signed-in user, so RLS doesn't apply.
export async function createTicketFromEmail(
  adminClient: SupabaseClient,
  companyId: string,
  defaultAgentId: string | null,
  email: IncomingEmail,
  aiSuggestedAgentId: string | null = null,
  category: string | null = null,
  opts: NewTicketNotificationOpts,
  agentEmailMap: AgentEmailMap = new Map(),
): Promise<{ ticketId: string; duplicate?: false } | { duplicate: true } | { error: string }> {
  if (!email.fromEmail) {
    return { error: "Message has no sender address, skipped." };
  }

  const watcherEmails = deriveWatcherEmails(
    email.recipients,
    email.fromEmail,
    opts.mailboxEmail,
    agentEmailMap,
  );

  const { data: ticketRows, error: insertError } = await adminClient
    .from("tickets")
    .upsert(
      {
        company_id: companyId,
        subject: email.subject || "(no subject)",
        sender_email: email.fromEmail,
        sender_name: email.fromName,
        description: email.bodyText || "(empty message)",
        received_at: email.receivedAt,
        status: "new",
        assigned_agent_id: defaultAgentId,
        ai_suggested_agent_id: aiSuggestedAgentId,
        category,
        graph_conversation_id: email.conversationId,
        source_message_id: email.sourceMessageId,
        watcher_emails: watcherEmails,
      },
      { onConflict: "company_id,source_message_id", ignoreDuplicates: true },
    )
    .select("id");

  if (insertError) {
    return { error: insertError.message };
  }
  if (!ticketRows || ticketRows.length === 0) {
    return { duplicate: true };
  }
  const ticket = ticketRows[0];

  await persistAttachments(
    adminClient,
    companyId,
    `${companyId}/${ticket.id}`,
    email.attachments,
    { ticket_id: ticket.id },
  );

  if (opts.notification.enabled && opts.notification.email && opts.helpdeskUrl) {
    await sendNewTicketNotification(
      adminClient,
      {
        id: companyId,
        mailbox_provider: opts.mailboxProvider,
        mailbox_imap_config: opts.mailboxImapConfig,
      },
      opts.notification.email,
      opts.helpdeskUrl,
      {
        id: ticket.id,
        subject: email.subject || "(no subject)",
        senderName: email.fromName,
        senderEmail: email.fromEmail,
      },
    );
  }

  try {
    if (
      opts.workingHoursConfig?.enabled &&
      opts.workingHoursConfig.autoReplyBody &&
      // Never answer an echo of our own auto-reply — that's how loops start.
      !email.subject?.includes("We received your message:") &&
      isOutsideWorkingHours(opts.workingHoursConfig, email.receivedAt, opts.companyTimezone)
    ) {
      await sendOutOfHoursAutoReply(
        adminClient,
        {
          id: companyId,
          mailbox_provider: opts.mailboxProvider,
          mailbox_imap_config: opts.mailboxImapConfig,
        },
        email.fromEmail,
        email.subject || "(no subject)",
        opts.workingHoursConfig.autoReplyBody,
      );
    }
  } catch (err) {
    console.error(`out-of-hours check failed for ticket ${ticket.id}:`, err);
  }

  return { ticketId: ticket.id };
}

// Single entry point mailbox polling should call: matches the message to an
// existing ticket by thread (Graph conversationId or IMAP In-Reply-To/
// References) and records it as an activity comment there; only falls back
// to creating a new ticket when no matching ticket is found.
export async function ingestIncomingEmail(
  adminClient: SupabaseClient,
  companyId: string,
  defaultAgentId: string | null,
  email: IncomingEmail,
  aiSuggestedAgentId: string | null,
  agentEmailMap: AgentEmailMap,
  category: string | null = null,
  opts: NewTicketNotificationOpts,
): Promise<
  | { ticketId: string; matched: true; duplicate?: false }
  | { ticketId: string; matched: false; duplicate?: false }
  | { duplicate: true }
  | { error: string }
> {
  const match = await findMatchingTicketId(adminClient, companyId, email);
  if ("error" in match) return match;

  if (match.ticketId) {
    const matchedTicketId = match.ticketId;
    const matchedAgentId = email.fromEmail
      ? (agentEmailMap.get(email.fromEmail.toLowerCase()) ?? null)
      : null;

    const result = await attachReplyToTicket(
      adminClient,
      companyId,
      matchedTicketId,
      email,
      matchedAgentId,
    );
    if ("commentId" in result) return { ticketId: matchedTicketId, matched: true };
    return result;
  }

  const created = await createTicketFromEmail(
    adminClient,
    companyId,
    defaultAgentId,
    email,
    aiSuggestedAgentId,
    category,
    opts,
    agentEmailMap,
  );
  if ("ticketId" in created) return { ...created, matched: false };
  return created;
}
