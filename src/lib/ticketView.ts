import { cookies } from "next/headers";

export type TicketView = "table" | "inbox";

// How this browser shows /dashboard/tickets. Table unless the agent switched.
export async function getTicketViewCookie(): Promise<TicketView> {
  const cookieStore = await cookies();
  return cookieStore.get("TICKET_VIEW")?.value === "inbox" ? "inbox" : "table";
}

export async function setTicketViewCookie(view: TicketView) {
  const cookieStore = await cookies();
  cookieStore.set("TICKET_VIEW", view, {
    path: "/",
    maxAge: 60 * 60 * 24 * 365,
    sameSite: "lax",
  });
}
