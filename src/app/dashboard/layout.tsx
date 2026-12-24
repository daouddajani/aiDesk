import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { createClient } from "@/lib/supabase/server";
import { getCurrentProfile, getCurrentUser } from "@/lib/currentUser";
import { getInitials } from "@/lib/initials";
import { buildNavItems, roleLabel } from "@/lib/navItems";
import { AppShell } from "@/components/shell/AppShell";
import {
  resolveThemeColors,
  type CompanyThemeConfig,
} from "@/lib/companyTheme";

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const t = await getTranslations();
  const supabase = await createClient();
  const user = await getCurrentUser();

  if (!user) {
    redirect("/login");
  }

  const profile = await getCurrentProfile();

  if (
    !profile?.company_id ||
    (profile.role !== "company_admin" &&
      profile.role !== "company_agent" &&
      profile.role !== "supervisor") ||
    profile.disabled
  ) {
    // Catches an agent disabled mid-session: their cookie is still valid,
    // so it must be revoked here rather than just redirecting past them.
    await supabase.auth.signOut();
    redirect("/login");
  }

  const displayName = profile.full_name ?? user.email ?? "?";

  const [{ count: unreadNotifications }, { data: company }] = await Promise.all([
    supabase
      .from("ticket_notifications")
      .select("id", { count: "exact", head: true })
      .eq("agent_id", user.id)
      .eq("company_id", profile.company_id)
      .is("read_at", null),
    supabase
      .from("companies")
      .select(
        "logo_url, theme_config, survey_enabled, celebrate_ticket_close, badges_enabled, status_page_enabled",
      )
      .eq("id", profile.company_id)
      .single(),
  ]);

  const themeColors = resolveThemeColors(
    company?.theme_config as CompanyThemeConfig | null,
  );

  // TEMPORARY diagnostic — remove once the theme-apply bug is found.
  console.log("[theme-debug]", JSON.stringify({
    companyId: profile.company_id,
    rawThemeConfig: company?.theme_config,
    computedThemeColors: themeColors,
  }));

  return (
    <AppShell
      navItems={buildNavItems(profile.role, t, {
        unreadNotifications: unreadNotifications ?? 0,
        surveyEnabled: company?.survey_enabled ?? false,
        badgesEnabled: company?.badges_enabled ?? false,
        statusPageEnabled: company?.status_page_enabled ?? false,
      })}
      user={{
        id: user.id,
        name: displayName,
        roleLabel: roleLabel(profile.role, t),
        initials: getInitials(displayName),
      }}
      companyId={profile.company_id}
      logoUrl={company?.logo_url ?? null}
      themeColors={themeColors}
      celebrateTicketClose={company?.celebrate_ticket_close ?? false}
    >
      {children}
    </AppShell>
  );
}
