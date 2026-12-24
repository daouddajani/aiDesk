import { cache } from "react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { resolveThemeColors, type CompanyThemeConfig } from "@/lib/companyTheme";
import { formatDate, formatDateTime } from "@/lib/formatDate";
import { toLocalDateString } from "@/lib/timezone";
import {
  BANNER_CLASSES,
  COMPONENT_STATUS_DOT,
  COMPONENT_STATUS_TEXT,
  STATUS_SLUG_RE,
  worstStatus,
  type ComponentStatus,
} from "@/lib/statusPage";
import { loadStatusData, STATUS_HISTORY_DAYS } from "@/lib/statusPageData";
import { StatusIncidentCard, type StatusIncident } from "@/components/StatusIncidentCard";
import { StatusAutoRefresh } from "./StatusAutoRefresh";

// Public, no-login page. Everything is read through the service-role client,
// scoped to the one company whose enabled status page has this slug — the
// status tables have no anon access. Only display columns are selected.
const loadCompany = cache(async (slug: string) => {
  if (!STATUS_SLUG_RE.test(slug)) return null;
  const { data } = await createAdminClient()
    .from("companies")
    .select("id, name, logo_url, theme_config, timezone")
    .eq("status_slug", slug)
    .eq("status_page_enabled", true)
    .maybeSingle();
  return data;
});

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const company = await loadCompany(slug);
  const t = await getTranslations("statusPublic");
  return { title: company ? t("metaTitle", { company: company.name }) : t("title") };
}

export default async function PublicStatusPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const company = await loadCompany(slug);
  if (!company) notFound();

  const t = await getTranslations();
  const timezone = company.timezone || "UTC";
  const { components, activeIncidents, openMaintenance, pastIncidents, updatesByIncident } =
    await loadStatusData(createAdminClient(), company.id);

  const componentNameById = new Map(components.map((c) => [c.id, c.name]));
  const overall = worstStatus(components.map((c) => c.status));
  const themeColors = resolveThemeColors(company.theme_config as CompanyThemeConfig | null);
  const themeStyle = themeColors
    ? ({ "--color-primary": themeColors.primaryColor } as React.CSSProperties)
    : undefined;

  // Past incidents grouped by the company-local day they were resolved.
  const pastByDay = new Map<string, StatusIncident[]>();
  for (const incident of pastIncidents) {
    const day = toLocalDateString(incident.resolved_at ?? incident.created_at, timezone);
    pastByDay.set(day, [...(pastByDay.get(day) ?? []), incident]);
  }

  const card = (incident: StatusIncident) => (
    <StatusIncidentCard
      key={incident.id}
      t={t}
      incident={incident}
      updates={updatesByIncident.get(incident.id) ?? []}
      componentNameById={componentNameById}
      timezone={timezone}
    />
  );

  return (
    <main className="flex flex-1 justify-center bg-bg p-4 sm:p-6" style={themeStyle}>
      <StatusAutoRefresh />
      <div className="w-full max-w-3xl space-y-6">
        <header className="flex flex-wrap items-center justify-between gap-3 pt-2">
          {company.logo_url ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={company.logo_url} alt={company.name ?? ""} className="h-10 w-auto" />
          ) : (
            <p className="text-xl font-extrabold tracking-tight text-primary">{company.name}</p>
          )}
          <h1 className="text-sm font-bold tracking-wide text-ink-sub uppercase">
            {t("statusPublic.title")}
          </h1>
        </header>

        <section className={`rounded-2xl p-5 shadow-card ${BANNER_CLASSES[overall]}`}>
          <p className="text-lg font-extrabold">{t(`statusPublic.banner.${overall}`)}</p>
          <p className="text-xs font-semibold opacity-90">
            {t("statusPublic.lastUpdated", { time: formatDateTime(new Date(), timezone) })}
          </p>
        </section>

        {activeIncidents.length > 0 && (
          <section className="space-y-3">
            <h2 className="text-base font-extrabold text-ink">{t("statusPublic.activeIncidents")}</h2>
            {activeIncidents.map(card)}
          </section>
        )}

        {openMaintenance.length > 0 && (
          <section className="space-y-3">
            <h2 className="text-base font-extrabold text-ink">{t("statusPublic.maintenance")}</h2>
            {openMaintenance.map(card)}
          </section>
        )}

        <section className="rounded-2xl border border-border bg-surface shadow-card">
          <h2 className="border-b border-border px-5 py-3 text-base font-extrabold text-ink">
            {t("statusPublic.services")}
          </h2>
          {components.length === 0 ? (
            <p className="px-5 py-6 text-sm text-ink-sub">{t("statusPublic.noServices")}</p>
          ) : (
            <ul className="divide-y divide-border">
              {components.map((c) => {
                const status = c.status as ComponentStatus;
                return (
                  <li key={c.id} className="flex items-center justify-between gap-3 px-5 py-3.5">
                    <div className="min-w-0">
                      <p className="text-[14px] font-bold text-ink">{c.name}</p>
                      {c.description && <p className="text-xs text-ink-sub">{c.description}</p>}
                    </div>
                    <span
                      className={`flex shrink-0 items-center gap-2 text-[13px] font-bold ${COMPONENT_STATUS_TEXT[status] ?? ""}`}
                    >
                      <span className={`h-2.5 w-2.5 rounded-full ${COMPONENT_STATUS_DOT[status] ?? ""}`} />
                      {t(`statusPublic.componentStatus.${status}`)}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <section className="space-y-3">
          <h2 className="text-base font-extrabold text-ink">
            {t("statusPublic.pastIncidents", { days: STATUS_HISTORY_DAYS })}
          </h2>
          {pastByDay.size === 0 ? (
            <p className="text-sm text-ink-sub">{t("statusPublic.noPastIncidents")}</p>
          ) : (
            [...pastByDay.entries()].map(([day, incidents]) => (
              <div key={day} className="space-y-2">
                <h3 className="text-xs font-bold tracking-wide text-ink-sub uppercase">
                  {formatDate(`${day}T12:00:00Z`, "UTC")}
                </h3>
                {incidents.map(card)}
              </div>
            ))
          )}
        </section>
      </div>
    </main>
  );
}
