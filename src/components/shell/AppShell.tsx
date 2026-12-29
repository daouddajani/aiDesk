import { getTranslations } from "next-intl/server";
import { signOut } from "@/app/actions";
import { getThemeCookie } from "@/lib/theme";
import { deriveSoftVariant } from "@/lib/color";
import {
  CARD_COLOR_CSS_VAR,
  CARD_COLOR_SOFT_CSS_VAR,
  CARD_COLOR_KEYS,
  type CardColorKey,
} from "@/lib/companyTheme";
import { ThemeToggleButton } from "@/components/ThemeToggleButton";
import { LanguageToggleButton } from "@/components/LanguageToggleButton";
import { MobileNav } from "./MobileNav";
import { SidebarNav, type ShellNavItem } from "./SidebarNav";
import { TicketNotifications } from "./TicketNotifications";
import { TicketUpdateNotifications } from "./TicketUpdateNotifications";
import { TicketCloseCelebration } from "./TicketCloseCelebration";
import {
  SidebarCollapseProvider,
  CollapsibleSidebar,
  SidebarToggleButton,
} from "./SidebarCollapse";

export type { ShellNavItem };

export async function AppShell({
  navItems,
  user,
  companyId,
  logoUrl,
  themeColors,
  celebrateTicketClose,
  children,
}: {
  navItems: ShellNavItem[];
  user: { id: string; name: string; roleLabel: string; initials: string };
  // company_admin/company_agent/supervisor have one, passed from both the
  // /dashboard shell and the shared /profile page (so their own company's
  // logo/theme/notifications show there too) — super_admin (/admin) has no
  // company and doesn't pass it, so ticket notifications don't render there.
  companyId?: string;
  logoUrl?: string | null;
  themeColors?: {
    primaryColor: string;
    accentColor: string;
    linkHoverColor: string;
    cardColors: Record<CardColorKey, string>;
  } | null;
  // Per-company opt-in (companies.celebrate_ticket_close), passed only from
  // the /dashboard layout.
  celebrateTicketClose?: boolean;
  children: React.ReactNode;
}) {
  const t = await getTranslations("common");
  const theme = await getThemeCookie();
  const isDark = theme === "dark";

  const themeStyle = themeColors
    ? ({
        "--color-primary": themeColors.primaryColor,
        "--color-accent": themeColors.accentColor,
        "--color-link-hover": themeColors.linkHoverColor,
        "--color-primary-soft": deriveSoftVariant(
          themeColors.primaryColor,
          isDark,
        ),
        ...Object.fromEntries(
          CARD_COLOR_KEYS.flatMap((key) => {
            const color = themeColors.cardColors[key];
            return [
              [CARD_COLOR_CSS_VAR[key], color],
              [CARD_COLOR_SOFT_CSS_VAR[key], deriveSoftVariant(color, isDark)],
            ];
          }),
        ),
      } as React.CSSProperties)
    : undefined;

  // TEMPORARY diagnostic — remove once the theme-apply bug is found.
  console.log("[theme-debug-appshell]", JSON.stringify({ themeColors, themeStyle }));

  const brand = (
    <div className="flex items-center gap-3 px-5 py-5 rail:justify-center rail:px-0 rail:py-3">
      {logoUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={logoUrl}
          alt=""
          className="h-9 w-9 shrink-0 rounded-[11px] object-contain"
        />
      ) : (
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[11px] bg-gradient-to-br from-primary to-accent text-sm font-extrabold text-white">
          AI
        </div>
      )}
      <div className="text-[17px] font-extrabold tracking-tight text-ink rail:sr-only">
        AiDesk
      </div>
    </div>
  );

  return (
    <SidebarCollapseProvider>
      <div
        className="app-shell flex min-h-screen flex-col bg-bg md:flex-row wide:md:h-dvh wide:md:min-h-0 wide:md:overflow-hidden"
        style={themeStyle}
      >
        {companyId && <TicketNotifications companyId={companyId} />}
        {companyId && <TicketUpdateNotifications userId={user.id} />}
        {companyId && celebrateTicketClose && (
          <TicketCloseCelebration companyId={companyId} />
        )}
        <MobileNav brandLabel="AiDesk">
          {brand}
          <SidebarNav items={navItems} />
        </MobileNav>

        <CollapsibleSidebar>
          {brand}
          <SidebarNav items={navItems} />
        </CollapsibleSidebar>

        <div className="flex min-w-0 flex-1 flex-col">
          <header className="sticky top-0 z-10 hidden items-center border-b border-border bg-surface px-7 py-3.5 md:flex wide:md:px-4 wide:md:py-1.5">
            <SidebarToggleButton />
            <div className="ms-auto flex items-center gap-2.5">
              <LanguageToggleButton />
              <ThemeToggleButton isDark={isDark} />
              <div className="ms-1 flex items-center gap-2.5 border-s border-border ps-3">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[9px] bg-primary text-xs font-bold text-white">
                  {user.initials}
                </div>
                <div>
                  <div className="text-[13px] font-bold text-ink">
                    {user.name}
                  </div>
                  <div className="text-[11.5px] text-ink-sub">
                    {user.roleLabel}
                  </div>
                </div>
              </div>
              <form action={signOut}>
                <button
                  type="submit"
                  className="text-xs font-semibold text-ink-sub hover:underline"
                >
                  {t("signOut")}
                </button>
              </form>
            </div>
          </header>

          <main className="mx-auto w-full max-w-[1280px] flex-1 px-4 py-6 md:px-8 md:py-8 wide:max-w-none wide:md:min-h-0 wide:md:p-0">
            {children}
          </main>
        </div>
      </div>
    </SidebarCollapseProvider>
  );
}

