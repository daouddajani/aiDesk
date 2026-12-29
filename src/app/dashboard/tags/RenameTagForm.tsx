"use client";

import { useActionState, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { renameTag } from "../tickets/actions";
import { SubmitButton } from "@/components/SubmitButton";
import { tagKey } from "@/lib/ai/tagLearning";

export function RenameTagForm({
  tag,
  ticketCount,
  tags,
}: {
  tag: string;
  ticketCount: number;
  tags: string[];
}) {
  const t = useTranslations("tagsPage.rename");
  const tCommon = useTranslations("common");
  const [state, formAction] = useActionState(renameTag, undefined);
  const [name, setName] = useState(tag);
  const dialogRef = useRef<HTMLDialogElement>(null);

  const key = tagKey(name);
  const mergesInto =
    key === tagKey(tag) ? undefined : tags.find((other) => tagKey(other) === key);

  return (
    <>
      <button
        type="button"
        onClick={() => dialogRef.current?.showModal()}
        className="rounded-[10px] border border-border bg-surface px-4 py-2 text-sm font-bold text-ink hover:bg-surface-alt"
      >
        {t("trigger")}
      </button>
      <dialog
        ref={dialogRef}
        className="m-auto w-full max-w-md rounded-2xl border border-border bg-surface p-6 text-ink backdrop:bg-black/40"
      >
        <form action={formAction} className="grid gap-4">
          <h2 className="font-extrabold text-ink">{t("title", { tag })}</h2>
          <input type="hidden" name="from" value={tag} />

          <div className="space-y-1">
            <label htmlFor="tag-name" className="text-[12.5px] font-bold text-ink-sub">
              {t("nameLabel")}
            </label>
            <input
              id="tag-name"
              name="to"
              list="company-tags"
              required
              maxLength={100}
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full rounded-[10px] border border-border bg-surface-alt px-3.5 py-2.5 text-[13.5px] text-ink"
            />
          </div>

          <p className="text-sm text-ink-sub">{t("countNote", { count: ticketCount })}</p>
          <p role="status" className="text-sm font-semibold text-danger empty:hidden">
            {mergesInto && t("mergeNote", { tag: mergesInto })}
          </p>

          {state?.error && <p className="text-sm text-danger">{state.error}</p>}

          <div className="flex items-center justify-between gap-2 pt-2">
            <button
              type="button"
              onClick={() => dialogRef.current?.close()}
              className="text-sm font-semibold text-ink-sub hover:underline"
            >
              {tCommon("cancel")}
            </button>
            <div className="w-36">
              <SubmitButton>{t(mergesInto ? "submitMerge" : "submit")}</SubmitButton>
            </div>
          </div>
        </form>
      </dialog>
    </>
  );
}
