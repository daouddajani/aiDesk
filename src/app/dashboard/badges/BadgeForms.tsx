"use client";

import { useActionState, useState } from "react";
import { useTranslations } from "next-intl";
import { SubmitButton } from "@/components/SubmitButton";
import {
  BADGE_COLORS,
  BADGE_EMOJI_PRESETS,
  BADGE_KINDS,
  DEFAULT_MONTHLY_MIN_TICKETS,
  badgeColorClasses,
  type BadgeKind,
} from "@/lib/badges";
import {
  archiveBadge,
  awardMonthlyBadge,
  createBadge,
  removeBadgeAward,
} from "./actions";

const INPUT =
  "w-full rounded-[10px] border border-border bg-surface-alt px-3.5 py-2.5 text-[13.5px] text-ink";
const LABEL = "block text-xs font-bold text-ink-sub";
const PRIMARY_BUTTON =
  "rounded-[10px] bg-primary px-4 py-2.5 text-sm font-bold text-white transition-opacity hover:opacity-90 disabled:opacity-50";
const SMALL_BUTTON =
  "shrink-0 rounded-[10px] border border-border bg-surface px-3 py-1.5 text-xs font-bold text-ink transition-colors hover:bg-surface-alt disabled:opacity-50";

export function CreateBadgeForm() {
  const t = useTranslations("badgesPage");
  const [emoji, setEmoji] = useState(BADGE_EMOJI_PRESETS[0]);
  const [color, setColor] = useState<string>("amber");
  const [kind, setKind] = useState<BadgeKind>("closed_milestone");
  // Uncontrolled fields are reset by React after a form action; the
  // controlled ones (emoji/color/kind) are reset here on success.
  const [state, formAction] = useActionState(
    async (prev: unknown, formData: FormData) => {
      const result = await createBadge(prev, formData);
      if (result?.success) {
        setEmoji(BADGE_EMOJI_PRESETS[0]);
        setColor("amber");
        setKind("closed_milestone");
      }
      return result;
    },
    undefined,
  );

  const isMonthlyAuto = kind === "fastest_responder" || kind === "quickest_closer";

  return (
    <form
      action={formAction}
      className="space-y-4 rounded-2xl border border-border bg-surface p-5 shadow-card"
    >
      <h2 className="text-base font-extrabold text-ink">{t("create.title")}</h2>

      <div className="grid gap-4 md:grid-cols-2">
        <label className="space-y-1">
          <span className={LABEL}>{t("create.name")}</span>
          <input name="name" required maxLength={60} className={INPUT} />
        </label>
        <label className="space-y-1">
          <span className={LABEL}>{t("create.kind")}</span>
          <select
            name="kind"
            value={kind}
            onChange={(e) => setKind(e.target.value as BadgeKind)}
            className={INPUT}
          >
            {BADGE_KINDS.map((k) => (
              <option key={k} value={k}>
                {t(`kinds.${k}`)}
              </option>
            ))}
          </select>
        </label>
      </div>

      <label className="block space-y-1">
        <span className={LABEL}>{t("create.description")}</span>
        <input name="description" maxLength={200} className={INPUT} />
      </label>

      {kind !== "manual_monthly" && (
        <label className="block space-y-1 md:max-w-xs">
          <span className={LABEL}>
            {isMonthlyAuto ? t("create.minTickets") : t("create.closedCount")}
          </span>
          <input
            key={kind}
            type="number"
            name="threshold"
            min={1}
            required={kind === "closed_milestone"}
            defaultValue={isMonthlyAuto ? DEFAULT_MONTHLY_MIN_TICKETS : undefined}
            placeholder={kind === "closed_milestone" ? "100" : undefined}
            className={INPUT}
          />
        </label>
      )}
      <p className="text-xs font-semibold text-ink-sub">{t(`kindHints.${kind}`)}</p>

      <div className="space-y-1">
        <span className={LABEL}>{t("create.emoji")}</span>
        <div className="flex flex-wrap items-center gap-2">
          {BADGE_EMOJI_PRESETS.map((e) => (
            <button
              key={e}
              type="button"
              onClick={() => setEmoji(e)}
              className={`h-9 w-9 rounded-[10px] border text-lg ${
                emoji === e ? "border-primary ring-2 ring-primary" : "border-border"
              }`}
            >
              {e}
            </button>
          ))}
          <input
            name="emoji"
            required
            maxLength={16}
            value={emoji}
            onChange={(e) => setEmoji(e.target.value)}
            aria-label={t("create.emoji")}
            className="w-20 rounded-[10px] border border-border bg-surface-alt px-2.5 py-1.5 text-center text-lg"
          />
        </div>
      </div>

      <div className="space-y-1">
        <span className={LABEL}>{t("create.color")}</span>
        <input type="hidden" name="color" value={color} />
        <div className="flex flex-wrap items-center gap-2">
          {Object.keys(BADGE_COLORS).map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => setColor(c)}
              aria-label={c}
              className={`flex h-9 w-9 items-center justify-center rounded-full ring-1 ${badgeColorClasses(c)} ${
                color === c ? "outline-2 outline-offset-2 outline-primary" : ""
              }`}
            >
              {emoji}
            </button>
          ))}
        </div>
      </div>

      <div className="flex items-center gap-3">
        <SubmitButton className={PRIMARY_BUTTON}>{t("create.submit")}</SubmitButton>
        {state?.error && <p className="text-sm text-danger">{state.error}</p>}
      </div>
    </form>
  );
}

export function ArchiveBadgeButton({ badgeId }: { badgeId: string }) {
  const t = useTranslations("badgesPage");
  const [state, formAction] = useActionState(archiveBadge, undefined);
  return (
    <form action={formAction} className="flex items-center gap-2">
      <input type="hidden" name="badgeId" value={badgeId} />
      <SubmitButton className={SMALL_BUTTON}>{t("archive")}</SubmitButton>
      {state?.error && <span className="text-xs text-danger">{state.error}</span>}
    </form>
  );
}

export function AwardMonthlyBadgeForm({
  badges,
  agents,
  defaultMonth,
}: {
  badges: { id: string; name: string; emoji: string }[];
  agents: { id: string; name: string }[];
  defaultMonth: string;
}) {
  const t = useTranslations("badgesPage");
  const [state, formAction] = useActionState(awardMonthlyBadge, undefined);

  return (
    <form action={formAction} className="flex flex-wrap items-end gap-3">
      <label className="space-y-1">
        <span className={LABEL}>{t("award.badge")}</span>
        <select name="badgeId" required className={INPUT}>
          {badges.map((b) => (
            <option key={b.id} value={b.id}>
              {b.emoji} {b.name}
            </option>
          ))}
        </select>
      </label>
      <label className="space-y-1">
        <span className={LABEL}>{t("award.month")}</span>
        <input
          type="month"
          name="month"
          required
          defaultValue={defaultMonth}
          className={INPUT}
        />
      </label>
      <label className="space-y-1">
        <span className={LABEL}>{t("award.agent")}</span>
        <select name="agentId" required className={INPUT}>
          {agents.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </select>
      </label>
      <SubmitButton className={PRIMARY_BUTTON}>{t("award.submit")}</SubmitButton>
      {state?.error && <p className="w-full text-sm text-danger">{state.error}</p>}
    </form>
  );
}

export function RemoveAwardButton({ awardId }: { awardId: string }) {
  const t = useTranslations("badgesPage");
  const [state, formAction] = useActionState(removeBadgeAward, undefined);
  return (
    <form action={formAction} className="flex items-center gap-2">
      <input type="hidden" name="awardId" value={awardId} />
      <SubmitButton className={SMALL_BUTTON}>{t("award.remove")}</SubmitButton>
      {state?.error && <span className="text-xs text-danger">{state.error}</span>}
    </form>
  );
}
