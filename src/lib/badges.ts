import type { SupabaseClient } from "@supabase/supabase-js";
import {
  localDateStringToUtcISO,
  todayLocalDateString,
} from "@/lib/timezone";

export const BADGE_KINDS = [
  "closed_milestone",
  "fastest_responder",
  "quickest_closer",
  "manual_monthly",
] as const;
export type BadgeKind = (typeof BADGE_KINDS)[number];

export const MONTHLY_KINDS: BadgeKind[] = [
  "fastest_responder",
  "quickest_closer",
  "manual_monthly",
];

// Stored as the key; Tailwind classes are listed literally so they survive
// class scanning.
export const BADGE_COLORS = {
  amber: "bg-amber-100 ring-amber-300 dark:bg-amber-500/20",
  rose: "bg-rose-100 ring-rose-300 dark:bg-rose-500/20",
  emerald: "bg-emerald-100 ring-emerald-300 dark:bg-emerald-500/20",
  sky: "bg-sky-100 ring-sky-300 dark:bg-sky-500/20",
  violet: "bg-violet-100 ring-violet-300 dark:bg-violet-500/20",
  slate: "bg-slate-100 ring-slate-300 dark:bg-slate-500/20",
} as const;
export type BadgeColor = keyof typeof BADGE_COLORS;

export const BADGE_EMOJI_PRESETS = ["🏆", "⚡", "🚀", "🎯", "⭐", "🔥", "🥇", "💎"];

export const DEFAULT_MONTHLY_MIN_TICKETS = 5;

export function badgeColorClasses(color: string): string {
  return BADGE_COLORS[color as BadgeColor] ?? BADGE_COLORS.slate;
}

/** "December 2026" for a `YYYY-MM-01` period, in the viewer's locale. */
export function formatBadgeMonth(periodMonth: string, locale: string): string {
  return new Intl.DateTimeFormat(locale, {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${periodMonth}T00:00:00Z`));
}

async function badgesEnabled(adminClient: SupabaseClient, companyId: string) {
  const { data } = await adminClient
    .from("companies")
    .select("badges_enabled")
    .eq("id", companyId)
    .single();
  return data?.badges_enabled === true;
}

/**
 * Awards every active closed-ticket milestone the agent has reached. Safe to
 * call repeatedly: the partial unique index on (badge_id, agent_id) turns a
 * repeat into a no-op. Best effort — callers wrap it in try/catch.
 */
export async function awardMilestoneBadges(
  adminClient: SupabaseClient,
  companyId: string,
  agentId: string,
) {
  if (!(await badgesEnabled(adminClient, companyId))) return;

  const [{ data: milestones }, { data: count }, { data: existing }] =
    await Promise.all([
      adminClient
        .from("badges")
        .select("id, threshold")
        .eq("company_id", companyId)
        .eq("kind", "closed_milestone")
        .is("archived_at", null),
      adminClient.rpc("badge_closed_ticket_count", {
        p_company: companyId,
        p_agent: agentId,
      }),
      adminClient
        .from("agent_badges")
        .select("badge_id")
        .eq("agent_id", agentId)
        .is("period_month", null),
    ]);

  const closedCount = Number(count ?? 0);
  const alreadyHas = new Set((existing ?? []).map((row) => row.badge_id));
  const earned = (milestones ?? []).filter(
    (b) => b.threshold && b.threshold <= closedCount && !alreadyHas.has(b.id),
  );

  for (const badge of earned) {
    // Inserted one by one so a concurrent duplicate only fails its own row.
    await adminClient.from("agent_badges").insert({
      company_id: companyId,
      badge_id: badge.id,
      agent_id: agentId,
    });
  }
}

/** The previous calendar month in `timeZone`, as a period and UTC bounds. */
export function previousMonthWindow(timeZone: string) {
  const [year, month] = todayLocalDateString(timeZone).split("-").map(Number);
  const prev = new Date(Date.UTC(year, month - 2, 1));
  const periodMonth = `${prev.getUTCFullYear()}-${String(prev.getUTCMonth() + 1).padStart(2, "0")}-01`;
  const thisMonth = `${year}-${String(month).padStart(2, "0")}-01`;
  return {
    periodMonth,
    from: localDateStringToUtcISO(periodMonth, timeZone),
    to: localDateStringToUtcISO(thisMonth, timeZone),
  };
}

/**
 * Awards last month's Fastest responder / Quickest closer badges for one
 * company. Idempotent via the (badge_id, period_month) unique index, so the
 * daily cron can re-run it safely.
 */
export async function awardMonthlyBadges(
  adminClient: SupabaseClient,
  company: { id: string; timezone: string | null },
) {
  const { data: badges } = await adminClient
    .from("badges")
    .select("id, kind, threshold")
    .eq("company_id", company.id)
    .in("kind", ["fastest_responder", "quickest_closer"])
    .is("archived_at", null);
  if (!badges || badges.length === 0) return 0;

  const { periodMonth, from, to } = previousMonthWindow(company.timezone || "UTC");

  const [{ data: alreadyAwarded }, { data: activeAgents }] = await Promise.all([
    adminClient
      .from("agent_badges")
      .select("badge_id")
      .in(
        "badge_id",
        badges.map((b) => b.id),
      )
      .eq("period_month", periodMonth),
    adminClient
      .from("profiles")
      .select("id")
      .eq("company_id", company.id)
      .eq("disabled", false),
  ]);
  const done = new Set((alreadyAwarded ?? []).map((row) => row.badge_id));
  const eligible = new Set((activeAgents ?? []).map((p) => p.id));

  let awarded = 0;
  for (const badge of badges) {
    if (done.has(badge.id)) continue;

    const { data: stats } = await adminClient.rpc(
      badge.kind === "fastest_responder"
        ? "badge_fastest_responder_stats"
        : "badge_quickest_closer_stats",
      { p_company: company.id, p_from: from, p_to: to },
    );
    const minTickets = badge.threshold ?? DEFAULT_MONTHLY_MIN_TICKETS;
    const ranked = ((stats ?? []) as {
      agent_id: string;
      avg_seconds: number;
      ticket_count: number;
    }[])
      .filter((s) => eligible.has(s.agent_id) && Number(s.ticket_count) >= minTickets)
      .sort(
        (a, b) =>
          a.avg_seconds - b.avg_seconds ||
          Number(b.ticket_count) - Number(a.ticket_count),
      );
    const winner = ranked[0];
    if (!winner) continue;

    const { error } = await adminClient.from("agent_badges").insert({
      company_id: company.id,
      badge_id: badge.id,
      agent_id: winner.agent_id,
      period_month: periodMonth,
    });
    if (!error) awarded += 1;
  }
  return awarded;
}
