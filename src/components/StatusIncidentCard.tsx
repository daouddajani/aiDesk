import { getLocale, type getTranslations } from "next-intl/server";
import { MaintenanceCountdown } from "@/components/MaintenanceCountdown";
import { formatDate, formatDateTime, formatTime, formatWeekday } from "@/lib/formatDate";
import { IMPACT_CLASSES, isClosingStatus, type IncidentImpact } from "@/lib/statusPage";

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
// `children` is where the admin page puts its update/delete forms. Maintenance
// that isn't finished gets a violet card with a countdown so it stands out.
export async function StatusIncidentCard({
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
  const locale = await getLocale();
  const openWindow =
    incident.kind === "maintenance" &&
    !isClosingStatus(incident.status) &&
    incident.scheduled_start &&
    incident.scheduled_end
      ? { start: incident.scheduled_start, end: incident.scheduled_end }
      : null;

  return (
    <article
      className={`rounded-2xl p-5 shadow-card ${
        openWindow
          ? "space-y-4 border-2 border-violet-500 bg-violet-50 dark:border-violet-400 dark:bg-violet-950"
          : "space-y-3 border border-border bg-surface"
      }`}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h3 className={`font-extrabold text-ink ${openWindow ? "text-lg" : "text-[15px]"}`}>{incident.title}</h3>
        <div className="flex flex-wrap items-center gap-1.5">
          {incident.impact && (
            <span
              className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${IMPACT_CLASSES[incident.impact as IncidentImpact] ?? ""}`}
            >
              {t(`statusPublic.impact.${incident.impact}`)}
            </span>
          )}
          {openWindow && (
            <span className="rounded-full bg-violet-700 px-3 py-1 text-xs font-bold text-white">
              {t(`statusPublic.incidentStatus.${incident.status}`)}
            </span>
          )}
          {incident.kind === "maintenance" && !openWindow && (
            <span className="rounded-full bg-sky-100 px-2.5 py-0.5 text-xs font-bold text-sky-800 dark:bg-sky-500/20 dark:text-sky-300">
              {t("statusPublic.maintenanceBadge")}
            </span>
          )}
        </div>
      </div>

      {openWindow && (
        <>
          <MaintenanceCountdown
            status={incident.status}
            start={openWindow.start}
            end={openWindow.end}
            serverNow={new Date().getTime()}
          />
          <div className="space-y-1.5">
            <dl className="grid gap-2 sm:grid-cols-2">
              {(["start", "end"] as const).map((edge) => (
                <div
                  key={edge}
                  className="rounded-xl border border-violet-200 bg-surface px-4 py-3 dark:border-violet-800"
                >
                  <dt className="text-xs font-bold text-violet-800 dark:text-violet-200">
                    {t(`statusPublic.maintenanceCard.${edge}`)}
                  </dt>
                  <dd>
                    <span className="block text-xl font-extrabold text-ink">
                      <bdi>{formatTime(openWindow[edge], timezone)}</bdi>
                    </span>
                    <span className="block text-sm font-semibold text-ink">
                      {formatWeekday(openWindow[edge], timezone, locale)}{" "}
                      <bdi>{formatDate(openWindow[edge], timezone)}</bdi>
                    </span>
                  </dd>
                </div>
              ))}
            </dl>
            <p className="text-xs font-semibold text-ink-sub">
              {t("statusPublic.maintenanceCard.timezone", { timezone })}
            </p>
          </div>
        </>
      )}
      {incident.kind === "maintenance" && !openWindow && incident.scheduled_start && incident.scheduled_end && (
        <p className="text-sm font-semibold text-ink-sub">
          {t("statusPublic.window", {
            start: formatDateTime(incident.scheduled_start, timezone),
            end: formatDateTime(incident.scheduled_end, timezone),
          })}
        </p>
      )}
      {affected.length > 0 && (
        <p className={`font-semibold ${openWindow ? "text-sm text-ink" : "text-xs text-ink-sub"}`}>
          {t("statusPublic.affects", { services: affected.join(", ") })}
        </p>
      )}

      <ol className={`space-y-3 border-s-2 ps-4 ${openWindow ? "border-violet-300 dark:border-violet-700" : "border-border"}`}>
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
