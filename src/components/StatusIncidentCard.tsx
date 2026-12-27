import { getLocale, type getTranslations } from "next-intl/server";
import { MaintenanceCountdown } from "@/components/MaintenanceCountdown";
import { formatDate, formatDateTime, formatTime, formatWeekday, formatWindow } from "@/lib/formatDate";
import {
  IMPACT_CLASSES,
  isClosingStatus,
  maintenancePhase,
  type IncidentImpact,
} from "@/lib/statusPage";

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
// that isn't finished gets a violet card that shows its title and date, and
// opens to the countdown, times, affected services and updates. Closed items
// collapse the same way; an open incident always shows everything.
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
  const now = new Date().getTime();
  const phase =
    openWindow && maintenancePhase(incident.status, openWindow.start, openWindow.end, now);

  // Closed items collapse too: maintenance shows its planned window, an
  // incident the time from report to resolution.
  const closedWindow = !isClosingStatus(incident.status)
    ? null
    : incident.scheduled_start && incident.scheduled_end
      ? { start: incident.scheduled_start, end: incident.scheduled_end }
      : { start: incident.created_at, end: incident.resolved_at ?? incident.created_at };
  const cardWindow = openWindow ?? closedWindow;

  const badges = (
    <>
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
    </>
  );

  const details = (
    <>
      {openWindow && (
        <>
          <MaintenanceCountdown
            status={incident.status}
            start={openWindow.start}
            end={openWindow.end}
            serverNow={now}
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
      {affected.length > 0 && (
        <div className="space-y-1.5">
          <p className={`text-xs font-bold ${openWindow ? "text-violet-800 dark:text-violet-200" : "text-ink-sub"}`}>
            {t("statusPublic.affectedSystems")}
          </p>
          <ul className="flex flex-wrap gap-1.5">
            {affected.map((name, i) => (
              <li
                key={i}
                className={`rounded-lg border px-2.5 py-1 text-[13px] font-bold ${
                  openWindow
                    ? "border-violet-300 bg-surface text-violet-800 dark:border-violet-700 dark:text-violet-200"
                    : "border-border bg-surface-alt text-ink"
                }`}
              >
                {name}
              </li>
            ))}
          </ul>
        </div>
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
    </>
  );

  if (cardWindow) {
    return (
      <article
        className={`rounded-2xl shadow-card ${
          openWindow
            ? "border-2 border-violet-500 bg-violet-50 dark:border-violet-400 dark:bg-violet-950"
            : "border border-border bg-surface"
        }`}
      >
        <details className="group">
          <summary className="flex cursor-pointer list-none items-center gap-3 rounded-2xl p-5 [&::-webkit-details-marker]:hidden">
            <div className="min-w-0 flex-1">
              <h3 className={`font-extrabold break-words text-ink ${openWindow ? "text-lg" : "text-[15px]"}`}>{incident.title}</h3>
              <p
                className={`text-sm font-semibold ${openWindow ? "text-violet-800 dark:text-violet-200" : "text-ink-sub"}`}
              >
                <bdi>{formatWindow(cardWindow.start, cardWindow.end, timezone)}</bdi>
              </p>
            </div>
            {openWindow && phase !== "ended" && (
              <span className="shrink-0 rounded-full bg-violet-700 px-3 py-1 text-xs font-bold text-white">
                {t(`statusPublic.incidentStatus.${phase === "upcoming" ? "scheduled" : "in_progress"}`)}
              </span>
            )}
            {!openWindow && <div className="shrink-0">{badges}</div>}
            <svg
              aria-hidden="true"
              viewBox="0 0 20 20"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeLinejoin="round"
              className={`h-5 w-5 shrink-0 transition-transform group-open:rotate-180 ${
                openWindow ? "text-violet-800 dark:text-violet-200" : "text-ink-sub"
              }`}
            >
              <path d="m5 7.5 5 5 5-5" />
            </svg>
          </summary>
          <div className="space-y-4 px-5 pb-5">{details}</div>
        </details>
      </article>
    );
  }

  return (
    <article className="space-y-3 rounded-2xl border border-border bg-surface p-5 shadow-card">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h3 className="text-[15px] font-extrabold text-ink">{incident.title}</h3>
        <div className="flex flex-wrap items-center gap-1.5">{badges}</div>
      </div>
      {details}
    </article>
  );
}
