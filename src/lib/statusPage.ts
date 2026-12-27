// Shared by the public /status/<slug> page and the admin /dashboard/status
// page. Labels live in messages/*.json under statusPublic.*; Tailwind classes
// are listed literally so class scanning keeps them.

export const STATUS_SLUG_RE = /^[a-z0-9]([a-z0-9-]{1,38}[a-z0-9])$/;

export const COMPONENT_STATUSES = [
  "operational",
  "degraded",
  "partial_outage",
  "major_outage",
  "maintenance",
] as const;
export type ComponentStatus = (typeof COMPONENT_STATUSES)[number];

export const INCIDENT_IMPACTS = ["minor", "major", "critical"] as const;
export type IncidentImpact = (typeof INCIDENT_IMPACTS)[number];

export const INCIDENT_STATUSES = [
  "investigating",
  "identified",
  "monitoring",
  "resolved",
] as const;
export const MAINTENANCE_STATUSES = ["scheduled", "in_progress", "completed"] as const;
export type IncidentKind = "incident" | "maintenance";

export function isClosingStatus(status: string) {
  return status === "resolved" || status === "completed";
}

export type MaintenancePhase = "upcoming" | "running" | "overrun" | "ended";

// Where open maintenance stands right now. Scheduled maintenance counts as
// running during its planned window even if nobody moved it to in_progress;
// nothing is written to the database, the page just follows the clock.
export function maintenancePhase(
  status: string,
  start: string,
  end: string,
  now: number,
): MaintenancePhase {
  const pastEnd = now >= Date.parse(end);
  if (status === "in_progress") return pastEnd ? "overrun" : "running";
  if (now < Date.parse(start)) return "upcoming";
  return pastEnd ? "ended" : "running";
}

// Worst first — the overall banner shows the worst active service status.
const SEVERITY: Record<ComponentStatus, number> = {
  major_outage: 4,
  partial_outage: 3,
  degraded: 2,
  maintenance: 1,
  operational: 0,
};

export function worstStatus(statuses: string[]): ComponentStatus {
  let worst: ComponentStatus = "operational";
  for (const s of statuses) {
    const status = s as ComponentStatus;
    if ((SEVERITY[status] ?? 0) > SEVERITY[worst]) worst = status;
  }
  return worst;
}

export const COMPONENT_STATUS_DOT: Record<ComponentStatus, string> = {
  operational: "bg-emerald-500",
  degraded: "bg-amber-400",
  partial_outage: "bg-orange-500",
  major_outage: "bg-red-600",
  maintenance: "bg-sky-500",
};

export const COMPONENT_STATUS_TEXT: Record<ComponentStatus, string> = {
  operational: "text-emerald-700 dark:text-emerald-400",
  degraded: "text-amber-700 dark:text-amber-400",
  partial_outage: "text-orange-700 dark:text-orange-400",
  major_outage: "text-red-700 dark:text-red-400",
  maintenance: "text-sky-700 dark:text-sky-400",
};

export const BANNER_CLASSES: Record<ComponentStatus, string> = {
  operational: "bg-emerald-600 text-white",
  degraded: "bg-amber-500 text-white",
  partial_outage: "bg-orange-600 text-white",
  major_outage: "bg-red-600 text-white",
  maintenance: "bg-sky-600 text-white",
};

export const IMPACT_CLASSES: Record<IncidentImpact, string> = {
  minor: "bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300",
  major: "bg-orange-100 text-orange-800 dark:bg-orange-500/20 dark:text-orange-300",
  critical: "bg-red-100 text-red-800 dark:bg-red-500/20 dark:text-red-300",
};
