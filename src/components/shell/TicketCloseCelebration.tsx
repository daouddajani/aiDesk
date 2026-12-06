"use client";

import { useEffect, useRef, useState } from "react";
import type { CSSProperties } from "react";
import { createClient } from "@/lib/supabase/client";

type Strip = {
  dx: number;
  dy: number;
  rot: number;
  color: string;
  delay: number;
};

type Burst = { id: string; strips: Strip[] };

const COLORS = ["#f43f5e", "#f59e0b", "#10b981", "#3b82f6", "#a855f7", "#ec4899"];
const STRIP_COUNT = 26;
const BURST_MS = 1800;
// A close counts as "just happened" if closed_at is this recent. Later edits
// to an already-closed ticket carry an old closed_at and are ignored.
const FRESH_CLOSE_MS = 30_000;

function makeStrips(): Strip[] {
  return Array.from({ length: STRIP_COUNT }, (_, i) => {
    // Fan upwards from the cone mouth, between -65° and +65° off vertical.
    const angle = ((Math.random() * 130 - 65) * Math.PI) / 180;
    const distance = 140 + Math.random() * 160;
    return {
      dx: Math.sin(angle) * distance,
      dy: -Math.cos(angle) * distance,
      rot: Math.random() * 720 - 360,
      color: COLORS[i % COLORS.length],
      delay: Math.random() * 80,
    };
  });
}

export function TicketCloseCelebration({ companyId }: { companyId: string }) {
  const [bursts, setBursts] = useState<Burst[]>([]);
  const seen = useRef(new Set<string>());

  useEffect(() => {
    const supabase = createClient();
    let channel: ReturnType<typeof supabase.channel> | null = null;
    let cancelled = false;

    // Same ordering as TicketNotifications: wait for the session so
    // realtime.setAuth() has run, otherwise RLS silently delivers nothing.
    supabase.auth.getSession().then(({ data: { session } }) => {
      if (cancelled || !session) return;

      channel = supabase
        .channel(`tickets-close-${companyId}`)
        .on(
          "postgres_changes",
          {
            event: "UPDATE",
            schema: "public",
            table: "tickets",
            filter: `company_id=eq.${companyId}`,
          },
          (payload) => {
            // payload.old only carries the primary key (default replica
            // identity), so a fresh close is detected from the new row alone.
            const ticket = payload.new as {
              id: string;
              status: string;
              closed_at: string | null;
              archived_at: string | null;
            };
            if (
              ticket.status !== "closed" ||
              ticket.archived_at ||
              !ticket.closed_at ||
              Date.now() - new Date(ticket.closed_at).getTime() > FRESH_CLOSE_MS
            ) {
              return;
            }
            const key = `${ticket.id}:${ticket.closed_at}`;
            if (seen.current.has(key)) return;
            seen.current.add(key);

            const burst = { id: crypto.randomUUID(), strips: makeStrips() };
            setBursts((prev) => [...prev, burst]);
            setTimeout(
              () => setBursts((prev) => prev.filter((b) => b.id !== burst.id)),
              BURST_MS,
            );
          },
        )
        .subscribe();
    });

    return () => {
      cancelled = true;
      if (channel) supabase.removeChannel(channel);
    };
  }, [companyId]);

  if (bursts.length === 0) return null;

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed inset-x-0 bottom-10 z-50 flex justify-center motion-reduce:hidden"
    >
      <style>{`
        @keyframes aidesk-cone-pop {
          0% { transform: scale(0.4) rotate(-12deg); opacity: 0; }
          15% { transform: scale(1.2) rotate(6deg); opacity: 1; }
          30% { transform: scale(1) rotate(0deg); }
          80% { opacity: 1; }
          100% { transform: scale(0.9); opacity: 0; }
        }
        @keyframes aidesk-strip-fly {
          0% { transform: translate(0, 0) rotate(0deg); opacity: 1; }
          55% { transform: translate(var(--dx), var(--dy)) rotate(calc(var(--rot) * 0.6)); opacity: 1; }
          100% { transform: translate(calc(var(--dx) * 1.15), calc(var(--dy) + 120px)) rotate(var(--rot)); opacity: 0; }
        }
      `}</style>
      {bursts.map((burst) => (
        <div key={burst.id} className="absolute bottom-0 h-16 w-12">
          {burst.strips.map((strip, i) => (
            <span
              key={i}
              className="absolute top-1 left-1/2 h-3 w-1 rounded-[1px]"
              style={
                {
                  backgroundColor: strip.color,
                  "--dx": `${strip.dx}px`,
                  "--dy": `${strip.dy}px`,
                  "--rot": `${strip.rot}deg`,
                  animation: `aidesk-strip-fly ${BURST_MS - 200}ms cubic-bezier(0.2, 0.7, 0.4, 1) ${strip.delay}ms both`,
                } as CSSProperties
              }
            />
          ))}
          <svg
            viewBox="0 0 48 64"
            className="h-16 w-12"
            style={{
              transformOrigin: "50% 100%",
              animation: `aidesk-cone-pop ${BURST_MS}ms ease-out both`,
            }}
          >
            <path d="M4 6 L44 6 L24 62 Z" fill="#f59e0b" />
            <path d="M10 22 L38 22 L35 30 L13 30 Z" fill="#f43f5e" />
            <path d="M17 42 L31 42 L28.5 49 L19.5 49 Z" fill="#3b82f6" />
            <ellipse cx="24" cy="6" rx="20" ry="4" fill="#fbbf24" />
          </svg>
        </div>
      ))}
    </div>
  );
}
