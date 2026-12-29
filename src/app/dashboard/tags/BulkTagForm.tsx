"use client";

import {
  useEffect,
  useRef,
  useState,
  useTransition,
  type FormEvent,
  type ReactNode,
} from "react";
import { useTranslations } from "next-intl";
import { tagTickets } from "../tickets/actions";

/**
 * Wraps the tags table. Its row checkboxes belong to this form through
 * `form="bulk-tag"`, because every row already contains a form of its own.
 */
export function BulkTagForm({ children }: { children: ReactNode }) {
  const t = useTranslations("tagsPage.bulk");
  const tableRef = useRef<HTMLDivElement>(null);
  const [selected, setSelected] = useState(0);
  const [message, setMessage] = useState<{ text: string; failed: boolean }>();
  const [pending, startTransition] = useTransition();

  function rowBoxes() {
    return [
      ...(tableRef.current?.querySelectorAll<HTMLInputElement>(
        "input[type=checkbox][name=ticketId]",
      ) ?? []),
    ];
  }

  function syncSelection() {
    const boxes = rowBoxes();
    const checked = boxes.filter((box) => box.checked).length;
    const all = tableRef.current?.querySelector<HTMLInputElement>("[data-select-all]");
    if (all) {
      all.checked = checked > 0 && checked === boxes.length;
      all.indeterminate = checked > 0 && checked < boxes.length;
    }
    setSelected(checked);
  }

  // A saved row can leave the list ("Unconfirmed only"), taking its tick along.
  useEffect(() => {
    const observer = new MutationObserver(syncSelection);
    observer.observe(tableRef.current!, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, []);

  function handleChange(event: FormEvent<HTMLDivElement>) {
    const target = event.target as HTMLInputElement;
    if (target.type !== "checkbox") return;
    if ("selectAll" in target.dataset) {
      for (const box of rowBoxes()) box.checked = target.checked;
    }
    setMessage(undefined);
    syncSelection();
  }

  // Not a form action: React would reset the form afterwards, losing the
  // selection when saving fails.
  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    setMessage(undefined);
    startTransition(async () => {
      const result = await tagTickets(formData);
      if (result.error !== undefined) {
        setMessage({ text: result.error, failed: true });
        return;
      }
      for (const box of rowBoxes()) box.checked = false;
      syncSelection();
      setMessage({ text: t("done", { count: result.count }), failed: false });
    });
  }

  return (
    <div className="space-y-3">
      <div ref={tableRef} onChange={handleChange}>
        {children}
      </div>
      {/* Below the table, so ticking the first box doesn't push the rows down. */}
      <div className="sticky bottom-3 z-10">
        {selected > 0 && (
          <form
            id="bulk-tag"
            onSubmit={handleSubmit}
            className="flex flex-wrap items-center gap-3 rounded-2xl border border-primary bg-surface p-3 text-sm shadow-card"
          >
            <span className="font-bold text-ink">
              {t("selected", { count: selected })}
            </span>
            <input
              type="text"
              name="category"
              required
              maxLength={100}
              list="company-tags"
              aria-label={t("tagLabel")}
              placeholder={t("tagLabel")}
              className="min-w-40 flex-1 rounded-[10px] border border-border bg-surface-alt px-3 py-2 text-[13px] text-ink"
            />
            <button
              type="submit"
              disabled={pending}
              className="rounded-[10px] bg-primary px-4 py-2 text-[13px] font-bold text-white disabled:opacity-50"
            >
              {t("submit", { count: selected })}
            </button>
          </form>
        )}
        <p
          role="status"
          className={`mt-2 w-fit rounded-[10px] border border-border bg-surface px-3 py-2 text-sm font-semibold empty:hidden ${message?.failed ? "text-danger" : "text-success"}`}
        >
          {message?.text}
        </p>
      </div>
    </div>
  );
}
