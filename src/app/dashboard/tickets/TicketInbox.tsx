import { Suspense } from "react";
import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { Spinner } from "@/components/Spinner";
import type { CompanyAIConfig } from "@/lib/ai/types";
import { STATUS_BADGE_CLASSES } from "@/lib/companyTheme";
import { formatDate, formatTime } from "@/lib/formatDate";
import { resolvePagination } from "@/lib/pagination";
import { countRows } from "@/lib/supabaseRows";
import { companyTicketsQuery } from "@/lib/ticketQuery";
import { toLocalDateString } from "@/lib/timezone";
import { TicketDetail } from "./[id]/TicketDetail";
import { FolderSelect, LinkPending } from "./InboxControls";

const FOLDERS = [
  "mine",
  "unassigned",
  "open",
  "new",
  "pending",
  "on_process",
  "closed",
] as const;
type Folder = (typeof FOLDERS)[number];

type InboxRow = {
  id: string;
  subject: string;
  description: string | null;
  sender_email: string;
  sender_name: string | null;
  status: string;
  assigned_agent_id: string | null;
  received_at: string;
};

export type InboxParams = {
  folder?: string;
  ticket?: string;
  q?: string;
  page?: string;
  suggest?: string;
};

function inboxHref(params: InboxParams) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value) query.set(key, value);
  }
  return `/dashboard/tickets?${query}`;
}

// Email-style view of the tickets: folders, list, reading pane. Everything it
// shows is in the URL. Column layout follows the space the inbox itself has
// (container queries), so it adapts when the app sidebar is collapsed.
// Unlike the table there is no default date range: an old open ticket must
// not disappear from its folder.
export async function TicketInbox({
  supabase,
  companyId,
  userId,
  timezone,
  params,
  agentNames,
}: {
  supabase: SupabaseClient;
  companyId: string;
  userId: string;
  timezone: string;
  params: InboxParams;
  agentNames: Promise<Map<string, string>>;
}) {
  const t = await getTranslations();
  // With dir="auto": cuts the end of the text in its own direction (English
  // in the Arabic UI and the reverse) but keeps the row's alignment.
  const truncate =
    (await getLocale()) === "ar" ? "truncate text-right" : "truncate text-left";
  const folder: Folder = FOLDERS.find((f) => f === params.folder) ?? "open";
  const search = params.q?.trim() || undefined;

  const folderQuery = (
    name: Folder,
    columns: string,
    count?: { count: "exact"; head: true },
  ) => {
    const query = companyTicketsQuery(supabase, companyId, columns, { count, search });
    switch (name) {
      case "mine":
        return query.neq("status", "closed").eq("assigned_agent_id", userId);
      case "unassigned":
        return query.neq("status", "closed").is("assigned_agent_id", null);
      case "open":
        return query.neq("status", "closed");
      default:
        return query.eq("status", name);
    }
  };

  const [counts, { data: company }] = await Promise.all([
    Promise.all(
      FOLDERS.map((f) => countRows(folderQuery(f, "id", { count: "exact", head: true }))),
    ),
    supabase.from("companies").select("company_ai_config").eq("id", companyId).single(),
  ]);
  const countOf = (f: Folder) => counts[FOLDERS.indexOf(f)];
  const total = countOf(folder);
  const { page, totalPages, start, end } = resolvePagination(total, params.page);

  const [{ data: rowData }, agentNameById] = await Promise.all([
    end > start
      ? folderQuery(
          folder,
          "id, subject, description, sender_email, sender_name, status, assigned_agent_id, received_at",
        )
          .order("received_at", { ascending: false })
          .order("id", { ascending: false })
          .range(start, end - 1)
      : Promise.resolve({ data: [] }),
    agentNames,
  ]);
  const rows = (rowData ?? []) as unknown as InboxRow[];

  const { data: unread } = rows.length
    ? await supabase
        .from("ticket_notifications")
        .select("ticket_id")
        .eq("agent_id", userId)
        .is("read_at", null)
        .in(
          "ticket_id",
          rows.map((r) => r.id),
        )
    : { data: [] };
  const unreadIds = new Set((unread ?? []).map((n) => n.ticket_id));

  const aiEnabled = Boolean((company?.company_ai_config as CompanyAIConfig | null)?.enabled);
  const list = { folder, q: search, page: page > 1 ? String(page) : undefined };
  const selected = params.ticket;
  const today = toLocalDateString(new Date().toISOString(), timezone);

  const folders = FOLDERS.map((f) => ({
    value: f,
    name: f === "mine" || f === "unassigned" || f === "open" ? t(`inbox.folders.${f}`) : t(`status.${f}`),
    count: countOf(f),
    href: inboxHref({ folder: f, q: search }),
  }));

  const pageLink =
    "rounded-[8px] border border-border bg-surface px-2 py-1 text-xs font-semibold text-ink hover:bg-surface-alt";

  return (
    <div data-wide className="@container">
      <div className="grid overflow-hidden rounded-2xl border border-border bg-surface shadow-card @2xl:h-[calc(100dvh-13rem)] @2xl:min-h-[30rem] @2xl:grid-cols-[17rem_minmax(0,1fr)] @5xl:grid-cols-[11rem_20rem_minmax(0,1fr)]">
        <nav
          aria-label={t("inbox.folders.label")}
          className="hidden space-y-0.5 overflow-y-auto border-e border-border bg-surface-alt p-2 @5xl:block"
        >
          {folders.map((f) => (
            <Link
              key={f.value}
              href={f.href}
              prefetch={false}
              aria-current={f.value === folder ? "page" : undefined}
              className={`flex items-center justify-between gap-2 rounded-lg px-3 py-2 text-[13px] font-semibold ${
                f.value === folder ? "bg-primary text-white" : "text-ink hover:bg-border/50"
              } ${f.value === "new" ? "mt-3" : ""}`}
            >
              <span className="min-w-0 truncate">{f.name}</span>
              <span className={`tabular-nums ${f.value === folder ? "" : "text-ink-sub"}`}>
                {f.count}
              </span>
            </Link>
          ))}
        </nav>

        <section
          aria-label={t("inbox.list")}
          className={`min-h-0 min-w-0 flex-col border-border @2xl:flex @2xl:border-e ${selected ? "hidden" : "flex"}`}
        >
          <div className="space-y-2 border-b border-border p-3">
            <div className="@5xl:hidden">
              <FolderSelect
                label={t("inbox.folders.label")}
                value={folder}
                options={folders.map((f) => ({
                  value: f.value,
                  label: `${f.name} (${f.count})`,
                  href: f.href,
                }))}
              />
            </div>
            <form>
              <input type="hidden" name="folder" value={folder} />
              <input
                key={search}
                name="q"
                type="search"
                defaultValue={search}
                aria-label={t("dashboard.search")}
                placeholder={t("dashboard.searchPlaceholder")}
                className="w-full rounded-[10px] border border-border bg-surface-alt px-3 py-2 text-[13px] text-ink placeholder:text-ink-sub"
              />
            </form>
            {search && (
              <Link
                href={inboxHref({ folder })}
                className="inline-block text-xs font-semibold text-ink-sub hover:underline"
              >
                {t("dashboard.clearSearch")}
              </Link>
            )}
          </div>

          {/* Keyed so another folder, page or search starts at the top, while
              opening a ticket keeps the scroll position. */}
          <ul
            key={`${folder}:${page}:${search ?? ""}`}
            className="min-h-0 flex-1 divide-y divide-border overflow-y-auto"
          >
            {rows.map((row) => {
              const isNew = row.status === "new";
              const isSelected = row.id === selected;
              return (
                <li key={row.id}>
                  <Link
                    href={inboxHref({ ...list, ticket: row.id })}
                    scroll={false}
                    prefetch={false}
                    aria-current={isSelected ? "true" : undefined}
                    className={`block space-y-1 border-s-[3px] px-3 py-3 text-[13px] ${
                      isSelected
                        ? "border-primary bg-primary-soft"
                        : "border-transparent hover:bg-surface-alt"
                    }`}
                  >
                    <span className="flex items-center gap-2">
                      {unreadIds.has(row.id) && (
                        <span className="h-2 w-2 shrink-0 rounded-full bg-primary">
                          <span className="sr-only">{t("inbox.unread")}</span>
                        </span>
                      )}
                      <span
                        dir="auto"
                        className={`min-w-0 flex-1 ${truncate} text-ink ${isNew ? "font-extrabold" : "font-medium"}`}
                      >
                        {row.sender_name ?? row.sender_email}
                      </span>
                      <LinkPending />
                      <bdi className="shrink-0 text-xs text-ink-sub">
                        {toLocalDateString(row.received_at, timezone) === today
                          ? formatTime(row.received_at, timezone)
                          : formatDate(row.received_at, timezone)}
                      </bdi>
                    </span>
                    <span
                      dir="auto"
                      className={`block ${truncate} text-ink ${isNew ? "font-bold" : ""}`}
                    >
                      {row.subject}
                    </span>
                    <span dir="auto" className={`block ${truncate} text-ink-sub`}>
                      {row.description?.slice(0, 140)}
                    </span>
                    <span className="flex items-center justify-between gap-2 pt-0.5">
                      <span
                        className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${STATUS_BADGE_CLASSES[row.status]}`}
                      >
                        {t(`status.${row.status}`)}
                      </span>
                      <span className="min-w-0 truncate text-xs text-ink-sub">
                        {row.assigned_agent_id
                          ? (agentNameById.get(row.assigned_agent_id) ?? "—")
                          : t("tickets.unassigned")}
                      </span>
                    </span>
                  </Link>
                </li>
              );
            })}
            {rows.length === 0 && (
              <li className="px-4 py-10 text-center text-sm text-ink-sub">
                {t("dashboard.noTickets")}
              </li>
            )}
          </ul>

          {totalPages > 1 && (
            <div className="flex items-center justify-between gap-2 border-t border-border px-3 py-2">
              <span className="text-xs text-ink-sub">
                {t("inbox.range", { from: start + 1, to: end, total })}
              </span>
              <span className="flex gap-1">
                {page > 1 && (
                  <Link
                    href={inboxHref({ ...list, page: String(page - 1) })}
                    prefetch={false}
                    className={pageLink}
                  >
                    {t("pagination.prev")}
                  </Link>
                )}
                {page < totalPages && (
                  <Link
                    href={inboxHref({ ...list, page: String(page + 1) })}
                    prefetch={false}
                    className={pageLink}
                  >
                    {t("pagination.next")}
                  </Link>
                )}
              </span>
            </div>
          )}
        </section>

        <section
          aria-label={t("inbox.pane")}
          className={`min-h-0 min-w-0 flex-col @2xl:flex ${selected ? "flex" : "hidden"}`}
        >
          {selected ? (
            <>
              <div className="flex items-center justify-between gap-3 border-b border-border px-5 py-2.5 text-[13px] font-bold">
                <Link
                  href={inboxHref(list)}
                  prefetch={false}
                  className="text-ink-sub hover:text-ink @2xl:hidden"
                >
                  <span aria-hidden className="inline-block rtl:rotate-180">←</span>{" "}
                  {t("tickets.back")}
                </Link>
                <Link
                  href={`/dashboard/tickets/${selected}`}
                  prefetch={false}
                  className="ms-auto text-primary hover:underline"
                >
                  {t("inbox.openFull")}
                </Link>
              </div>
              {/* Keyed by ticket: a half-written reply must never carry over
                  to another ticket's form. */}
              <div key={selected} className="min-h-0 flex-1 overflow-y-auto">
                <Suspense
                  fallback={
                    <div className="flex justify-center p-10" aria-busy="true">
                      <Spinner className="h-6 w-6 text-ink-sub" />
                    </div>
                  }
                >
                  <TicketDetail
                    ticketId={selected}
                    layout="pane"
                    suggest={params.suggest === "1"}
                    suggestHref={
                      aiEnabled
                        ? inboxHref({ ...list, ticket: selected, suggest: "1" })
                        : undefined
                    }
                  />
                </Suspense>
              </div>
            </>
          ) : (
            <p className="m-auto p-8 text-sm text-ink-sub">{t("inbox.empty")}</p>
          )}
        </section>
      </div>
    </div>
  );
}
