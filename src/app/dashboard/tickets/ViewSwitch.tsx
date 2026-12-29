import { getTranslations } from "next-intl/server";
import type { TicketView } from "@/lib/ticketView";
import { switchTicketView } from "./actions";

export async function ViewSwitch({ view }: { view: TicketView }) {
  const t = await getTranslations("inbox.view");
  return (
    <form
      action={switchTicketView}
      role="group"
      aria-label={t("label")}
      className="flex items-center gap-1 rounded-[10px] border border-border bg-surface p-1"
    >
      {(["table", "inbox"] as const).map((option) => (
        <button
          key={option}
          type="submit"
          name="view"
          value={option}
          aria-pressed={view === option}
          className={`rounded-lg px-3 py-1.5 text-[13px] font-semibold transition-colors ${
            view === option ? "bg-primary text-white" : "text-ink-sub hover:bg-surface-alt"
          }`}
        >
          {t(option)}
        </button>
      ))}
    </form>
  );
}
