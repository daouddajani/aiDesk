import type { getTranslations } from "next-intl/server";
import { formatDateTime } from "@/lib/formatDate";
import { IMPACT_CLASSES, type IncidentImpact } from "@/lib/statusPage";

type Translator = Awaited<ReturnType<typeof getTranslations>>;

export type StatusIncident = {
  id: string;
  kind: string;
  title: string;
  impact: string | null;
  status: string;
  component_ids: string[] | null;
  scheduled_start: string | null;
  scheduled_end: string | null;
  created_at: string;
  resolved_at: string | null;
};

export type StatusUpdate = {
  id: string;
  incident_id: string;
  status: string;
  message: string;
  created_at: string;
};

// One incident or maintenance with its update timeline (newest first). Used
// by both the public /status/<slug> page and the admin /dashboard/status page;
// `children` is where the admin page puts its update/delete forms.
export function StatusIncidentCard({
  t,
  incident,
  updates,
  componentNameById,
  timezone,
  children,
}: {
  t: Translator;
  incident: StatusIncident;
  updates: StatusUpdate[];
  componentNameById: Map<string, string>;
  timezone: string;
  children?: React.ReactNode;
}) {
  const affected = (incident.component_ids ?? [])
    .map((id) => componentNameById.get(id))
    .filter(Boolean);

  return (
    <article className="space-y-3 rounded-2xl border border-border bg-surface p-5 shadow-card">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h3 className="text-[15px] font-extrabold text-ink">{incident.title}</h3>
        <div className="flex flex-wrap items-center gap-1.5">
          {incident.impact && (
            <span
              className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${IMPACT_CLASSES[incident.impact as IncidentImpact] ?? ""}`}
            >
              {t(`statusPublic.impact.${incident.impact}`)}
            </span>
          )}
          {incident.kind === "maintenance" && (
            <span className="rounded-full bg-sky-100 px-2.5 py-0.5 text-xs font-bold text-sky-800 dark:bg-sky-500/20 dark:text-sky-300">
              {t("statusPublic.maintenanceBadge")}
            </span>
          )}
        </div>
      </div>

      {incident.kind === "maintenance" && incident.scheduled_start && incident.scheduled_end && (
        <p className="text-sm font-semibold text-ink-sub">
          {t("statusPublic.window", {
            start: formatDateTime(incident.scheduled_start, timezone),
            end: formatDateTime(incident.scheduled_end, timezone),
          })}
        </p>
      )}
      {affected.length > 0 && (
        <p className="text-xs font-semibold text-ink-sub">
          {t("statusPublic.affects", { services: affected.join(", ") })}
        </p>
      )}

      <ol className="space-y-3 border-s-2 border-border ps-4">
        {updates.map((update) => (
          <li key={update.id} className="space-y-0.5">
            <div className="flex flex-wrap items-baseline gap-x-2 text-[13px]">
              <span className="font-bold text-ink">
                {t(`statusPublic.incidentStatus.${update.status}`)}
              </span>
              <span className="text-xs text-ink-sub">
                {formatDateTime(update.created_at, timezone)}
              </span>
            </div>
            <p className="text-[13.5px] whitespace-pre-line text-ink">{update.message}</p>
          </li>
        ))}
      </ol>

      {children}
    </article>
  );
}
