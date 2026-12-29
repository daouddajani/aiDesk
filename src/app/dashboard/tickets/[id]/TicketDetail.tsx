import { notFound, redirect } from "next/navigation";
import Link from "next/link";
import { Suspense } from "react";
import { getTranslations } from "next-intl/server";
import { createClient } from "@/lib/supabase/server";
import { getCurrentProfile, getCurrentUser } from "@/lib/currentUser";
import { createAdminClient } from "@/lib/supabase/admin";
import { buildAgentNameMap } from "@/lib/agentNames";
import { getInitials } from "@/lib/initials";
import { getAIProviderForCompany, type SuggestedAnswer } from "@/lib/ai";
import { formatDuration } from "@/lib/duration";
import { formatDateTime } from "@/lib/formatDate";
import { textDir } from "@/lib/textDir";
import { getCompanyTimezone } from "@/lib/companyTimezone";
import { TakeOwnershipButton } from "./TakeOwnershipButton";
import { ReassignTicketForm } from "./ReassignTicketForm";
import { loadCompanyTags } from "@/lib/companyTags";
import { EditCategoryForm } from "./EditCategoryForm";
import { CommentForm } from "./CommentForm";
import { CloseTicketForm } from "./CloseTicketForm";
import { ReopenTicketForm } from "./ReopenTicketForm";
import { ArchiveTicketForm } from "./ArchiveTicketForm";
import { AddReminderForm } from "./AddReminderForm";
import { TicketTimer } from "./TicketTimer";
import { DeleteCommentButton } from "./DeleteCommentButton";
import { STATUS_BADGE_CLASSES } from "@/lib/companyTheme";
import { Spinner } from "@/components/Spinner";

const CARD_SHADOW = "shadow-card";

// Renders a comment body, replacing "@[Name](agentId)" mention tokens with
// a highlighted span (the name is re-resolved live via agentNameById so a
// later rename still displays correctly, falling back to the embedded name
// for an agent that no longer exists).
const MENTION_RENDER_PATTERN = /@\[([^\]]+)\]\(([0-9a-fA-F-]{36})\)/g;

function renderCommentBody(
  body: string,
  agentNameById: Map<string, string>,
): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  let lastIndex = 0;
  let key = 0;

  for (const match of body.matchAll(MENTION_RENDER_PATTERN)) {
    const [full, embeddedName, agentId] = match;
    const index = match.index ?? 0;
    if (index > lastIndex) {
      nodes.push(body.slice(lastIndex, index));
    }
    nodes.push(
      <strong key={`mention-${key++}`} className="font-bold text-primary">
        @{agentNameById.get(agentId) ?? embeddedName}
      </strong>,
    );
    lastIndex = index + full.length;
  }
  if (lastIndex < body.length) {
    nodes.push(body.slice(lastIndex));
  }
  return nodes;
}

type Attachment = {
  id: string;
  filename: string;
  mime_type: string;
  size: number;
  storage_path: string;
};

async function SuggestedAnswers({
  companyId,
  ticketId,
  text,
  showEmpty,
}: {
  companyId: string;
  ticketId: string;
  text: string;
  // The pane loads this on request, so finding nothing needs an answer.
  showEmpty: boolean;
}) {
  let suggestedAnswers: SuggestedAnswer[] = [];
  try {
    const aiProvider = await getAIProviderForCompany(
      createAdminClient(),
      companyId,
    );
    if (aiProvider) {
      suggestedAnswers = await aiProvider.suggestAnswer(
        await createClient(),
        companyId,
        text,
        ticketId,
      );
    }
  } catch {
    suggestedAnswers = [];
  }

  const t = await getTranslations();
  if (suggestedAnswers.length === 0) {
    return showEmpty ? (
      <p className="text-[13px] text-ink-sub">
        {t("tickets.suggestedAnswers.none")}
      </p>
    ) : null;
  }

  return (
    <div
      className={`rounded-2xl border border-border bg-surface p-5 ${CARD_SHADOW}`}
    >
      <h2 className="mb-3 text-[13px] font-extrabold tracking-wide text-ink-sub uppercase">
        {t("tickets.suggestedAnswers.title")}
      </h2>
      <div className="space-y-3">
        {suggestedAnswers.map((answer) => (
          <Link
            key={answer.ticketId}
            href={`/dashboard/tickets/${answer.ticketId}`}
            className="block rounded-xl bg-surface-alt p-3 text-[12.5px] leading-relaxed hover:bg-border/40"
          >
            <p className="font-semibold text-ink">{answer.subject}</p>
            <p className="mt-1 text-[11px] font-bold tracking-wide text-ink-sub uppercase">
              {t("tickets.suggestedAnswers.solutionLabel")}
            </p>
            <p className="line-clamp-2 whitespace-pre-wrap text-ink-sub">
              {answer.solutionText}
            </p>
          </Link>
        ))}
      </div>
    </div>
  );
}

function AttachmentPreview({
  filename,
  url,
  mimeType,
}: {
  filename: string;
  url: string | null;
  mimeType: string;
}) {
  if (!url) {
    return <>{filename}</>;
  }

  if (mimeType.startsWith("image/")) {
    return (
      <a href={url} target="_blank" rel="noopener noreferrer">
        <img
          src={url}
          alt={filename}
          loading="lazy"
          className="max-h-48 rounded-lg border border-border object-contain"
        />
      </a>
    );
  }

  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      className="font-medium text-primary hover:underline"
    >
      {filename}
    </a>
  );
}

function MetaRow({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex items-center justify-between py-2 text-[13px]">
      <span className="font-semibold text-ink-sub">{label}</span>
      <span className="text-ink">{children}</span>
    </div>
  );
}

type TimeEntry = {
  id: string;
  agent_id: string;
  started_at: string;
  ended_at: string | null;
};

// A currently-running entry (ended_at null) counts its elapsed time up to
// `now`. The caller's own running entry is ticked live client-side instead,
// so it's passed in as `excludeEntryId` to avoid double-counting.
function summarizeTimeEntries(
  entries: TimeEntry[],
  excludeEntryId: string | undefined,
  agentNameById: Map<string, string>,
  unnamedLabel: string,
) {
  const now = Date.now();
  const seconds = (entry: TimeEntry) => {
    const start = new Date(entry.started_at).getTime();
    const end = entry.ended_at ? new Date(entry.ended_at).getTime() : now;
    return Math.max(0, (end - start) / 1000);
  };

  const staticTotalSeconds = entries.reduce(
    (sum, entry) => (entry.id === excludeEntryId ? sum : sum + seconds(entry)),
    0,
  );

  const perAgentSeconds = new Map<string, number>();
  for (const entry of entries) {
    perAgentSeconds.set(
      entry.agent_id,
      (perAgentSeconds.get(entry.agent_id) ?? 0) + seconds(entry),
    );
  }
  const timeByAgent = [...perAgentSeconds.entries()]
    .map(([agentId, secs]) => ({
      agentId,
      name: agentNameById.get(agentId) ?? unnamedLabel,
      seconds: secs,
    }))
    .sort((a, b) => b.seconds - a.seconds);

  return { staticTotalSeconds, timeByAgent };
}

// One ticket with everything an agent can do on it. "page" is the full
// /dashboard/tickets/[id] layout; "pane" is the inbox view's reading pane:
// one column, with the side cards folded into "Ticket details" and the AI
// suggestions loaded only on request (each lookup is a billed API call).
export async function TicketDetail({
  ticketId: id,
  layout,
  suggest = false,
  suggestHref,
}: {
  ticketId: string;
  layout: "page" | "pane";
  suggest?: boolean;
  suggestHref?: string;
}) {
  const isPane = layout === "pane";
  const t = await getTranslations();
  const supabase = await createClient();
  const user = await getCurrentUser();

  if (!user) {
    redirect("/login");
  }

  const profile = await getCurrentProfile();

  if (
    (profile?.role !== "company_admin" &&
      profile?.role !== "company_agent" &&
      profile?.role !== "supervisor") ||
    !profile.company_id
  ) {
    redirect("/login");
  }

  const { data: ticket } = await supabase
    .from("tickets")
    .select(
      "id, subject, sender_email, sender_name, description, status, assigned_agent_id, ai_suggested_agent_id, received_at, solution_text, archived_at, watcher_emails, category, category_confirmed_at",
    )
    .eq("id", id)
    .single();

  if (!ticket) {
    if (!isPane) notFound();
    return (
      <p className="p-8 text-center text-sm text-ink-sub">
        {t("inbox.notFound")}
      </p>
    );
  }

  const [
    { data: comments },
    { data: ticketAttachments },
    { data: agents },
    { data: assignmentLog },
    { data: timeEntries },
    timezone,
    companyTags,
  ] = await Promise.all([
    supabase
      .from("ticket_comments")
      .select(
        "id, author_id, external_author_email, external_author_name, body, is_internal, created_at",
      )
      .eq("ticket_id", id)
      .order("created_at", { ascending: true }),
    supabase
      .from("attachments")
      .select("id, filename, mime_type, size, storage_path")
      .eq("ticket_id", id),
    supabase
      .from("profiles")
      .select("id, full_name, disabled")
      .eq("company_id", profile.company_id),
    supabase
      .from("ticket_assignment_log")
      .select("id, changed_by, previous_agent_id, new_agent_id, created_at")
      .eq("ticket_id", id)
      .order("created_at", { ascending: false }),
    supabase
      .from("ticket_time_entries")
      .select("id, agent_id, started_at, ended_at")
      .eq("ticket_id", id),
    getCompanyTimezone(supabase, profile.company_id),
    profile.role === "company_admin"
      ? loadCompanyTags(supabase, profile.company_id).catch(() => [])
      : [],
  ]);

  const commentIds = (comments ?? []).map((c) => c.id);
  const [{ data: commentAttachments }, agentNameById] = await Promise.all([
    commentIds.length
      ? supabase
          .from("attachments")
          .select("id, comment_id, filename, mime_type, size, storage_path")
          .in("comment_id", commentIds)
      : Promise.resolve({
          data: [] as (Attachment & { comment_id: string })[],
        }),
    buildAgentNameMap(agents ?? []),
  ]);

  // One signing call for every attachment on the page, instead of one
  // round trip per file.
  const allPaths = [
    ...(ticketAttachments ?? []).map((a) => a.storage_path),
    ...(commentAttachments ?? []).map((a) => a.storage_path),
  ];
  const { data: signed } = allPaths.length
    ? await supabase.storage
        .from("attachments")
        .createSignedUrls(allPaths, 3600)
    : { data: [] };
  const urlByPath = new Map(
    (signed ?? []).map((s) => [s.path, s.signedUrl ?? null] as const),
  );

  const myRunningEntry = (timeEntries ?? []).find(
    (entry) => entry.agent_id === user.id && !entry.ended_at,
  );

  const { staticTotalSeconds, timeByAgent } = summarizeTimeEntries(
    timeEntries ?? [],
    myRunningEntry?.id,
    agentNameById,
    t("common.unnamed"),
  );

  const ticketAttachmentLinks = (ticketAttachments ?? []).map((a) => ({
    ...a,
    url: urlByPath.get(a.storage_path) ?? null,
  }));

  const commentAttachmentsByCommentId = new Map<
    string,
    { filename: string; url: string | null; mimeType: string }[]
  >();
  for (const a of commentAttachments ?? []) {
    const url = urlByPath.get(a.storage_path) ?? null;
    const list = commentAttachmentsByCommentId.get(a.comment_id) ?? [];
    list.push({ filename: a.filename, url, mimeType: a.mime_type });
    commentAttachmentsByCommentId.set(a.comment_id, list);
  }

  const watcherEmails = (ticket.watcher_emails ?? []) as {
    name: string | null;
    address: string;
  }[];

  const actions = (
    <>
      {!ticket.archived_at && ticket.status !== "closed" && (
        <>
          <TakeOwnershipButton
            ticketId={ticket.id}
            disabled={ticket.assigned_agent_id === user.id}
          />
          <CloseTicketForm ticketId={ticket.id} />
          <AddReminderForm ticketId={ticket.id} />
        </>
      )}
      {!ticket.archived_at && ticket.status === "closed" && (
        <ReopenTicketForm ticketId={ticket.id} />
      )}
      {!ticket.archived_at && profile.role === "company_admin" && (
        <ArchiveTicketForm ticketId={ticket.id} />
      )}
    </>
  );

  const timer = (
    <TicketTimer
      ticketId={ticket.id}
      isRunningForMe={Boolean(myRunningEntry)}
      runningStartedAt={myRunningEntry?.started_at ?? null}
      staticTotalSeconds={staticTotalSeconds}
      canStart={ticket.status !== "closed"}
    />
  );

  const pageHeader = (
    <>
      <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="text-[13px] text-ink-sub">{ticket.sender_email}</div>
          <h1 className="mt-1 text-[21px] font-extrabold text-ink">
            {ticket.subject}
          </h1>
          {watcherEmails.length > 0 && (
            <div className="mt-1 text-[12px] text-ink-sub">
              {t("tickets.watchers")}{" "}
              {watcherEmails.map((w) => w.address).join(", ")}
            </div>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">{actions}</div>
      </div>

      <div className="mb-5">{timer}</div>
    </>
  );

  const thread = (
    <>
      <div
        dir={isPane ? textDir(ticket.description ?? "") : undefined}
        className={`mb-6 text-[13.5px] leading-relaxed whitespace-pre-wrap text-ink ${
          isPane ? "" : "rounded-xl bg-surface-alt p-4"
        }`}
      >
        {ticket.description}
      </div>

      {ticketAttachmentLinks.length > 0 && (
        <div className="mb-6 space-y-1.5">
          <h2 className="text-[13px] font-bold text-ink-sub">
            {t("tickets.attachments")}
          </h2>
          <ul className="space-y-1 text-sm">
            {ticketAttachmentLinks.map((a) => (
              <li key={a.id}>
                <AttachmentPreview
                  filename={a.filename}
                  url={a.url}
                  mimeType={a.mime_type}
                />
              </li>
            ))}
          </ul>
        </div>
      )}

      {ticket.status === "closed" && ticket.solution_text && (
        <div className="mb-6 rounded-xl bg-success-soft p-4 text-[13.5px] text-ink">
          <span className="font-bold text-success">
            {t("tickets.solution")}{" "}
          </span>
          {ticket.solution_text}
        </div>
      )}

      <h2 className="mb-3.5 text-[13px] font-extrabold tracking-wide text-ink-sub uppercase">
        {t("tickets.activity")}
      </h2>
      <div className="space-y-4">
        {(comments ?? []).map((comment) => {
          const authorName = comment.author_id
            ? (agentNameById.get(comment.author_id) ?? t("common.unnamed"))
            : (comment.external_author_name ??
              comment.external_author_email ??
              ticket.sender_email);
          return (
            <div key={comment.id} className="flex gap-3">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[9px] bg-ink-sub text-[11px] font-bold text-white">
                {getInitials(authorName)}
              </div>
              <div
                className={`flex-1 rounded-xl p-3.5 text-[13.5px] ${
                  comment.is_internal ? "bg-warning-soft" : "bg-surface-alt"
                }`}
              >
                <div className="mb-1 flex flex-wrap items-center justify-between gap-2 text-xs text-ink-sub">
                  <span>
                    <b className="text-ink">{authorName}</b>
                    {comment.is_internal
                      ? ` · ${t("tickets.internalNoteTag")}`
                      : ""}
                  </span>
                  <span className="flex items-center gap-2">
                    {formatDateTime(comment.created_at, timezone)}
                    {profile.role === "company_admin" && (
                      <DeleteCommentButton
                        ticketId={ticket.id}
                        commentId={comment.id}
                      />
                    )}
                  </span>
                </div>
                <p
                  dir={isPane ? textDir(comment.body) : undefined}
                  className="leading-relaxed whitespace-pre-wrap text-ink"
                >
                  {renderCommentBody(comment.body, agentNameById)}
                </p>
                {commentAttachmentsByCommentId.get(comment.id)?.map((a) => (
                  <div key={a.filename} className="mt-2 text-xs">
                    <AttachmentPreview
                      filename={a.filename}
                      url={a.url}
                      mimeType={a.mimeType}
                    />
                  </div>
                ))}
              </div>
            </div>
          );
        })}
        {(comments ?? []).length === 0 && (
          <p className="text-sm text-ink-sub">{t("tickets.noActivity")}</p>
        )}
      </div>

      <div className="mt-6">
        <CommentForm
          ticketId={ticket.id}
          agentOptions={(agents ?? [])
            .filter((a) => !a.disabled)
            .map((a) => ({
              id: a.id,
              name: agentNameById.get(a.id) ?? t("common.unnamed"),
            }))}
        />
      </div>
    </>
  );

  // Streamed in after the rest of the ticket: the AI lookup (an embeddings
  // API call) shouldn't hold up the whole view.
  const suggestions = (
    <Suspense
      fallback={isPane ? <Spinner className="h-4 w-4 text-ink-sub" /> : null}
    >
      <SuggestedAnswers
        companyId={profile.company_id}
        ticketId={ticket.id}
        text={`${ticket.subject}\n\n${ticket.description}`}
        showEmpty={isPane}
      />
    </Suspense>
  );

  const metaCard = (
    <div
      className={`rounded-2xl border border-border bg-surface p-5 ${CARD_SHADOW}`}
    >
      <MetaRow label={t("dashboard.table.status")}>
        <span
          className={`inline-flex items-center rounded-full px-2.5 py-1 text-xs font-semibold ${STATUS_BADGE_CLASSES[ticket.status]}`}
        >
          {t(`status.${ticket.status}`)}
        </span>
        {ticket.archived_at && (
          <span className="ms-2 inline-flex items-center rounded-full bg-danger-soft px-2.5 py-1 text-xs font-semibold text-danger">
            {t("tickets.archivedBadge")}
          </span>
        )}
      </MetaRow>
      <MetaRow label={t("dashboard.table.assignedTo")}>
        {ticket.assigned_agent_id
          ? (agentNameById.get(ticket.assigned_agent_id) ?? "—")
          : t("tickets.unassigned")}
      </MetaRow>
      {ticket.status !== "closed" && (
        <div className="pb-2">
          <ReassignTicketForm
            ticketId={ticket.id}
            currentAgentId={ticket.assigned_agent_id}
            agentOptions={(agents ?? [])
              .filter((a) => !a.disabled)
              .map((a) => ({
                id: a.id,
                name: agentNameById.get(a.id) ?? t("common.unnamed"),
              }))}
          />
        </div>
      )}
      {profile.role === "company_admin" && (
        <>
          <div className="my-1.5 h-px bg-border" />
          <MetaRow label={t("tickets.category.label")}>
            {ticket.category ?? t("tickets.category.uncategorized")}
          </MetaRow>
          <div className="pb-2">
            <EditCategoryForm
              key={ticket.category ?? ""}
              ticketId={ticket.id}
              category={ticket.category}
              confirmed={Boolean(ticket.category_confirmed_at)}
              tagListId="company-tags"
            />
            <datalist id="company-tags">
              {companyTags.map(({ tag }) => (
                <option key={tag} value={tag} />
              ))}
            </datalist>
          </div>
        </>
      )}
      {!ticket.assigned_agent_id && ticket.ai_suggested_agent_id && (
        <MetaRow label={t("tickets.aiSuggestedAgent")}>
          {agentNameById.get(ticket.ai_suggested_agent_id) ?? "—"}
        </MetaRow>
      )}
      <div className="my-1.5 h-px bg-border" />
      <MetaRow label={t("dashboard.table.requester")}>
        {ticket.sender_name ?? ticket.sender_email}
      </MetaRow>
      <MetaRow label={t("dashboard.table.received")}>
        {formatDateTime(ticket.received_at, timezone)}
      </MetaRow>
    </div>
  );

  const historyCards = (
    <>
      {(assignmentLog ?? []).length > 0 && (
        <div
          className={`rounded-2xl border border-border bg-surface p-5 ${CARD_SHADOW}`}
        >
          <h2 className="mb-3 text-[13px] font-extrabold tracking-wide text-ink-sub uppercase">
            {t("tickets.assignmentHistory.title")}
          </h2>
          <div className="space-y-3">
            {(assignmentLog ?? []).map((entry) => (
              <div key={entry.id} className="text-[12.5px] leading-relaxed">
                <p className="text-ink">
                  {t("tickets.assignmentHistory.entry", {
                    changedBy:
                      agentNameById.get(entry.changed_by) ??
                      t("common.unnamed"),
                    from: entry.previous_agent_id
                      ? (agentNameById.get(entry.previous_agent_id) ??
                        t("common.unnamed"))
                      : t("tickets.unassigned"),
                    to:
                      agentNameById.get(entry.new_agent_id) ??
                      t("common.unnamed"),
                  })}
                </p>
                <p className="text-ink-sub">
                  {formatDateTime(entry.created_at, timezone)}
                </p>
              </div>
            ))}
          </div>
        </div>
      )}

      {timeByAgent.length > 0 && (
        <div
          className={`rounded-2xl border border-border bg-surface p-5 ${CARD_SHADOW}`}
        >
          <h2 className="mb-3 text-[13px] font-extrabold tracking-wide text-ink-sub uppercase">
            {t("tickets.timeDetails.title")}
          </h2>
          <div className="space-y-2">
            {timeByAgent.map((row) => (
              <div
                key={row.agentId}
                className="flex items-center justify-between text-[13px]"
              >
                <span className="text-ink">{row.name}</span>
                <span className="font-semibold text-ink-sub">
                  {formatDuration(row.seconds)}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </>
  );

  if (isPane) {
    return (
      <>
        {/* Sizes only the trigger buttons, not the ones inside their dialogs. */}
        <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border bg-surface-alt px-5 py-2 [&>button]:px-3 [&>button]:py-1.5 [&>button]:text-[13px] [&>form>button]:px-3 [&>form>button]:py-1.5 [&>form>button]:text-[13px]">
          {actions}
          <Link
            href={`/dashboard/tickets/${ticket.id}`}
            prefetch={false}
            className="ms-auto text-[13px] font-bold text-primary hover:underline"
          >
            {t("inbox.openFull")}
          </Link>
        </div>
        <div className="min-h-0 flex-1 space-y-6 overflow-y-auto p-5">
          <header className="space-y-4 border-b border-border pb-4">
            <h2 className="text-[19px] font-extrabold text-ink">
              <bdi dir={textDir(ticket.subject)}>{ticket.subject}</bdi>
            </h2>
            <div className="flex flex-wrap items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary text-[13px] font-bold text-white">
                {getInitials(ticket.sender_name ?? ticket.sender_email)}
              </div>
              <div className="min-w-48 flex-1 text-[13px] text-ink-sub">
                <p className="text-sm font-bold text-ink">
                  <bdi>{ticket.sender_name ?? ticket.sender_email}</bdi>
                </p>
                {ticket.sender_name && (
                  <p className="break-words">
                    <bdi>{ticket.sender_email}</bdi>
                  </p>
                )}
                {watcherEmails.length > 0 && (
                  <p className="text-xs break-words">
                    {t("tickets.watchers")}{" "}
                    <bdi>{watcherEmails.map((w) => w.address).join(", ")}</bdi>
                  </p>
                )}
              </div>
              <div className="flex flex-col gap-2 @2xl:items-end">
                <bdi className="text-xs text-ink-sub">
                  {formatDateTime(ticket.received_at, timezone)}
                </bdi>
                {timer}
              </div>
            </div>
          </header>
          <div>{thread}</div>
          {ticket.status !== "closed" &&
            (suggest
              ? suggestions
              : suggestHref && (
                  <Link
                    href={suggestHref}
                    scroll={false}
                    prefetch={false}
                    className="inline-block text-[13px] font-bold text-primary hover:underline"
                  >
                    {t("inbox.showSuggestions")}
                  </Link>
                ))}
          <details className="group border-t border-border pt-4">
            <summary className="cursor-pointer text-[13.5px] font-bold text-ink">
              {t("inbox.details")}
            </summary>
            <div className="mt-4 flex flex-col gap-5">
              {metaCard}
              {historyCards}
            </div>
          </details>
        </div>
      </>
    );
  }

  return (
    <div className="space-y-4">
      <Link
        href="/dashboard/tickets"
        className="inline-block text-[13.5px] font-bold text-ink-sub hover:text-ink"
      >
        ← {t("tickets.back")}
      </Link>

      <div className="grid items-start gap-5 lg:grid-cols-[1.7fr_1fr]">
        <div
          className={`rounded-2xl border border-border bg-surface p-6 ${CARD_SHADOW}`}
        >
          {pageHeader}
          {thread}
        </div>
        <div className="flex flex-col gap-5">
          {metaCard}
          {ticket.status !== "closed" && suggestions}
          {historyCards}
        </div>
      </div>
    </div>
  );
}
