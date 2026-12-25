import { toLocalDateString, getLocalHourMinute } from "@/lib/timezone";
import type { StatusAction } from "@/lib/statusActions";

export type StatusDraftContext = {
  timezone: string;
  services: { id: string; name: string; status: string }[];
  openItems: {
    id: string;
    kind: string;
    title: string;
    status: string;
    service_ids: string[];
    start: string | null;
    end: string | null;
  }[];
  // The bot's last unanswered reply, so "make it major" or "the email one"
  // can be understood.
  previous: {
    message: string;
    draft: StatusAction | null;
    question: string | null;
  } | null;
};

export const STATUS_SYSTEM_PROMPT = `You turn an IT administrator's chat message into one change to their company's public service status page. The administrator reviews your draft before it is published. Reply with strict JSON only, no markdown fences, in exactly one of these shapes:

{"type":"report_incident","title":string,"impact":"minor"|"major"|"critical","message":string,"service_ids":string[],"service_status":"degraded"|"partial_outage"|"major_outage"|null}
{"type":"post_update","incident_id":string,"status":string,"message":string,"mark_operational":boolean}
{"type":"schedule_maintenance","title":string,"message":string,"service_ids":string[],"start":"YYYY-MM-DDTHH:MM","end":"YYYY-MM-DDTHH:MM"}
{"type":"set_service_status","service_ids":string[],"service_status":"operational"|"degraded"|"partial_outage"|"major_outage"|"maintenance"}
{"question":string}

Rules:
- report_incident is for a new problem. If the message is about an incident or maintenance already in "open_items", use post_update with its id.
- post_update status: for kind "incident" use investigating, identified, monitoring or resolved; for kind "maintenance" use scheduled, in_progress or completed. Keep the current status if the message does not change it. "Fixed", "back up" or "done" means resolved or completed, with mark_operational true. Otherwise mark_operational is false.
- set_service_status is only for when the administrator explicitly asks to change a service's status and nothing else.
- Use only ids listed in the input. If the affected service is not listed, use an empty service_ids and null service_status.
- impact: critical when a service is down for everyone, major when a service is down for some or badly affected, minor otherwise.
- start and end are local times in the company timezone. Work out relative times like "tomorrow" from "now".
- title is a short plain headline, at most 80 characters. message is one to three calm, professional sentences for customers.
- State only what the administrator said. Never invent a cause, a fix, a number of affected users or a time estimate, and leave out internal details such as passwords, server names or people's names unless asked to include them.
- Write title, message and question in the language of the administrator's message.
- If "previous" is present, the new message may revise its draft or answer its question. If so, return the complete revised change. If it is clearly about something else, ignore "previous".
- Return {"question"} with one short question when it is unclear what happened, when the message could mean several open items, or when maintenance has no start or end time. If the message is not about service status, use the question to say what you can help with.`;

function toLocal(utc: string, timeZone: string) {
  const { hour, minute } = getLocalHourMinute(utc, timeZone);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${toLocalDateString(utc, timeZone)}T${pad(hour)}:${pad(minute)}`;
}

export function statusUserPrompt(message: string, context: StatusDraftContext): string {
  const { timezone, services, openItems, previous } = context;
  const now = new Date();
  const local = (utc: string | null) => (utc ? toLocal(utc, timezone) : null);
  const draft = previous?.draft;

  return JSON.stringify({
    now: toLocal(now.toISOString(), timezone),
    weekday: now.toLocaleDateString("en-US", { weekday: "long", timeZone: timezone }),
    timezone,
    services,
    open_items: openItems.map((i) => ({ ...i, start: local(i.start), end: local(i.end) })),
    previous: previous && {
      ...previous,
      draft:
        draft?.type === "schedule_maintenance"
          ? { ...draft, start: local(draft.start), end: local(draft.end) }
          : draft,
    },
    message,
  });
}
