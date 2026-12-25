"use client";

import { useActionState } from "react";
import { useTranslations } from "next-intl";
import { SubmitButton } from "@/components/SubmitButton";
import {
  connectTelegram,
  createApiKey,
  createTelegramLink,
  disconnectTelegram,
  revokeApiKey,
  unlinkTelegram,
} from "./integrationActions";

const INPUT =
  "w-full rounded-[10px] border border-border bg-surface-alt px-3.5 py-2.5 text-[13.5px] text-ink";
const LABEL = "block text-xs font-bold text-ink-sub";
const PRIMARY_BUTTON =
  "rounded-[10px] bg-primary px-4 py-2.5 text-sm font-bold text-white transition-opacity hover:opacity-90 disabled:opacity-50";
const SMALL_BUTTON =
  "shrink-0 rounded-[10px] border border-border bg-surface px-3 py-1.5 text-xs font-bold text-ink transition-colors hover:bg-surface-alt disabled:opacity-50";

function ErrorText({ error }: { error?: string }) {
  return error ? <p className="w-full text-xs text-danger">{error}</p> : null;
}

export function ConnectTelegramForm() {
  const t = useTranslations("statusPage.integrations.telegram");
  const [state, formAction] = useActionState(connectTelegram, undefined);
  return (
    <form action={formAction} className="flex flex-wrap items-end gap-2">
      <label className="min-w-64 flex-1 space-y-1">
        <span className={LABEL}>{t("token")}</span>
        <input name="token" type="password" autoComplete="off" required className={INPUT} />
      </label>
      <SubmitButton className={PRIMARY_BUTTON}>{t("connect")}</SubmitButton>
      <ErrorText error={state?.error} />
    </form>
  );
}

export function DisconnectTelegramButton() {
  const t = useTranslations("statusPage.integrations.telegram");
  const [state, formAction] = useActionState(disconnectTelegram, undefined);
  return (
    <form action={formAction}>
      <SubmitButton className={SMALL_BUTTON}>{t("disconnect")}</SubmitButton>
      <ErrorText error={state?.error} />
    </form>
  );
}

export function LinkTelegramButton() {
  const t = useTranslations("statusPage.integrations.telegram");
  const [state, formAction] = useActionState(createTelegramLink, undefined);
  return (
    <form action={formAction} className="flex flex-wrap items-center gap-3">
      <SubmitButton className={PRIMARY_BUTTON}>{t("link")}</SubmitButton>
      {state?.url && (
        <a
          href={state.url}
          target="_blank"
          rel="noreferrer"
          className="text-sm font-bold text-primary underline"
        >
          {t("openLink")} ↗
        </a>
      )}
      {state?.url && <p className="w-full text-xs text-ink-sub">{t("linkHint")}</p>}
      <ErrorText error={state?.error} />
    </form>
  );
}

export function UnlinkTelegramButton({ linkId }: { linkId: string }) {
  const t = useTranslations("statusPage.integrations.telegram");
  const [state, formAction] = useActionState(unlinkTelegram, undefined);
  return (
    <form action={formAction}>
      <input type="hidden" name="linkId" value={linkId} />
      <SubmitButton className={SMALL_BUTTON}>{t("unlink")}</SubmitButton>
      <ErrorText error={state?.error} />
    </form>
  );
}

function CopyButton({ value }: { value: string }) {
  const t = useTranslations("statusPage.integrations.api");
  return (
    <button
      type="button"
      onClick={() => navigator.clipboard.writeText(value)}
      className={SMALL_BUTTON}
    >
      {t("copy")}
    </button>
  );
}

export function CreateApiKeyForm() {
  const t = useTranslations("statusPage.integrations.api");
  const [state, formAction] = useActionState(createApiKey, undefined);
  return (
    <form action={formAction} className="flex flex-wrap items-end gap-2">
      <label className="min-w-64 flex-1 space-y-1">
        <span className={LABEL}>{t("name")}</span>
        <input
          name="name"
          required
          maxLength={60}
          placeholder={t("namePlaceholder")}
          className={INPUT}
        />
      </label>
      <SubmitButton className={PRIMARY_BUTTON}>{t("create")}</SubmitButton>
      {state?.key && (
        <div className="w-full space-y-2 rounded-xl border border-border bg-surface-alt p-3.5">
          <p className="text-xs font-bold text-ink">{t("keyOnce")}</p>
          <div className="flex items-center gap-2">
            <code dir="ltr" className="min-w-0 flex-1 text-xs break-all text-ink">
              {state.key}
            </code>
            <CopyButton value={state.key} />
          </div>
        </div>
      )}
      <ErrorText error={state?.error} />
    </form>
  );
}

export function RevokeApiKeyButton({ keyId }: { keyId: string }) {
  const t = useTranslations("statusPage.integrations.api");
  const [state, formAction] = useActionState(revokeApiKey, undefined);
  return (
    <form action={formAction}>
      <input type="hidden" name="keyId" value={keyId} />
      <SubmitButton className={SMALL_BUTTON}>{t("revoke")}</SubmitButton>
      <ErrorText error={state?.error} />
    </form>
  );
}

export function CodeExample({ code }: { code: string }) {
  return (
    <div className="space-y-2">
      <pre
        dir="ltr"
        className="overflow-x-auto rounded-xl border border-border bg-surface-alt p-3.5 text-start text-xs text-ink"
      >
        {code}
      </pre>
      <CopyButton value={code} />
    </div>
  );
}
