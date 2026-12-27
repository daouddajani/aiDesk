"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { maintenancePhase } from "@/lib/statusPage";

// Live countdown on an open maintenance card: to the start before the planned
// window, to the planned end once it is running.
export function MaintenanceCountdown({
  status,
  start,
  end,
  serverNow,
}: {
  status: string;
  start: string;
  end: string;
  // First render uses the server's clock so hydration matches.
  serverNow: number;
}) {
  const t = useTranslations("statusPublic.maintenanceCard");
  const [now, setNow] = useState(serverNow);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  const phase = maintenancePhase(status, start, end, now);
  const inProgress = phase === "running";
  const left = Math.ceil((Date.parse(inProgress ? end : start) - now) / 1000);

  if (phase === "overrun" || phase === "ended") {
    return (
      <p className="flex items-center gap-2.5 text-lg font-extrabold text-violet-800 dark:text-violet-200">
        <span className="h-3 w-3 shrink-0 rounded-full bg-violet-600 motion-safe:animate-pulse dark:bg-violet-400" />
        {t(phase)}
      </p>
    );
  }

  const days = Math.floor(left / 86400);
  const units = [
    ...(days > 0 ? [{ key: "days", value: days }] : []),
    { key: "hours", value: Math.floor((left % 86400) / 3600) },
    { key: "minutes", value: Math.floor((left % 3600) / 60) },
    { key: "seconds", value: left % 60 },
  ];

  return (
    <div className="space-y-2">
      <p className="flex items-center gap-2 text-sm font-extrabold text-violet-800 dark:text-violet-200">
        {inProgress && (
          <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-violet-600 motion-safe:animate-pulse dark:bg-violet-400" />
        )}
        {inProgress ? t("endsIn") : t("startsIn")}
      </p>
      <div role="timer" aria-live="off" className="flex gap-2">
        {units.map(({ key, value }) => (
          <div
            key={key}
            className="w-16 rounded-xl bg-violet-700 py-2 text-center text-white sm:w-20 sm:py-2.5"
          >
            <p className="text-2xl leading-tight font-extrabold tabular-nums sm:text-3xl">
              {String(value).padStart(2, "0")}
            </p>
            <p className="text-[11px] font-bold">{t(key, { count: value })}</p>
          </div>
        ))}
      </div>
    </div>
  );
}
