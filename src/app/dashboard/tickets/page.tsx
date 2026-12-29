import { redirect } from "next/navigation";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { createClient } from "@/lib/supabase/server";
import { getCurrentProfile, getCurrentUser } from "@/lib/currentUser";
import { buildAgentNameMap } from "@/lib/agentNames";
import { formatDuration } from "@/lib/duration";
import { formatDateTime } from "@/lib/formatDate";
import { getCompanyTimezone } from "@/lib/companyTimezone";
import {
  daysAgoLocalDateString,
  localDateStringToUtcISO,
  todayLocalDateString,
} from "@/lib/timezone";
import { resolvePagination } from "@/lib/pagination";
import { countRows } from "@/lib/supabaseRows";
import { TicketPagination } from "@/components/TicketPagination";
import { TicketsRefreshButton } from "@/components/TicketsRefreshButton";
import { TicketsAutoRefresh } from "@/components/TicketsAutoRefresh";
import { companyTicketsQuery } from "@/lib/ticketQuery";
import { getTicketViewCookie } from "@/lib/ticketView";
import { NewTicketForm } from "./NewTicketForm";
import { TicketInbox } from "./TicketInbox";
import { ViewSwitch } from "./ViewSwitch";
import { STATUS_BADGE_CLASSES } from "@/lib/companyTheme";

const STATUS_VALUES = ["new", "pending", "on_process", "closed"] as const;

function buildHref(
  base: string,
  params: {
    status?: string;
    mine?: string;
    agentId?: string;
    from?: string;
    to?: string;
    q?: string;
    page?: string;
    pageSize?: string;
  },
) {
  const query = new URLSearchParams();
  if (params.status) query.set("status", params.status);
  if (params.mine) query.set("mine", params.mine);
  if (params.agentId) query.set("agentId", params.agentId);
  if (params.from) query.set("from", params.from);
  if (params.to) query.set("to", params.to);
  if (params.q) query.set("q", params.q);
  if (params.page) query.set("page", params.page);
  if (params.pageSize) query.set("pageSize", params.pageSize);
  const qs = query.toString();
  return qs ? `${base}?${qs}` : base;
}

export default async function TicketsListPage({
  searchParams,
}: {
  searchParams: Promise<{
    status?: string;
    mine?: string;
    agentId?: string;
    from?: string;
    to?: string;
    q?: string;
    page?: string;
    pageSize?: string;
    folder?: string;
    ticket?: string;
    suggest?: string;
  }>;
}) {
  const params = await searchParams;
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

  // Everyone defaults to seeing the whole company's tickets; either can flip
  // to just their own via ?mine=me / ?mine=all.
  const showMineOnly = params.mine === "me";

  // Started before the timezone lookup so it doesn't wait on it. Supabase
  // query builders are lazy, so resolving it is what sends the request.
  const agentsQuery = Promise.resolve(
    supabase
      .from("profiles")
      .select("id, full_name, disabled")
      .eq("company_id", profile.company_id),
  ).then((res) => res.data ?? []);
  const agentNamesQuery = agentsQuery.then(buildAgentNameMap);

  const timezone = await getCompanyTimezone(supabase, profile.company_id);
  const newTicketForm = agentsQuery.then(async (agents) => {
    const names = await agentNamesQuery;
    return (
      <NewTicketForm
        currentUserId={user.id}
        agentOptions={agents
          .filter((agent) => !agent.disabled && agent.id !== user.id)
          .map((agent) => ({
            id: agent.id,
            name: names.get(agent.id) ?? t("common.unnamed"),
          }))}
      />
    );
  });
  const titleBar = (
    <div className="flex flex-wrap items-center gap-3">
      <h1 className="text-[22px] font-extrabold tracking-tight text-ink md:text-[27px]">
        {t("dashboard.title")}
      </h1>
      <TicketsRefreshButton label={t("dashboard.refresh")} />
      <span className="text-xs text-ink-sub">
        {t("dashboard.lastRefreshed")}:{" "}
        {formatDateTime(new Date().toISOString(), timezone)}
      </span>
      <TicketsAutoRefresh
        enabled={profile.auto_refresh_enabled}
        intervalMinutes={profile.auto_refresh_interval_minutes}
      />
      {/* A promise, so the ticket queries below don't wait for it. */}
      {newTicketForm}
    </div>
  );

  // A link with a folder in it is an inbox link, whatever this browser uses.
  if (params.folder || (await getTicketViewCookie()) === "inbox") {
    return (
      <div className="space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          {titleBar}
          <ViewSwitch view="inbox" />
        </div>
        <TicketInbox
          supabase={supabase}
          companyId={profile.company_id}
          userId={user.id}
          timezone={timezone}
          params={params}
          agentNames={agentNamesQuery}
        />
      </div>
    );
  }

  const from = params.from || daysAgoLocalDateString(timezone, 15);
  const to = params.to || todayLocalDateString(timezone);

  const canFilterByAgent = profile.role !== "company_agent";
  const companyId = profile.company_id;
  const receivedFrom = localDateStringToUtcISO(from, timezone);
  const receivedTo = localDateStringToUtcISO(to, timezone, 23, 59, 59, 999);

  // Every filter except the status tab. Counting and paging happen in the
  // database: Supabase returns at most 1000 rows per request, so counting
  // downloaded rows silently stops at 1000.
  const ticketsQuery = (
    columns: string,
    options?: { count: "exact"; head: true },
  ) => {
    let query = companyTicketsQuery(supabase, companyId, columns, {
      count: options,
      search: params.q,
    })
      .gte("received_at", receivedFrom)
      .lte("received_at", receivedTo);

    if (canFilterByAgent && params.agentId) {
      query =
        params.agentId === "unassigned"
          ? query.is("assigned_agent_id", null)
          : query.eq("assigned_agent_id", params.agentId);
    } else if (showMineOnly) {
      query = query.eq("assigned_agent_id", user.id);
    }

    return query;
  };
  const countQuery = () => ticketsQuery("id", { count: "exact", head: true });

  // Counts reflect the mine/agent/date/search filters but not the active
  // status tab, so switching tabs doesn't change the other tabs' numbers.
  const [allCount, statusCounts, agents] = await Promise.all([
    countRows(countQuery()),
    Promise.all(
      STATUS_VALUES.map((status) => countRows(countQuery().eq("status", status))),
    ),
    agentsQuery,
  ]);
  const counts: Record<string, number> = { all: allCount };
  STATUS_VALUES.forEach((status, i) => {
    counts[status] = statusCounts[i];
  });

  const activeStatus = STATUS_VALUES.find((s) => s === params.status);
  const total = activeStatus ? counts[activeStatus] : counts.all;

  const { page, pageSize, totalPages, start, end } = resolvePagination(
    total,
    params.page,
    params.pageSize,
  );

  let pageQuery = ticketsQuery(
    "id, subject, sender_email, sender_name, status, assigned_agent_id, received_at, closed_at",
  );
  if (activeStatus) pageQuery = pageQuery.eq("status", activeStatus);

  const [{ data: pageRows }, agentNameById] = await Promise.all([
    end > start
      ? pageQuery
          .order("received_at", { ascending: false })
          .order("id", { ascending: false })
          .range(start, end - 1)
      : Promise.resolve({ data: [] }),
    agentNamesQuery,
  ]);
  const pageTickets = (pageRows ?? []) as unknown as {
    id: string;
    subject: string;
    sender_email: string;
    sender_name: string | null;
    status: string;
    assigned_agent_id: string | null;
    received_at: string;
    closed_at: string | null;
  }[];

  const tabs = [
    { value: "", label: t("dashboard.statusTabs.all"), count: counts.all },
    ...STATUS_VALUES.map((v) => ({
      value: v,
      label: t(`status.${v}`),
      count: counts[v],
    })),
  ];

  const hrefFor = (overrides: {
    status?: string;
    mine?: string;
    agentId?: string;
    page?: string;
    pageSize?: string;
  }) =>
    buildHref("/dashboard/tickets", {
      status: params.status,
      mine: params.mine,
      agentId: params.agentId,
      from: params.from,
      to: params.to,
      q: params.q,
      pageSize: params.pageSize,
      ...overrides,
    });

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        {titleBar}

        <div className="flex flex-wrap items-center gap-2">
          <ViewSwitch view="table" />
        <div className="flex items-center gap-1 rounded-[10px] border border-border bg-surface p-1">
          <Link
            href={hrefFor({ mine: "me" })}
            className={`rounded-lg px-3 py-1.5 text-[13px] font-semibold transition-colors ${
              showMineOnly
                ? "bg-primary text-white"
                : "text-ink-sub hover:bg-surface-alt"
            }`}
          >
            {t("dashboard.mineOnly")}
          </Link>
          <Link
            href={hrefFor({ mine: "all" })}
            className={`rounded-lg px-3 py-1.5 text-[13px] font-semibold transition-colors ${
              !showMineOnly
                ? "bg-primary text-white"
                : "text-ink-sub hover:bg-surface-alt"
            }`}
          >
            {t("dashboard.allTickets")}
          </Link>
        </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {tabs.map((tab) => {
          const active = (params.status ?? "") === tab.value;
          return (
            <Link
              key={tab.value || "all"}
              href={hrefFor({ status: tab.value })}
              className={`rounded-[10px] border px-4 py-2 text-[13px] font-semibold transition-colors ${
                active
                  ? "border-primary bg-primary text-white"
                  : "border-border bg-surface text-ink hover:bg-surface-alt"
              }`}
            >
              {tab.label}{" "}
              <span
                className={active ? "text-white/80" : "text-ink-sub"}
              >
                ({tab.count})
              </span>
            </Link>
          );
        })}
      </div>

      <form className="flex flex-wrap items-end gap-3 text-sm">
        {params.status && (
          <input type="hidden" name="status" value={params.status} />
        )}
        {params.mine && <input type="hidden" name="mine" value={params.mine} />}
        {params.pageSize && (
          <input type="hidden" name="pageSize" value={params.pageSize} />
        )}
        {canFilterByAgent && (
          <div className="space-y-1">
            <label
              htmlFor="agentId"
              className="text-xs font-semibold text-ink-sub"
            >
              {t("dashboard.filterByAgent")}
            </label>
            <select
              id="agentId"
              name="agentId"
              defaultValue={params.agentId ?? ""}
              className="rounded-[10px] border border-border bg-surface px-2.5 py-1.5 text-sm text-ink"
            >
              <option value="">{t("dashboard.allAgents")}</option>
              <option value="unassigned">{t("tickets.unassigned")}</option>
              {agents.map((agent) => (
                <option key={agent.id} value={agent.id}>
                  {agentNameById.get(agent.id) ?? t("common.unnamed")}
                </option>
              ))}
            </select>
          </div>
        )}
        <div className="space-y-1">
          <label htmlFor="q" className="text-xs font-semibold text-ink-sub">
            {t("dashboard.search")}
          </label>
          <input
            id="q"
            name="q"
            type="text"
            defaultValue={params.q}
            placeholder={t("dashboard.searchPlaceholder")}
            className="w-56 rounded-[10px] border border-border bg-surface px-2.5 py-1.5 text-sm text-ink"
          />
        </div>
        <div className="space-y-1">
          <label htmlFor="from" className="text-xs font-semibold text-ink-sub">
            {t("dashboard.dateFrom")}
          </label>
          <input
            id="from"
            name="from"
            type="date"
            defaultValue={from}
            className="rounded-[10px] border border-border bg-surface px-2.5 py-1.5 text-sm text-ink"
          />
        </div>
        <div className="space-y-1">
          <label htmlFor="to" className="text-xs font-semibold text-ink-sub">
            {t("dashboard.dateTo")}
          </label>
          <input
            id="to"
            name="to"
            type="date"
            defaultValue={to}
            className="rounded-[10px] border border-border bg-surface px-2.5 py-1.5 text-sm text-ink"
          />
        </div>
        <button
          type="submit"
          className="rounded-[10px] border border-border bg-surface px-4 py-2 text-sm font-bold text-ink hover:bg-surface-alt"
        >
          {t("dashboard.apply")}
        </button>
        {(params.from || params.to) && (
          <Link
            href={buildHref("/dashboard/tickets", {
              status: params.status,
              mine: params.mine,
              agentId: params.agentId,
              q: params.q,
            })}
            className="text-sm font-semibold text-ink-sub hover:underline"
          >
            {t("dashboard.clearDates")}
          </Link>
        )}
        {params.q && (
          <Link
            href={buildHref("/dashboard/tickets", {
              status: params.status,
              mine: params.mine,
              agentId: params.agentId,
              from: params.from,
              to: params.to,
            })}
            className="text-sm font-semibold text-ink-sub hover:underline"
          >
            {t("dashboard.clearSearch")}
          </Link>
        )}
      </form>

      <div className="rounded-2xl border border-border bg-surface p-0 shadow-card">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[560px] text-start text-[13.5px]">
            <thead>
              <tr className="divide-x divide-border border-b border-border">
                <th className="px-4 py-2.5 text-[11.5px] font-bold tracking-wide text-ink-sub uppercase">
                  {t("dashboard.table.subject")}
                </th>
                <th className="px-4 py-2.5 text-[11.5px] font-bold tracking-wide text-ink-sub uppercase">
                  {t("dashboard.table.requester")}
                </th>
                <th className="px-4 py-2.5 text-[11.5px] font-bold tracking-wide text-ink-sub uppercase">
                  {t("dashboard.table.status")}
                </th>
                <th className="px-4 py-2.5 text-[11.5px] font-bold tracking-wide text-ink-sub uppercase">
                  {t("dashboard.table.assignedTo")}
                </th>
                <th className="px-4 py-2.5 text-[11.5px] font-bold tracking-wide text-ink-sub uppercase">
                  {t("dashboard.table.received")}
                </th>
                <th className="px-4 py-2.5 text-[11.5px] font-bold tracking-wide text-ink-sub uppercase">
                  {t("dashboard.table.openDuration")}
                </th>
              </tr>
            </thead>
            <tbody>
              {pageTickets.map((ticket) => (
                <tr
                  key={ticket.id}
                  className="cursor-pointer divide-x divide-border border-b border-border last:border-0 hover:bg-surface-alt"
                >
                  <td className="px-4 py-3.5">
                    <Link
                      href={`/dashboard/tickets/${ticket.id}`}
                      className="font-medium text-ink hover:text-link-hover"
                    >
                      {ticket.subject}
                    </Link>
                  </td>
                  <td className="px-4 py-3.5 text-ink-sub">
                    {ticket.sender_name ?? ticket.sender_email}
                  </td>
                  <td className="px-4 py-3.5">
                    <span
                      className={`inline-flex items-center rounded-full px-2.5 py-1 text-xs font-semibold whitespace-nowrap ${STATUS_BADGE_CLASSES[ticket.status]}`}
                    >
                      {t(`status.${ticket.status}`)}
                    </span>
                  </td>
                  <td className="px-4 py-3.5 text-ink-sub">
                    {ticket.assigned_agent_id
                      ? (agentNameById.get(ticket.assigned_agent_id) ?? "—")
                      : "—"}
                  </td>
                  <td className="px-4 py-3.5 text-ink-sub">
                    {formatDateTime(ticket.received_at, timezone)}
                  </td>
                  <td className="px-4 py-3.5 text-ink-sub">
                    {formatDuration(
                      ((ticket.closed_at
                        ? new Date(ticket.closed_at)
                        : new Date()
                      ).getTime() -
                        new Date(ticket.received_at).getTime()) /
                        1000,
                    )}
                  </td>
                </tr>
              ))}
              {pageTickets.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-ink-sub">
                    {params.status
                      ? t("dashboard.noTicketsWithStatus", {
                          status: t(`status.${params.status}`),
                        })
                      : t("dashboard.noTickets")}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <TicketPagination
          t={t}
          page={page}
          totalPages={totalPages}
          pageSize={pageSize}
          from={start + 1}
          to={end}
          total={total}
          buildPageHref={(p) => hrefFor({ page: String(p) })}
          buildPageSizeHref={(s) => hrefFor({ pageSize: String(s), page: "1" })}
        />
      </div>
    </div>
  );
}
