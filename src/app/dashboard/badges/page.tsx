import { redirect } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { createClient } from "@/lib/supabase/server";
import { getCurrentProfile, getCurrentUser } from "@/lib/currentUser";
import { buildAgentNameMap } from "@/lib/agentNames";
import { getCompanyTimezone } from "@/lib/companyTimezone";
import { todayLocalDateString } from "@/lib/timezone";
import { MONTHLY_KINDS, formatBadgeMonth, type BadgeKind } from "@/lib/badges";
import { BadgeChip } from "@/components/BadgeChip";
import {
  ArchiveBadgeButton,
  AwardMonthlyBadgeForm,
  CreateBadgeForm,
  RemoveAwardButton,
} from "./BadgeForms";

const RECENT_AWARDS_LIMIT = 24;

const TH = "px-4 py-2.5 text-[11.5px] font-bold tracking-wide text-ink-sub uppercase";

export default async function BadgesPage() {
  const t = await getTranslations("badgesPage");
  const locale = await getLocale();
  const supabase = await createClient();
  const user = await getCurrentUser();

  if (!user) {
    redirect("/login");
  }

  const profile = await getCurrentProfile();

  if (profile?.role !== "company_admin" || !profile.company_id) {
    redirect("/dashboard");
  }

  const [{ data: company }, { data: badges }, { data: agents }, timezone] =
    await Promise.all([
      supabase
        .from("companies")
        .select("badges_enabled")
        .eq("id", profile.company_id)
        .single(),
      supabase
        .from("badges")
        .select("id, name, description, emoji, color, kind, threshold")
        .eq("company_id", profile.company_id)
        .is("archived_at", null)
        .order("created_at", { ascending: true }),
      supabase
        .from("profiles")
        .select("id, full_name, disabled")
        .eq("company_id", profile.company_id),
      getCompanyTimezone(supabase, profile.company_id),
    ]);

  if (!company?.badges_enabled) {
    redirect("/dashboard/settings");
  }

  const activeBadges = badges ?? [];
  const badgeIds = activeBadges.map((b) => b.id);

  const [{ data: awards }, agentNameById] = await Promise.all([
    badgeIds.length
      ? supabase
          .from("agent_badges")
          .select("id, badge_id, agent_id, period_month, awarded_at")
          .in("badge_id", badgeIds)
          .order("awarded_at", { ascending: false })
      : Promise.resolve({ data: [] }),
    buildAgentNameMap(agents ?? []),
  ]);

  const awardCount = new Map<string, number>();
  for (const a of awards ?? []) {
    awardCount.set(a.badge_id, (awardCount.get(a.badge_id) ?? 0) + 1);
  }
  const badgeById = new Map(activeBadges.map((b) => [b.id, b]));
  const recentMonthly = (awards ?? [])
    .filter((a) => a.period_month)
    .slice(0, RECENT_AWARDS_LIMIT);
  const manualBadges = activeBadges.filter((b) => b.kind === "manual_monthly");
  const agentOptions = (agents ?? [])
    .filter((a) => !a.disabled)
    .map((a) => ({ id: a.id, name: agentNameById.get(a.id) ?? a.id }));

  const condition = (kind: BadgeKind, threshold: number | null) =>
    kind === "closed_milestone"
      ? t("conditions.closed_milestone", { count: threshold ?? 0 })
      : kind === "manual_monthly"
        ? t("conditions.manual_monthly")
        : t(`conditions.${kind}`, { count: threshold ?? 0 });

  return (
    <div className="space-y-5">
      <h1 className="text-[22px] font-extrabold tracking-tight text-ink md:text-[27px]">
        {t("title")}
      </h1>
      <p className="text-sm text-ink-sub">{t("description")}</p>

      <div className="rounded-2xl border border-border bg-surface shadow-card">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-start text-[13.5px]">
            <thead>
              <tr className="divide-x divide-border border-b border-border">
                <th className={TH}>{t("table.badge")}</th>
                <th className={TH}>{t("table.type")}</th>
                <th className={TH}>{t("table.condition")}</th>
                <th className={TH}>{t("table.awarded")}</th>
                <th className={TH}>{t("table.actions")}</th>
              </tr>
            </thead>
            <tbody>
              {activeBadges.map((badge) => (
                <tr
                  key={badge.id}
                  className="divide-x divide-border border-b border-border last:border-0"
                >
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-3">
                      <BadgeChip
                        compact
                        emoji={badge.emoji}
                        color={badge.color}
                        name={badge.name}
                      />
                      <div className="min-w-0">
                        <div className="font-bold text-ink">{badge.name}</div>
                        {badge.description && (
                          <div className="truncate text-xs text-ink-sub">
                            {badge.description}
                          </div>
                        )}
                      </div>
                    </div>
                  </td>
                  <td className="px-4 py-3 text-ink-sub">
                    {t(`kinds.${badge.kind as BadgeKind}`)}
                  </td>
                  <td className="px-4 py-3 text-ink-sub">
                    {condition(badge.kind as BadgeKind, badge.threshold)}
                  </td>
                  <td className="px-4 py-3 text-ink-sub">
                    {awardCount.get(badge.id) ?? 0}
                  </td>
                  <td className="px-4 py-3">
                    <ArchiveBadgeButton badgeId={badge.id} />
                  </td>
                </tr>
              ))}
              {activeBadges.length === 0 && (
                <tr>
                  <td colSpan={5} className="px-4 py-8 text-center text-ink-sub">
                    {t("empty")}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      <CreateBadgeForm />

      <div className="space-y-4 rounded-2xl border border-border bg-surface p-5 shadow-card">
        <h2 className="text-base font-extrabold text-ink">{t("award.title")}</h2>
        {manualBadges.length === 0 ? (
          <p className="text-sm text-ink-sub">{t("award.noManualBadges")}</p>
        ) : (
          <AwardMonthlyBadgeForm
            badges={manualBadges}
            agents={agentOptions}
            defaultMonth={todayLocalDateString(timezone).slice(0, 7)}
          />
        )}

        <h3 className="pt-2 text-sm font-extrabold text-ink">{t("award.recent")}</h3>
        {recentMonthly.length === 0 ? (
          <p className="text-sm text-ink-sub">{t("award.noRecent")}</p>
        ) : (
          <ul className="divide-y divide-border">
            {recentMonthly.map((award) => {
              const badge = badgeById.get(award.badge_id);
              if (!badge || !MONTHLY_KINDS.includes(badge.kind as BadgeKind)) {
                return null;
              }
              return (
                <li key={award.id} className="flex flex-wrap items-center gap-3 py-2.5">
                  <BadgeChip compact emoji={badge.emoji} color={badge.color} name={badge.name} />
                  <span className="min-w-0 flex-1 text-[13.5px] text-ink">
                    <span className="font-bold">{badge.name}</span>
                    {" · "}
                    {formatBadgeMonth(award.period_month!, locale)}
                    {" · "}
                    {agentNameById.get(award.agent_id) ?? t("unknownAgent")}
                  </span>
                  <RemoveAwardButton awardId={award.id} />
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
