import { redirect } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { createClient } from "@/lib/supabase/server";
import { getInitials } from "@/lib/initials";
import { buildNavItems, roleLabel } from "@/lib/navItems";
import { AppShell } from "@/components/shell/AppShell";
import {
  resolveThemeColors,
  type CompanyThemeConfig,
} from "@/lib/companyTheme";
import { BadgeChip } from "@/components/BadgeChip";
import { formatBadgeMonth } from "@/lib/badges";
import { formatDate } from "@/lib/formatDate";
import { ProfileForm } from "./ProfileForm";

export default async function ProfilePage() {
  const t = await getTranslations();
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect("/login");
  }

  const { data: profile } = await supabase
    .from("profiles")
    .select(
      "role, company_id, full_name, locale, auto_refresh_enabled, auto_refresh_interval_minutes, ticket_view",
    )
    .eq("id", user.id)
    .single();

  if (!profile) {
    redirect("/login");
  }

  const displayName = profile.full_name ?? user.email ?? "?";

  // super_admin has no company_id — only company_admin/agent/supervisor get
  // their company's logo and theme applied here, same as the /dashboard shell.
  const { data: company } = profile.company_id
    ? await supabase
        .from("companies")
        .select("logo_url, theme_config, badges_enabled, timezone")
        .eq("id", profile.company_id)
        .single()
    : { data: null };

  // RLS limits this to the user's own awards; badges are joined in memory
  // (flat queries, no nested selects — codebase convention).
  const { data: awards } = company?.badges_enabled
    ? await supabase
        .from("agent_badges")
        .select("id, badge_id, period_month, awarded_at")
        .eq("agent_id", user.id)
        .order("awarded_at", { ascending: false })
    : { data: null };
  const awardBadgeIds = [...new Set((awards ?? []).map((a) => a.badge_id))];
  const { data: awardBadges } = awardBadgeIds.length
    ? await supabase
        .from("badges")
        .select("id, name, description, emoji, color")
        .in("id", awardBadgeIds)
    : { data: [] };
  const badgeById = new Map((awardBadges ?? []).map((b) => [b.id, b]));
  const locale = await getLocale();

  const themeColors = resolveThemeColors(
    company?.theme_config as CompanyThemeConfig | null,
  );

  return (
    <AppShell
      navItems={buildNavItems(profile.role, t)}
      user={{
        id: user.id,
        name: displayName,
        roleLabel: roleLabel(profile.role, t),
        initials: getInitials(displayName),
      }}
      companyId={profile.company_id ?? undefined}
      logoUrl={company?.logo_url ?? null}
      themeColors={themeColors}
    >
      <div className="space-y-5">
        <ProfileForm
          fullName={profile.full_name}
          locale={profile.locale}
          autoRefreshEnabled={profile.auto_refresh_enabled}
          autoRefreshIntervalMinutes={profile.auto_refresh_interval_minutes}
          // Super admins have no tickets page to choose a view for.
          ticketView={profile.company_id ? profile.ticket_view : null}
        />

        {company?.badges_enabled && (
          <section className="max-w-2xl space-y-3 rounded-2xl border border-border bg-surface p-6 shadow-card">
            <h2 className="text-base font-extrabold text-ink">
              {t("profile.badges.title")}
            </h2>
            {(awards ?? []).length === 0 ? (
              <p className="text-sm text-ink-sub">{t("profile.badges.empty")}</p>
            ) : (
              <div className="grid gap-3 sm:grid-cols-2">
                {(awards ?? []).map((award) => {
                  const badge = badgeById.get(award.badge_id);
                  if (!badge) return null;
                  return (
                    <BadgeChip
                      key={award.id}
                      emoji={badge.emoji}
                      color={badge.color}
                      name={badge.name}
                      description={badge.description}
                      subLine={
                        award.period_month
                          ? formatBadgeMonth(award.period_month, locale)
                          : t("profile.badges.earnedOn", {
                              date: formatDate(
                                award.awarded_at,
                                company.timezone || "UTC",
                              ),
                            })
                      }
                    />
                  );
                })}
              </div>
            )}
          </section>
        )}
      </div>
    </AppShell>
  );
}
