"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { createClient } from "@/lib/supabase/client";

type Toast = {
  id: string;
  // null for badge notifications, which link to the profile instead.
  ticketId: string | null;
  ticketSubject: string;
  isInternal: boolean;
  isMention: boolean;
  authorLabel: string;
  commentPreview: string;
};

const AUTO_DISMISS_MS = 8000;

export function TicketUpdateNotifications({ userId }: { userId: string }) {
  const t = useTranslations("notifications");
  const [toasts, setToasts] = useState<Toast[]>([]);

  useEffect(() => {
    const supabase = createClient();
    let channel: ReturnType<typeof supabase.channel> | null = null;
    let cancelled = false;

    // Realtime authorizes postgres_changes using the session's JWT via
    // realtime.setAuth(), which the client wires up asynchronously on an
    // auth-state-change listener. Subscribing before that resolves joins
    // the channel unauthenticated, so RLS silently delivers nothing —
    // awaiting the session first guarantees setAuth() has already run.
    supabase.auth.getSession().then(({ data: { session } }) => {
      if (cancelled || !session) return;

      channel = supabase
        .channel(`ticket-notify-${userId}`)
        .on(
          "postgres_changes",
          {
            event: "INSERT",
            schema: "public",
            table: "ticket_notifications",
            filter: `agent_id=eq.${userId}`,
          },
          (payload) => {
            const notification = payload.new as {
              id: string;
              ticket_id: string | null;
              ticket_subject: string;
              is_internal: boolean;
              is_mention: boolean;
              author_label: string;
              comment_preview: string;
            };
            setToasts((prev) => [
              ...prev,
              {
                id: crypto.randomUUID(),
                ticketId: notification.ticket_id,
                ticketSubject: notification.ticket_subject,
                isInternal: notification.is_internal,
                isMention: notification.is_mention,
                authorLabel: notification.author_label,
                commentPreview: notification.comment_preview,
              },
            ]);
          },
        )
        .subscribe();
    });

    return () => {
      cancelled = true;
      if (channel) supabase.removeChannel(channel);
    };
  }, [userId]);

  const dismiss = (id: string) =>
    setToasts((prev) => prev.filter((toast) => toast.id !== id));

  if (toasts.length === 0) return null;

  return (
    <div className="fixed inset-x-4 top-4 z-50 flex flex-col items-stretch gap-2 md:inset-x-auto md:end-6 md:top-20 md:w-80">
      {toasts.map((toast) => (
        <UpdateToast
          key={toast.id}
          toast={toast}
          onDismiss={() => dismiss(toast.id)}
          newInternalCommentLabel={t("newInternalComment")}
          newReplyLabel={t("newReply")}
          mentionedLabel={t("mentioned")}
          badgeEarnedLabel={t("badgeEarned")}
          viewBadgesLabel={t("viewBadges")}
          fromLabel={t("from")}
          viewLabel={t("view")}
        />
      ))}
    </div>
  );
}

function UpdateToast({
  toast,
  onDismiss,
  newInternalCommentLabel,
  newReplyLabel,
  mentionedLabel,
  badgeEarnedLabel,
  viewBadgesLabel,
  fromLabel,
  viewLabel,
}: {
  toast: Toast;
  onDismiss: () => void;
  newInternalCommentLabel: string;
  newReplyLabel: string;
  mentionedLabel: string;
  badgeEarnedLabel: string;
  viewBadgesLabel: string;
  fromLabel: string;
  viewLabel: string;
}) {
  useEffect(() => {
    const timer = setTimeout(onDismiss, AUTO_DISMISS_MS);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="flex items-start gap-3 rounded-2xl border border-border bg-surface p-3.5 shadow-card">
      <span className="mt-0.5 inline-flex h-2 w-2 shrink-0 rounded-full bg-info" />
      <div className="min-w-0 flex-1">
        <div className="text-[11.5px] font-bold tracking-wide text-info uppercase">
          {!toast.ticketId
            ? badgeEarnedLabel
            : toast.isMention
            ? mentionedLabel
            : toast.isInternal
              ? newInternalCommentLabel
              : newReplyLabel}
        </div>
        <div className="mt-0.5 truncate text-[13.5px] font-semibold text-ink">
          {toast.ticketSubject}
        </div>
        {toast.ticketId && (
          <div className="truncate text-xs text-ink-sub">
            {fromLabel} {toast.authorLabel}
          </div>
        )}
        <div className="mt-0.5 line-clamp-2 text-xs text-ink-sub">
          {toast.commentPreview}
        </div>
        <Link
          href={toast.ticketId ? `/dashboard/tickets/${toast.ticketId}` : "/profile"}
          onClick={onDismiss}
          className="mt-1.5 inline-block text-xs font-bold text-primary hover:underline"
        >
          {toast.ticketId ? viewLabel : viewBadgesLabel}
        </Link>
      </div>
      <button
        type="button"
        onClick={onDismiss}
        aria-label="Dismiss"
        className="shrink-0 text-ink-sub hover:text-ink"
      >
        ×
      </button>
    </div>
  );
}
