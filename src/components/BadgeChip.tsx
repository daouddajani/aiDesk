import { badgeColorClasses } from "@/lib/badges";

// Emoji in a colored circle. `compact` renders just the circle with the
// label in a tooltip (used in tables); otherwise name + sub-line beside it.
export function BadgeChip({
  emoji,
  color,
  name,
  subLine,
  description,
  compact = false,
}: {
  emoji: string;
  color: string;
  name: string;
  subLine?: string;
  description?: string | null;
  compact?: boolean;
}) {
  const circle = (
    <span
      className={`inline-flex shrink-0 items-center justify-center rounded-full ring-1 ${badgeColorClasses(color)} ${
        compact ? "h-7 w-7 text-sm" : "h-11 w-11 text-xl"
      }`}
    >
      {emoji}
    </span>
  );

  if (compact) {
    return (
      <span title={subLine ? `${name} · ${subLine}` : name} aria-label={name}>
        {circle}
      </span>
    );
  }

  return (
    <div className="flex items-center gap-3 rounded-2xl border border-border bg-surface p-3">
      {circle}
      <div className="min-w-0">
        <div className="truncate text-[13.5px] font-bold text-ink">{name}</div>
        {subLine && <div className="text-xs font-semibold text-ink-sub">{subLine}</div>}
        {description && (
          <div className="line-clamp-2 text-xs text-ink-sub">{description}</div>
        )}
      </div>
    </div>
  );
}
