// Minimal Telegram Bot API client. The bot token is part of the request URL,
// so errors must never include the URL.
export async function telegram<T = unknown>(
  token: string,
  method: string,
  params: Record<string, unknown> = {},
): Promise<T> {
  let data: { ok: boolean; result?: T; description?: string };
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(params),
      signal: AbortSignal.timeout(10_000),
    });
    data = await res.json();
  } catch {
    throw new Error(`Telegram ${method} request failed`);
  }
  if (!data.ok) throw new Error(`Telegram ${method} failed: ${data.description ?? "unknown"}`);
  return data.result as T;
}

type TelegramUser = { id: number; language_code?: string };

export type TelegramMessage = {
  message_id: number;
  chat: { id: number; type: string };
  from?: TelegramUser;
  text?: string;
};

export type TelegramUpdate = {
  message?: TelegramMessage;
  callback_query?: {
    id: string;
    from: TelegramUser;
    message?: TelegramMessage;
    data?: string;
  };
};
