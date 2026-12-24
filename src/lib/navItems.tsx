import type { getTranslations } from "next-intl/server";
import type { ShellNavItem } from "@/components/shell/AppShell";
import {
  DashboardIcon,
  TicketsIcon,
  PerformanceIcon,
  RemindersIcon,
  NotificationsIcon,
  ReportsIcon,
  AgentsIcon,
  MailboxIcon,
  SettingsIcon,
  ThemingIcon,
  ArchiveIcon,
  ProfileIcon,
  CompaniesIcon,
  TagsIcon,
  SurveyIcon,
  BadgesIcon,
  StatusPageIcon,
} from "@/components/shell/icons";

type Translator = Awaited<ReturnType<typeof getTranslations>>;

export function buildNavItems(
  role: "super_admin" | "company_admin" | "company_agent" | "supervisor",
  t: Translator,
  options?: {
    unreadNotifications?: number;
    surveyEnabled?: boolean;
    badgesEnabled?: boolean;
    statusPageEnabled?: boolean;
  },
): ShellNavItem[] {
  if (role === "super_admin") {
    return [
      { href: "/admin", label: t("nav.companies"), icon: <CompaniesIcon /> },
      { href: "/profile", label: t("nav.profile"), icon: <ProfileIcon /> },
    ];
  }

  return [
    { href: "/dashboard", label: t("nav.dashboard"), icon: <DashboardIcon /> },
    { href: "/dashboard/tickets", label: t("nav.tickets"), icon: <TicketsIcon /> },
    {
      href: "/dashboard/notifications",
      label: t("nav.notifications"),
      icon: <NotificationsIcon />,
      badge: options?.unreadNotifications || undefined,
    },
    {
      href: "/dashboard/performance",
      label: t("nav.performance"),
      icon: <PerformanceIcon />,
    },
    {
      href: "/dashboard/reminders",
      label: t("nav.reminders"),
      icon: <RemindersIcon />,
    },
    ...(role === "company_admin" || role === "supervisor"
      ? [
          {
            href: "/dashboard/reports",
            label: t("nav.reports"),
            icon: <ReportsIcon />,
          },
        ]
      : []),
    ...(role === "company_admin"
      ? [
          {
            href: "/dashboard/tags",
            label: t("nav.tags"),
            icon: <TagsIcon />,
          },
          ...(options?.surveyEnabled
            ? [
                {
                  href: "/dashboard/survey",
                  label: t("nav.survey"),
                  icon: <SurveyIcon />,
                },
              ]
            : []),
          ...(options?.badgesEnabled
            ? [
                {
                  href: "/dashboard/badges",
                  label: t("nav.badges"),
                  icon: <BadgesIcon />,
                },
              ]
            : []),
          ...(options?.statusPageEnabled
            ? [
                {
                  href: "/dashboard/status",
                  label: t("nav.statusPage"),
                  icon: <StatusPageIcon />,
                },
              ]
            : []),
          {
            href: "/dashboard/agents",
            label: t("nav.agents"),
            icon: <AgentsIcon />,
          },
          {
            href: "/dashboard/mailbox",
            label: t("nav.mailbox"),
            icon: <MailboxIcon />,
          },
          {
            href: "/dashboard/settings",
            label: t("nav.settings"),
            icon: <SettingsIcon />,
          },
          {
            href: "/dashboard/theming",
            label: t("nav.theming"),
            icon: <ThemingIcon />,
          },
          {
            href: "/dashboard/archived",
            label: t("nav.archived"),
            icon: <ArchiveIcon />,
          },
        ]
      : []),
    { href: "/profile", label: t("nav.profile"), icon: <ProfileIcon /> },
  ];
}

export function roleLabel(
  role: "super_admin" | "company_admin" | "company_agent" | "supervisor",
  t: Translator,
): string {
  if (role === "super_admin") return t("nav.roleSuperAdmin");
  if (role === "company_admin") return t("nav.roleCompanyAdmin");
  if (role === "supervisor") return t("nav.roleSupervisor");
  return t("nav.roleCompanyAgent");
}
