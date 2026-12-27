import { cache } from "react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { resolveThemeColors, type CompanyThemeConfig } from "@/lib/companyTheme";
import { formatDate, formatDateTime, formatWindow } from "@/lib/formatDate";
import { toLocalDateString } from "@/lib/timezone";
import {
  BANNER_CLASSES,
  COMPONENT_STATUS_DOT,
  COMPONENT_STATUS_TEXT,
  STATUS_SLUG_RE,
  maintenancePhase,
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
  const now = new Date().getTime();

  // Maintenance under way that affects listed services takes over the banner.
  const running = openMaintenance.flatMap((m) => {
    const services = components.filter((c) => m.component_ids?.includes(c.id));
    if (!m.scheduled_start || !m.scheduled_end || services.length === 0) return [];
    const phase = maintenancePhase(m.status, m.scheduled_start, m.scheduled_end, now);
    if (phase !== "running" && phase !== "overrun") return [];
    return [{ id: m.id, title: m.title, start: m.scheduled_start, end: m.scheduled_end, services }];
  });
  const underMaintenance = new Set(running.flatMap((m) => m.services.map((s) => s.id)));
  const statusOf = (c: { id: string; status: string }) =>
    (c.status === "operational" && underMaintenance.has(c.id)
      ? "maintenance"
      : c.status) as ComponentStatus;
  const overall = worstStatus(components.map(statusOf));
  // An outage must stay visible next to running maintenance.
  const showOverall =
    running.length === 0 || (overall !== "operational" && overall !== "maintenance");

  const upcomingChanges = openMaintenance
    .flatMap((m) => [m.scheduled_start, m.scheduled_end])
    .map((time) => (time ? Date.parse(time) - now : 0))
    .filter((ms) => ms > 0);
  const nextChangeIn = upcomingChanges.length > 0 ? Math.min(...upcomingChanges) : null;

  const lastUpdated = (
    <p className="text-xs font-semibold opacity-90">
      {t("statusPublic.lastUpdated", { time: formatDateTime(new Date(now), timezone) })}
    </p>
  );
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
      <StatusAutoRefresh nextChangeIn={nextChangeIn} />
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

        {showOverall && (
          <section className={`rounded-2xl p-5 shadow-card ${BANNER_CLASSES[overall]}`}>
            <p className="text-lg font-extrabold">{t(`statusPublic.banner.${overall}`)}</p>
            {lastUpdated}
          </section>
        )}

        {running.map((m, i) => (
          <section key={m.id} className="space-y-3 rounded-2xl bg-violet-700 p-5 text-white shadow-card">
            <div>
              <p className="text-sm font-bold">{t("statusPublic.banner.maintenance")}</p>
              <p className="text-2xl font-extrabold break-words">{m.title}</p>
              <p className="text-sm font-semibold">
                <bdi>{formatWindow(m.start, m.end, timezone)}</bdi>
              </p>
            </div>
            <div className="space-y-1.5">
              <p className="text-sm font-bold">{t("statusPublic.affectedSystems")}</p>
              <ul className="flex flex-wrap gap-1.5">
                {m.services.map((s) => (
                  <li key={s.id} className="rounded-full bg-white px-3 py-1 text-sm font-bold text-violet-800">
                    {s.name}
                  </li>
                ))}
              </ul>
            </div>
            {!showOverall && i === 0 && lastUpdated}
          </section>
        ))}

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
                const status = statusOf(c);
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
