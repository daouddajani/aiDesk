"use client";

import { useActionState, useState } from "react";
import { useTranslations } from "next-intl";
import { SubmitButton } from "@/components/SubmitButton";
import {
  COMPONENT_STATUSES,
  INCIDENT_IMPACTS,
  INCIDENT_STATUSES,
  MAINTENANCE_STATUSES,
  isClosingStatus,
  type IncidentKind,
} from "@/lib/statusPage";
import {
  addComponent,
  archiveComponent,
  deleteIncident,
  moveComponent,
  postIncidentUpdate,
  renameComponent,
  reportIncident,
  scheduleMaintenance,
  updateComponentStatus,
} from "./actions";

const INPUT =
  "w-full rounded-[10px] border border-border bg-surface-alt px-3.5 py-2.5 text-[13.5px] text-ink";
const LABEL = "block text-xs font-bold text-ink-sub";
const PRIMARY_BUTTON =
  "rounded-[10px] bg-primary px-4 py-2.5 text-sm font-bold text-white transition-opacity hover:opacity-90 disabled:opacity-50";
const SMALL_BUTTON =
  "shrink-0 rounded-[10px] border border-border bg-surface px-3 py-1.5 text-xs font-bold text-ink transition-colors hover:bg-surface-alt disabled:opacity-50";

type ComponentOption = { id: string; name: string };

function ErrorText({ error }: { error?: string }) {
  return error ? <p className="w-full text-xs text-danger">{error}</p> : null;
}

// ── Services ────────────────────────────────────────────────────────────────

export function AddComponentForm() {
  const t = useTranslations("statusPage");
  const [state, formAction] = useActionState(addComponent, undefined);
  return (
    <form action={formAction} className="flex flex-wrap items-end gap-2">
      <label className="min-w-48 flex-1 space-y-1">
        <span className={LABEL}>{t("services.name")}</span>
        <input name="name" required maxLength={80} placeholder={t("services.namePlaceholder")} className={INPUT} />
      </label>
      <label className="min-w-48 flex-[2] space-y-1">
        <span className={LABEL}>{t("services.description")}</span>
        <input name="description" maxLength={200} className={INPUT} />
      </label>
      <SubmitButton className={PRIMARY_BUTTON}>{t("services.add")}</SubmitButton>
      <ErrorText error={state?.error} />
    </form>
  );
}

export function ComponentStatusSelect({
  componentId,
  status,
}: {
  componentId: string;
  status: string;
}) {
  const tp = useTranslations("statusPublic");
  const [state, formAction] = useActionState(updateComponentStatus, undefined);
  return (
    <form action={formAction} className="flex items-center gap-2">
      <input type="hidden" name="componentId" value={componentId} />
      <select
        name="status"
        defaultValue={status}
        onChange={(e) => e.currentTarget.form?.requestSubmit()}
        className="rounded-[10px] border border-border bg-surface-alt px-2.5 py-1.5 text-[13px] text-ink"
      >
        {COMPONENT_STATUSES.map((s) => (
          <option key={s} value={s}>
            {tp(`componentStatus.${s}`)}
          </option>
        ))}
      </select>
      {state?.error && <span className="text-xs text-danger">{state.error}</span>}
    </form>
  );
}

export function RenameComponentForm({ componentId, name }: { componentId: string; name: string }) {
  const t = useTranslations("statusPage");
  const [state, formAction] = useActionState(renameComponent, undefined);
  return (
    <form action={formAction} className="flex items-center gap-2">
      <input type="hidden" name="componentId" value={componentId} />
      <input
        name="name"
        required
        maxLength={80}
        defaultValue={name}
        className="min-w-0 flex-1 rounded-[10px] border border-border bg-surface-alt px-2.5 py-1.5 text-[13.5px] text-ink"
      />
      <SubmitButton className={SMALL_BUTTON}>{t("save")}</SubmitButton>
      {state?.error && <span className="text-xs text-danger">{state.error}</span>}
    </form>
  );
}

export function MoveComponentButton({
  componentId,
  direction,
  disabled,
}: {
  componentId: string;
  direction: "up" | "down";
  disabled: boolean;
}) {
  const t = useTranslations("statusPage");
  const [, formAction] = useActionState(moveComponent, undefined);
  return (
    <form action={formAction}>
      <input type="hidden" name="componentId" value={componentId} />
      <input type="hidden" name="direction" value={direction} />
      <SubmitButton className={SMALL_BUTTON} disabled={disabled}>
        <span aria-label={direction === "up" ? t("moveUp") : t("moveDown")}>
          {direction === "up" ? "↑" : "↓"}
        </span>
      </SubmitButton>
    </form>
  );
}

export function ArchiveComponentButton({ componentId }: { componentId: string }) {
  const t = useTranslations("statusPage");
  const [state, formAction] = useActionState(archiveComponent, undefined);
  return (
    <form action={formAction} className="flex items-center gap-2">
      <input type="hidden" name="componentId" value={componentId} />
      <SubmitButton className={SMALL_BUTTON}>{t("services.archive")}</SubmitButton>
      {state?.error && <span className="text-xs text-danger">{state.error}</span>}
    </form>
  );
}

// ── Incidents & maintenance ─────────────────────────────────────────────────

function AffectedServices({ components }: { components: ComponentOption[] }) {
  const t = useTranslations("statusPage");
  if (components.length === 0) return null;
  return (
    <fieldset className="space-y-1">
      <legend className={LABEL}>{t("incident.affected")}</legend>
      <div className="flex flex-wrap gap-x-4 gap-y-1.5">
        {components.map((c) => (
          <label key={c.id} className="flex items-center gap-2 text-sm text-ink">
            <input type="checkbox" name="componentIds" value={c.id} className="h-4 w-4 rounded border-border" />
            {c.name}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export function ReportIncidentForm({ components }: { components: ComponentOption[] }) {
  const t = useTranslations("statusPage");
  const tp = useTranslations("statusPublic");
  const [state, formAction] = useActionState(reportIncident, undefined);
  return (
    <form action={formAction} className="space-y-3">
      <div className="grid gap-3 md:grid-cols-[2fr_1fr]">
        <label className="space-y-1">
          <span className={LABEL}>{t("incident.title")}</span>
          <input name="title" required maxLength={150} placeholder={t("incident.titlePlaceholder")} className={INPUT} />
        </label>
        <label className="space-y-1">
          <span className={LABEL}>{t("incident.impact")}</span>
          <select name="impact" defaultValue="minor" className={INPUT}>
            {INCIDENT_IMPACTS.map((i) => (
              <option key={i} value={i}>
                {tp(`impact.${i}`)}
              </option>
            ))}
          </select>
        </label>
      </div>
      <AffectedServices components={components} />
      {components.length > 0 && (
        <label className="block space-y-1 md:max-w-xs">
          <span className={LABEL}>{t("incident.setStatus")}</span>
          <select name="setStatus" defaultValue="" className={INPUT}>
            <option value="">{t("incident.keepStatus")}</option>
            {COMPONENT_STATUSES.filter((s) => s !== "operational").map((s) => (
              <option key={s} value={s}>
                {tp(`componentStatus.${s}`)}
              </option>
            ))}
          </select>
        </label>
      )}
      <label className="block space-y-1">
        <span className={LABEL}>{t("incident.message")}</span>
        <textarea name="message" required rows={3} maxLength={4000} placeholder={t("incident.messagePlaceholder")} className={INPUT} />
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <SubmitButton className={PRIMARY_BUTTON}>{t("incident.submit")}</SubmitButton>
        <ErrorText error={state?.error} />
      </div>
    </form>
  );
}

export function ScheduleMaintenanceForm({ components }: { components: ComponentOption[] }) {
  const t = useTranslations("statusPage");
  const [state, formAction] = useActionState(scheduleMaintenance, undefined);
  return (
    <form action={formAction} className="space-y-3">
      <label className="block space-y-1">
        <span className={LABEL}>{t("maintenance.title")}</span>
        <input name="title" required maxLength={150} placeholder={t("maintenance.titlePlaceholder")} className={INPUT} />
      </label>
      <div className="grid gap-3 md:grid-cols-2">
        <label className="space-y-1">
          <span className={LABEL}>{t("maintenance.start")}</span>
          <input type="datetime-local" name="start" required className={INPUT} />
        </label>
        <label className="space-y-1">
          <span className={LABEL}>{t("maintenance.end")}</span>
          <input type="datetime-local" name="end" required className={INPUT} />
        </label>
      </div>
      <p className="text-xs font-semibold text-ink-sub">{t("maintenance.timezoneHint")}</p>
      <AffectedServices components={components} />
      <label className="block space-y-1">
        <span className={LABEL}>{t("incident.message")}</span>
        <textarea name="message" required rows={3} maxLength={4000} className={INPUT} />
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <SubmitButton className={PRIMARY_BUTTON}>{t("maintenance.submit")}</SubmitButton>
        <ErrorText error={state?.error} />
      </div>
    </form>
  );
}

export function PostUpdateForm({
  incidentId,
  kind,
  currentStatus,
  hasComponents,
}: {
  incidentId: string;
  kind: IncidentKind;
  currentStatus: string;
  hasComponents: boolean;
}) {
  const t = useTranslations("statusPage");
  const tp = useTranslations("statusPublic");
  const [state, formAction] = useActionState(postIncidentUpdate, undefined);
  const statuses: readonly string[] = kind === "maintenance" ? MAINTENANCE_STATUSES : INCIDENT_STATUSES;
  const [status, setStatus] = useState(currentStatus);

  return (
    <form action={formAction} className="space-y-2 border-t border-border pt-3">
      <input type="hidden" name="incidentId" value={incidentId} />
      <div className="flex flex-wrap items-end gap-2">
        <label className="space-y-1">
          <span className={LABEL}>{t("update.status")}</span>
          <select
            name="status"
            value={status}
            onChange={(e) => setStatus(e.target.value)}
            className="rounded-[10px] border border-border bg-surface-alt px-2.5 py-2 text-[13px] text-ink"
          >
            {statuses.map((s) => (
              <option key={s} value={s}>
                {tp(`incidentStatus.${s}`)}
              </option>
            ))}
          </select>
        </label>
        {isClosingStatus(status) && hasComponents && (
          <label className="flex items-center gap-2 pb-2 text-sm text-ink">
            <input type="checkbox" name="markOperational" defaultChecked className="h-4 w-4 rounded border-border" />
            {t("update.markOperational")}
          </label>
        )}
      </div>
      <textarea name="message" required rows={2} maxLength={4000} placeholder={t("update.messagePlaceholder")} className={INPUT} />
      <div className="flex flex-wrap items-center gap-3">
        <SubmitButton className={PRIMARY_BUTTON}>{t("update.submit")}</SubmitButton>
        <ErrorText error={state?.error} />
      </div>
    </form>
  );
}

export function DeleteIncidentButton({ incidentId }: { incidentId: string }) {
  const t = useTranslations("statusPage");
  const [state, formAction] = useActionState(deleteIncident, undefined);
  return (
    <form action={formAction} className="flex items-center gap-2">
      <input type="hidden" name="incidentId" value={incidentId} />
      <SubmitButton className={SMALL_BUTTON}>{t("delete")}</SubmitButton>
      {state?.error && <span className="text-xs text-danger">{state.error}</span>}
    </form>
  );
}
