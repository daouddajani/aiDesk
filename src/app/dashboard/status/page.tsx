import { redirect } from "next/navigation";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { createClient } from "@/lib/supabase/server";
import { getCurrentProfile, getCurrentUser } from "@/lib/currentUser";
import { getCompanyTimezone } from "@/lib/companyTimezone";
import { loadStatusData } from "@/lib/statusPageData";
import { StatusIncidentCard, type StatusIncident } from "@/components/StatusIncidentCard";
import {
  AddComponentForm,
  ArchiveComponentButton,
  ComponentStatusSelect,
  DeleteIncidentButton,
  MoveComponentButton,
  PostUpdateForm,
  RenameComponentForm,
  ReportIncidentForm,
  ScheduleMaintenanceForm,
} from "./StatusForms";
import { IntegrationsSection } from "./IntegrationsSection";

const TH = "px-4 py-2.5 text-[11.5px] font-bold tracking-wide text-ink-sub uppercase";
const CARD = "space-y-4 rounded-2xl border border-border bg-surface p-5 shadow-card";
const H2 = "text-base font-extrabold text-ink";

export default async function StatusAdminPage() {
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

  const [{ data: company }, data, timezone] = await Promise.all([
    supabase
      .from("companies")
      .select("status_page_enabled, status_slug")
      .eq("id", profile.company_id)
      .single(),
    loadStatusData(supabase, profile.company_id),
    getCompanyTimezone(supabase, profile.company_id),
  ]);

  if (!company?.status_page_enabled || !company.status_slug) {
    redirect("/dashboard/settings");
  }

  const { components, activeIncidents, openMaintenance, pastIncidents, updatesByIncident } = data;
  const componentNameById = new Map(components.map((c) => [c.id, c.name]));
  const componentOptions = components.map((c) => ({ id: c.id, name: c.name }));

  const openCard = (incident: StatusIncident) => (
    <StatusIncidentCard
      key={incident.id}
      t={t}
      incident={incident}
      updates={updatesByIncident.get(incident.id) ?? []}
      componentNameById={componentNameById}
      timezone={timezone}
    >
      <PostUpdateForm
        incidentId={incident.id}
        kind={incident.kind === "maintenance" ? "maintenance" : "incident"}
        currentStatus={incident.status}
        hasComponents={(incident.component_ids ?? []).length > 0}
      />
      <div className="flex justify-end">
        <DeleteIncidentButton incidentId={incident.id} />
      </div>
    </StatusIncidentCard>
  );

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-[22px] font-extrabold tracking-tight text-ink md:text-[27px]">
          {t("statusPage.title")}
        </h1>
        <Link
          href={`/status/${company.status_slug}`}
          target="_blank"
          className="rounded-[10px] border border-border bg-surface px-4 py-2 text-sm font-bold text-ink hover:bg-surface-alt"
        >
          {t("statusPage.viewPublic")} ↗
        </Link>
      </div>
      <p className="text-sm text-ink-sub">{t("statusPage.description")}</p>

      <section className={CARD}>
        <h2 className={H2}>{t("statusPage.services.title")}</h2>
        <div className="overflow-x-auto rounded-xl border border-border">
          <table className="w-full min-w-[560px] text-start text-[13.5px]">
            <thead>
              <tr className="divide-x divide-border border-b border-border">
                <th className={TH}>{t("statusPage.services.name")}</th>
                <th className={TH}>{t("statusPage.services.status")}</th>
                <th className={TH}>{t("statusPage.services.actions")}</th>
              </tr>
            </thead>
            <tbody>
              {components.map((c, i) => (
                <tr key={c.id} className="divide-x divide-border border-b border-border last:border-0">
                  <td className="px-4 py-2.5">
                    {/* key resets the uncontrolled input when the saved name changes */}
                    <RenameComponentForm key={c.name} componentId={c.id} name={c.name} />
                  </td>
                  <td className="px-4 py-2.5">
                    <ComponentStatusSelect key={c.status} componentId={c.id} status={c.status} />
                  </td>
                  <td className="px-4 py-2.5">
                    <div className="flex items-center gap-1.5">
                      <MoveComponentButton componentId={c.id} direction="up" disabled={i === 0} />
                      <MoveComponentButton
                        componentId={c.id}
                        direction="down"
                        disabled={i === components.length - 1}
                      />
                      <ArchiveComponentButton componentId={c.id} />
                    </div>
                  </td>
                </tr>
              ))}
              {components.length === 0 && (
                <tr>
                  <td colSpan={3} className="px-4 py-6 text-center text-ink-sub">
                    {t("statusPage.services.empty")}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <AddComponentForm />
      </section>

      <section className="space-y-3">
        <h2 className={H2}>{t("statusPage.active.title")}</h2>
        {activeIncidents.length + openMaintenance.length === 0 ? (
          <p className="text-sm text-ink-sub">{t("statusPage.active.empty")}</p>
        ) : (
          <div className="space-y-3">
            {activeIncidents.map(openCard)}
            {openMaintenance.map(openCard)}
          </div>
        )}
      </section>

      <section className={CARD}>
        <h2 className={H2}>{t("statusPage.incident.heading")}</h2>
        <ReportIncidentForm components={componentOptions} />
      </section>

      <section className={CARD}>
        <h2 className={H2}>{t("statusPage.maintenance.heading")}</h2>
        <ScheduleMaintenanceForm components={componentOptions} />
      </section>

      <IntegrationsSection companyId={profile.company_id} timezone={timezone} />

      <section className="space-y-3">
        <h2 className={H2}>{t("statusPage.history.title")}</h2>
        {pastIncidents.length === 0 ? (
          <p className="text-sm text-ink-sub">{t("statusPage.history.empty")}</p>
        ) : (
          <div className="space-y-3">
            {pastIncidents.map((incident) => (
              <StatusIncidentCard
                key={incident.id}
                t={t}
                incident={incident}
                updates={updatesByIncident.get(incident.id) ?? []}
                componentNameById={componentNameById}
                timezone={timezone}
              >
                <div className="flex justify-end">
                  <DeleteIncidentButton incidentId={incident.id} />
                </div>
              </StatusIncidentCard>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
