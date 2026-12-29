import { redirect } from "next/navigation";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { createClient } from "@/lib/supabase/server";
import { getCurrentProfile, getCurrentUser } from "@/lib/currentUser";
import { resolvePagination } from "@/lib/pagination";
import { fetchAllRows } from "@/lib/supabaseRows";
import { TicketPagination } from "@/components/TicketPagination";
import { loadCompanyTags } from "@/lib/companyTags";
import { tagKey } from "@/lib/ai/tagLearning";
import { companyTicketsQuery } from "@/lib/ticketQuery";
import { BulkTagForm } from "./BulkTagForm";
import { RenameTagForm } from "./RenameTagForm";
import { EditCategoryForm } from "../tickets/[id]/EditCategoryForm";

// Sentinel filter value for tickets with no category at all.
const UNCATEGORIZED = "__none";

type TagRow = {
  id: string;
  subject: string;
  category: string | null;
  category_confirmed_at: string | null;
};

// Same case/whitespace normalization the Reports page groups categories by,
// so "Billing" and "billing " are one tag here too.
function ticketTagKey(category: string | null) {
  return tagKey(category ?? "") || UNCATEGORIZED;
}

function buildHref(params: {
  tag?: string;
  unconfirmed?: string;
  q?: string;
  page?: string;
  pageSize?: string;
}) {
  const query = new URLSearchParams();
  if (params.tag) query.set("tag", params.tag);
  if (params.unconfirmed) query.set("unconfirmed", params.unconfirmed);
  if (params.q) query.set("q", params.q);
  if (params.page) query.set("page", params.page);
  if (params.pageSize) query.set("pageSize", params.pageSize);
  const qs = query.toString();
  return qs ? `/dashboard/tags?${qs}` : "/dashboard/tags";
}

export default async function TagsPage({
  searchParams,
}: {
  searchParams: Promise<{
    tag?: string;
    unconfirmed?: string;
    q?: string;
    page?: string;
    pageSize?: string;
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

  if (profile?.role !== "company_admin" || !profile.company_id) {
    redirect("/dashboard");
  }

  // Paged past Supabase's 1000-row response cap so every ticket's tag counts.
  const companyId = profile.company_id;
  const [companyTags, allTickets] = await Promise.all([
    loadCompanyTags(supabase, companyId),
    fetchAllRows<TagRow>((rangeFrom, rangeTo) =>
      companyTicketsQuery(
        supabase,
        companyId,
        "id, subject, category, category_confirmed_at",
        { search: params.q },
      )
        .order("received_at", { ascending: false })
        .order("id", { ascending: false })
        .range(rangeFrom, rangeTo)
        .returns<TagRow[]>(),
    ),
  ]);

  const tags = companyTags.filter((row) => row.ticket_count > 0);
  const selectedTag = companyTags.find((row) => tagKey(row.tag) === params.tag);
  const unconfirmedOnly = params.unconfirmed === "1";

  const tickets = allTickets.filter(
    (tk) =>
      (!params.tag || ticketTagKey(tk.category) === params.tag) &&
      (!unconfirmedOnly || !tk.category_confirmed_at),
  );

  const { page, pageSize, totalPages, start, end } = resolvePagination(
    tickets.length,
    params.page,
    params.pageSize,
  );
  const pageTickets = tickets.slice(start, end);

  return (
    <div className="space-y-5">
      <h1 className="text-[22px] font-extrabold tracking-tight text-ink md:text-[27px]">
        {t("tagsPage.title")}
      </h1>
      <p className="max-w-2xl text-sm text-ink-sub">{t("tagsPage.description")}</p>

      <form className="flex flex-wrap items-end gap-3 text-sm">
        {params.pageSize && (
          <input type="hidden" name="pageSize" value={params.pageSize} />
        )}
        <div className="space-y-1">
          <label htmlFor="q" className="block text-xs font-semibold text-ink-sub">
            {t("tagsPage.searchLabel")}
          </label>
          <input
            id="q"
            type="search"
            name="q"
            defaultValue={params.q ?? ""}
            placeholder={t("tagsPage.searchPlaceholder")}
            className="w-56 rounded-[10px] border border-border bg-surface px-2.5 py-1.5 text-sm text-ink"
          />
        </div>
        <div className="space-y-1">
          <label htmlFor="tag" className="block text-xs font-semibold text-ink-sub">
            {t("tagsPage.filterLabel")}
          </label>
          <select
            id="tag"
            name="tag"
            defaultValue={params.tag ?? ""}
            className="rounded-[10px] border border-border bg-surface px-2.5 py-1.5 text-sm text-ink"
          >
            <option value="">{t("tagsPage.allTags")}</option>
            <option value={UNCATEGORIZED}>{t("tickets.category.uncategorized")}</option>
            {tags.map(({ tag, ticket_count }) => (
              <option key={tag} value={tagKey(tag)}>
                {tag} ({ticket_count})
              </option>
            ))}
          </select>
        </div>
        <label className="flex items-center gap-2 py-2 text-[13px] font-medium text-ink-sub">
          <input
            type="checkbox"
            name="unconfirmed"
            value="1"
            defaultChecked={unconfirmedOnly}
          />
          {t("tagsPage.unconfirmedOnly")}
        </label>
        <button
          type="submit"
          className="rounded-[10px] border border-border bg-surface px-4 py-2 text-sm font-bold text-ink hover:bg-surface-alt"
        >
          {t("tagsPage.apply")}
        </button>
      </form>

      {selectedTag && (
        <RenameTagForm
          key={selectedTag.tag}
          tag={selectedTag.tag}
          ticketCount={selectedTag.total_count}
          tags={companyTags.map((row) => row.tag)}
        />
      )}

      <datalist id="company-tags">
        {tags.map(({ tag }) => (
          <option key={tag} value={tag} />
        ))}
      </datalist>

      {/* key: a selection must never carry over to another list of tickets */}
      <BulkTagForm
        key={JSON.stringify([params.q, params.tag, params.unconfirmed, page, pageSize])}
      >
        <div className="rounded-2xl border border-border bg-surface p-0 shadow-card">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[560px] text-start text-[13.5px]">
              <thead>
                <tr className="divide-x divide-border border-b border-border">
                  <th className="w-12 px-4 py-2.5 text-center">
                    <input
                      type="checkbox"
                      data-select-all
                      aria-label={t("tagsPage.bulk.selectAll")}
                      disabled={pageTickets.length === 0}
                      className="h-4 w-4 align-middle"
                    />
                  </th>
                  <th className="px-4 py-2.5 text-[11.5px] font-bold tracking-wide text-ink-sub uppercase">
                    {t("tagsPage.table.subject")}
                  </th>
                  <th className="w-[40%] px-4 py-2.5 text-[11.5px] font-bold tracking-wide text-ink-sub uppercase">
                    {t("tagsPage.table.tag")}
                  </th>
                </tr>
              </thead>
              <tbody>
                {pageTickets.map((ticket) => (
                  <tr
                    key={ticket.id}
                    className="divide-x divide-border border-b border-border last:border-0"
                  >
                    <td className="px-4 py-2.5 text-center">
                      <input
                        type="checkbox"
                        form="bulk-tag"
                        name="ticketId"
                        value={ticket.id}
                        aria-label={t("tagsPage.bulk.selectOne", {
                          subject: ticket.subject,
                        })}
                        className="h-4 w-4 align-middle"
                      />
                    </td>
                    <td className="px-4 py-2.5">
                      <Link
                        href={`/dashboard/tickets/${ticket.id}`}
                        className="font-medium text-ink hover:text-link-hover"
                      >
                        {ticket.subject}
                      </Link>
                    </td>
                    <td className="px-4 py-2.5">
                      {/* key resets the uncontrolled input when the saved value changes */}
                      <EditCategoryForm
                        key={ticket.category ?? ""}
                        ticketId={ticket.id}
                        category={ticket.category}
                        confirmed={Boolean(ticket.category_confirmed_at)}
                        tagListId="company-tags"
                      />
                    </td>
                  </tr>
                ))}
                {pageTickets.length === 0 && (
                  <tr>
                    <td colSpan={3} className="px-4 py-8 text-center text-ink-sub">
                      {t("tagsPage.noTickets")}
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
            total={tickets.length}
            buildPageHref={(p) =>
              buildHref({
                tag: params.tag,
                unconfirmed: params.unconfirmed,
                q: params.q,
                pageSize: params.pageSize,
                page: String(p),
              })
            }
            buildPageSizeHref={(s) =>
              buildHref({
                tag: params.tag,
                unconfirmed: params.unconfirmed,
                q: params.q,
                pageSize: String(s),
                page: "1",
              })
            }
          />
        </div>
      </BulkTagForm>
    </div>
  );
}
