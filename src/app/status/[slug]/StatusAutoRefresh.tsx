"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

const REFRESH_MS = 60_000;

// Keeps an open status tab current during an outage without a manual reload.
// `nextChangeIn` (ms) refreshes right when maintenance starts or ends.
export function StatusAutoRefresh({ nextChangeIn }: { nextChangeIn: number | null }) {
  const router = useRouter();
  useEffect(() => {
    const timer = setInterval(() => router.refresh(), REFRESH_MS);
    // Later changes are picked up by the regular refresh first.
    const change =
      nextChangeIn !== null && nextChangeIn <= REFRESH_MS
        ? setTimeout(() => router.refresh(), nextChangeIn)
        : undefined;
    return () => {
      clearInterval(timer);
      clearTimeout(change);
    };
  }, [router, nextChangeIn]);
  return null;
}
