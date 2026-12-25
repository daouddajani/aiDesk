# Status page updates from Telegram and external agents: design

## Context

The public status page can only be updated from `/dashboard/status`. During an outage the admin is often away from the desk. They want to send a normal message ("email is down, looking into it") and have the AI turn it into the right status update. External agents (n8n, Claude, monitoring tools) should be able to post updates too.

**Chosen by the user**
- Telegram bot shows a draft; nothing is public until **Publish** is tapped.
- Each company connects its **own bot** (token from @BotFather).
- **Telegram + API for AI agents**. No dashboard chat box.

**Defaults, approved with the plan**
- **The API publishes immediately.** There is no one to tap Publish; holding a key is the authorization. Keys can be revoked.
- **The API takes structured JSON, not free text.** The calling agent is already an AI, so this needs no company AI key and cannot be misread.
- Only active company admins can use the bot, each linking their own Telegram account. This matches today's dashboard rule.
- Free text in Telegram needs the company's AI to be enabled. Without it, the bot says so.
- The bot replies in English or Arabic, following the Telegram app language. The public message is written in the language the admin typed.

**Not included:** group chats, voice notes, photos, adding/removing services, deleting incidents, notifying customers.

## Approaches considered

| Approach | Trade-off |
|---|---|
| **Telegram webhook into the app, shared status code (chosen)** | Instant, no new service or dependency |
| Poll Telegram from cron | Up to a minute per reply; Publish buttons feel broken |
| n8n workflow in front of the API | Less code here, but every company would need n8n |

## What it looks like

```
You: email is down for everyone, looking into it
Bot: New incident
     Title: Email service outage     Impact: Critical
     Email → Major outage
     "Email is currently unavailable. We are investigating."
     [ Publish ] [ Cancel ]
You: make it major, only outlook       ← revises the pending draft
Bot: (new draft)  → Publish → "Published ✓ <public link>"
You: fixed                             ← matched to the open incident
Bot: Resolve "Email service outage"? Email → Operational  [ Publish ] [ Cancel ]
```

If the message is unclear, or could match several incidents, the bot asks a question instead of drafting.

## Implementation

### 0. Check the live database first (read-only)
Not in the repo, and unreachable while planning: the definition and grants of `set_company_ai_secret` / `get_company_ai_secret`, and any CHECK on `ai_usage_log.operation`. Match the first; extend the second for `status_draft` if it exists. If the Supabase connection is still unavailable, ask the user to run the two lookup queries.

### 1. SQL — `docs/sql/2026-12-25-status-integrations.sql`
All tables have RLS enabled with **no policies** (service role only), because they hold credentials.
- `status_telegram_bots`: `company_id` PK, `bot_username`, `secret_id` (Vault), `webhook_secret_hash`
- `status_telegram_links`: `company_id`, `profile_id`, `telegram_user_id`, `code_hash`, `code_expires_at`; unique on (company, profile) and (company, telegram user)
- `status_telegram_drafts`: `company_id`, `profile_id`, `source_message`, `action jsonb` or `question`, `created_at`, `consumed_at` (a question is stored too, so the answer to it can be understood)
- `status_api_keys`: `company_id`, `name`, `key_hash` unique, `key_prefix`, `created_by`, `last_used_at`, `revoked_at`
- RPCs `set_/get_/clear_company_telegram_secret`, security definer, execute granted to `service_role` only

### 2. Shared status logic — new `src/lib/statusActions.ts`
Move the core of `reportIncident`, `scheduleMaintenance`, `postIncidentUpdate` and `updateComponentStatus` out of `src/app/dashboard/status/actions.ts` into functions taking `(client, companyId, userId | null, input)` and returning `{ ok }` or an error code. The dashboard actions keep auth, form parsing and translated errors, and call these.

- `StatusAction` union: `report_incident | post_update | schedule_maintenance | set_service_status`
- `parseStatusAction(unknown)`: hand-written validation (existing enums and length limits), used on both AI output and API bodies
- `executeStatusAction()`: every query filters by `company_id`, since the service-role client bypasses RLS. Rejects unknown services and already closed incidents, then revalidates both status pages
- Also check the timeline insert's error, which is currently ignored

### 3. AI — `src/lib/ai/`
- Add `draftStatusUpdate(message, context)` to `AIProvider`. In each of the three providers, extract the existing HTTP call into a private `chatJson()` shared with `classify()`; log usage as `status_draft`.
- New `statusPrompt.ts`. Context: services, open incidents and maintenance (with ids), company timezone and current local time, and the pending draft if under 30 minutes old. Output is a `StatusAction` or `{ "question": string }`.
- The prompt forbids inventing causes or fix times. Output always goes through `parseStatusAction`, with ids checked against the company.

### 4. Telegram
- `src/lib/telegram.ts`: small `fetch` wrapper (`getMe`, `setWebhook`, `deleteWebhook`, `sendMessage`, `editMessageText`, `answerCallbackQuery`). No dependency. Send plain text, no parse mode, so content needs no escaping. Never log the URL, because it contains the token.
- `src/app/api/telegram/[companyId]/route.ts` (POST, `maxDuration = 60`):
  1. Compare the `X-Telegram-Bot-Api-Secret-Token` hash in constant time; otherwise 401.
  2. Private chats only. `/start <code>` links the account (single use, 15 minutes). Unlinked senders are ignored.
  3. On **every** message and tap, recheck: active company admin, status page enabled. Then `checkRateLimit`.
  4. Text → AI → store draft → reply with buttons. A new draft replaces older ones.
  5. Publish → claim the draft with a conditional `consumed_at is null` update, so double taps publish once → execute → edit the message to show the result. Drafts expire after 30 minutes.
  6. Return 200 for handled failures, with a friendly reply, so Telegram does not keep retrying.
- Bot texts use `createTranslator` with the message files, as `src/i18n/request.ts` only reads the cookie.

### 5. Agent API — `src/app/api/v1/status/route.ts`
- `Authorization: Bearer adsk_…`, looked up by SHA-256 hash. Rejects revoked keys and disabled status pages; rate limited per key.
- `GET`: services and open items with ids (via `loadStatusData()`), so an agent knows what to reference.
- `POST`: one `StatusAction`. Returns 201 with the incident id, or 400/401/404/429 with a clear message. Times must be ISO with an offset.

### 6. Dashboard — `/dashboard/status`
New "Update from anywhere" section, in `IntegrationForms.tsx` and `integrationActions.ts` (admin only):
- **Telegram:** short BotFather steps and token field → Connect (`getMe`, store in Vault, `setWebhook` on the app origin from `src/lib/url.ts`). Once connected: bot name, "Link my Telegram" (`t.me/<bot>?start=<code>`), linked admins with Unlink, Disconnect, and a warning if AI is off.
- **API keys:** create (shown once), list with last used, revoke, and a copyable `curl` example. Table uses the `divide-x divide-border` convention.

### 7. Housekeeping
- `src/middleware.ts`: exclude `api/` rather than only `api/cron`; these routes do their own auth.
- `messages/en.json` and `messages/ar.json`, `features.md`, `CLAUDE.md`.
- Save this design to `docs/superpowers/specs/2026-12-25-status-integrations-design.md`.
- Run `graphify update .`

Before writing code, read the route handler guide in `node_modules/next/dist/docs/`.

## Verification

1. `npm run lint` and `npm run build`.
2. **Dashboard regression:** report, update, resolve, and run maintenance; behavior is unchanged.
3. **API with `curl`:** GET; each POST action; bad JSON; wrong and revoked key; another company's service and incident ids must be rejected.
4. **Webhook with `curl`:** simulated updates for a wrong secret, unlinked user, expired code, double Publish, and a disabled admin.
5. **AI drafts:** new incident, "fixed" with one and with two open incidents, maintenance "tomorrow 10pm to midnight" in the company timezone, a revision, an Arabic message, and an irrelevant message.
6. **Real bot:** Telegram needs a public HTTPS address, so the full test runs on the deployed app with a test bot. This requires the SQL applied and a push to `main`; I'll ask before doing either.
