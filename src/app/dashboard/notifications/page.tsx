import { redirect } from "next/navigation";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { createClient } from "@/lib/supabase/server";
import { getCurrentProfile, getCurrentUser } from "@/lib/currentUser";
import { formatDateTime } from "@/lib/formatDate";
import { getCompanyTimezone } from "@/lib/companyTimezone";
import { resolvePagination } from "@/lib/pagination";
import { TicketPagination } from "@/components/TicketPagination";
import { MarkNotificationReadButton } from "./MarkNotificationReadButton";
import { MarkAllReadButton } from "./MarkAllReadButton";

function buildHref(params: { page?: string; pageSize?: string }) {
  const query = new URLSearchParams();
  if (params.page) query.set("page", params.page);
  if (params.pageSize) query.set("pageSize", params.pageSize);
  const qs = query.toString();
  return qs ? `/dashboard/notifications?${qs}` : "/dashboard/notifications";
}

export default async function NotificationsPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string; pageSize?: string }>;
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

  // Notifications are never pruned, so count them and fetch only the current
  // page. "Mark all as read" needs to know about unread rows on any page, not
  // just this one, hence the separate single-row unread probe.
  const [{ count }, { data: unreadProbe }, timezone] = await Promise.all([
    supabase
      .from("ticket_notifications")
      .select("id", { count: "exact", head: true })
      .eq("agent_id", user.id),
    supabase
      .from("ticket_notifications")
      .select("id")
      .eq("agent_id", user.id)
      .is("read_at", null)
      .limit(1),
    getCompanyTimezone(supabase, profile.company_id),
  ]);

  const total = count ?? 0;
  const { page, pageSize, totalPages, start, end } = resolvePagination(
    total,
    params.page,
    params.pageSize,
  );

  const { data: pageRows } =
    end > start
      ? await supabase
          .from("ticket_notifications")
          .select(
            "id, ticket_id, badge_award_id, ticket_subject, is_internal, is_mention, author_label, comment_preview, read_at, created_at",
          )
          .eq("agent_id", user.id)
          .order("created_at", { ascending: false })
          .order("id", { ascending: false })
          .range(start, end - 1)
      : { data: [] };
  const notifications = pageRows ?? [];
  const hasUnread = (unreadProbe ?? []).length > 0;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-[22px] font-extrabold tracking-tight text-ink md:text-[27px]">
          {t("notificationsPage.title")}
        </h1>
        {hasUnread && <MarkAllReadButton />}
      </div>

      <div className="rounded-2xl border border-border bg-surface p-0 shadow-card">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[720px] text-start text-[13.5px]">
            <thead>
              <tr className="divide-x divide-border border-b border-border">
                <th className="px-4 py-2.5 text-[11.5px] font-bold tracking-wide text-ink-sub uppercase">
                  {t("notificationsPage.table.ticket")}
                </th>
                <th className="px-4 py-2.5 text-[11.5px] font-bold tracking-wide text-ink-sub uppercase">
                  {t("notificationsPage.table.type")}
                </th>
                <th className="px-4 py-2.5 text-[11.5px] font-bold tracking-wide text-ink-sub uppercase">
                  {t("notificationsPage.table.from")}
                </th>
                <th className="px-4 py-2.5 text-[11.5px] font-bold tracking-wide text-ink-sub uppercase">
                  {t("notificationsPage.table.preview")}
                </th>
                <th className="px-4 py-2.5 text-[11.5px] font-bold tracking-wide text-ink-sub uppercase">
                  {t("notificationsPage.table.when")}
                </th>
                <th className="px-4 py-2.5 text-[11.5px] font-bold tracking-wide text-ink-sub uppercase">
                  {t("notificationsPage.table.actions")}
                </th>
              </tr>
            </thead>
            <tbody>
              {notifications.map((notification) => {
                const unread = !notification.read_at;
                return (
                  <tr
                    key={notification.id}
                    className={`divide-x divide-border border-b border-border last:border-0 ${
                      unread ? "" : "opacity-60"
                    }`}
                  >
                    <td className="px-4 py-3.5">
                      <Link
                        href={
                          notification.ticket_id
                            ? `/dashboard/tickets/${notification.ticket_id}`
                            : "/profile"
                        }
                        className={`hover:text-link-hover ${unread ? "font-bold text-ink" : "font-medium text-ink"}`}
                      >
                        {notification.ticket_subject}
                      </Link>
                    </td>
                    <td className="px-4 py-3.5 text-ink-sub">
                      {notification.badge_award_id
                        ? t("notificationsPage.badgeEarned")
                        : notification.is_mention
                        ? t("notificationsPage.mentionBadge")
                        : notification.is_internal
                          ? t("notificationsPage.internalBadge")
                          : t("notificationsPage.replyBadge")}
                    </td>
                    <td className="px-4 py-3.5 text-ink-sub">
                      {notification.author_label}
                    </td>
                    <td className="max-w-[280px] truncate px-4 py-3.5 text-ink-sub">
                      {notification.comment_preview}
                    </td>
                    <td className="px-4 py-3.5 text-ink-sub">
                      {formatDateTime(notification.created_at, timezone)}
                    </td>
                    <td className="px-4 py-3.5">
                      {unread && (
                        <MarkNotificationReadButton
                          notificationId={notification.id}
                        />
                      )}
                    </td>
                  </tr>
                );
              })}
              {notifications.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-ink-sub">
                    {t("notificationsPage.empty")}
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
          buildPageHref={(p) =>
            buildHref({ page: String(p), pageSize: params.pageSize })
          }
          buildPageSizeHref={(s) => buildHref({ pageSize: String(s), page: "1" })}
        />
      </div>
    </div>
  );
}
