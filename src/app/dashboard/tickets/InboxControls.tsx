"use client";

import { useLinkStatus } from "next/link";
import { useRouter } from "next/navigation";
import { Spinner } from "@/components/Spinner";

// Replaces the folder column where there isn't room for it. Hrefs are built
// on the server, like PageSizeSelect's.
export function FolderSelect({
  label,
  value,
  options,
}: {
  label: string;
  value: string;
  options: { value: string; label: string; href: string }[];
}) {
  const router = useRouter();
  return (
    <select
      aria-label={label}
      value={value}
      onChange={(e) => {
        const match = options.find((o) => o.value === e.target.value);
        if (match) router.push(match.href);
      }}
      className="w-full rounded-[10px] border border-border bg-surface px-2.5 py-2 text-sm font-semibold text-ink"
    >
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

/** Immediate feedback on a clicked link while the server renders the ticket. */
export function LinkPending() {
  const { pending } = useLinkStatus();
  return pending ? <Spinner className="h-3.5 w-3.5 shrink-0 text-primary" /> : null;
}
