import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { buildAgentNameMap } from "@/lib/agentNames";
import { formatDateTime } from "@/lib/formatDate";
import { getOrigin } from "@/lib/url";
import type { CompanyAIConfig } from "@/lib/ai";
import {
  CodeExample,
  ConnectTelegramForm,
  CreateApiKeyForm,
  DisconnectTelegramButton,
  LinkTelegramButton,
  RevokeApiKeyButton,
  UnlinkTelegramButton,
} from "./IntegrationForms";

const TH = "px-4 py-2.5 text-[11.5px] font-bold tracking-wide text-ink-sub uppercase";
const CARD = "space-y-4 rounded-2xl border border-border bg-surface p-5 shadow-card";
const H2 = "text-base font-extrabold text-ink";

// Telegram bot and API keys. The page has already checked that the viewer is
// this company's admin; these tables are readable only by the service role.
export async function IntegrationsSection({
  companyId,
  timezone,
}: {
  companyId: string;
  timezone: string;
}) {
  const t = await getTranslations("statusPage.integrations");
  const admin = createAdminClient();
  const [{ data: bot }, { data: links }, { data: keys }, { data: company }, origin] =
    await Promise.all([
      admin
        .from("status_telegram_bots")
        .select("bot_username")
        .eq("company_id", companyId)
        .maybeSingle(),
      admin
        .from("status_telegram_links")
        .select("id, profile_id")
        .eq("company_id", companyId)
        .not("telegram_user_id", "is", null)
        .order("created_at", { ascending: true }),
      admin
        .from("status_api_keys")
        .select("id, name, key_prefix, created_at, last_used_at")
        .eq("company_id", companyId)
        .is("revoked_at", null)
        .order("created_at", { ascending: true }),
      admin
        .from("companies")
        .select("company_ai_config, ai_secret_id")
        .eq("id", companyId)
        .single(),
      getOrigin(),
    ]);

  const profileIds = (links ?? []).map((l) => l.profile_id as string);
  const { data: profiles } = profileIds.length
    ? await admin.from("profiles").select("id, full_name, disabled").in("id", profileIds)
    : { data: [] };
  const nameById = await buildAgentNameMap(profiles ?? []);

  const aiConfig = (company?.company_ai_config ?? {}) as CompanyAIConfig;
  const aiReady = Boolean(aiConfig.enabled && company?.ai_secret_id);

  const example = `# ${t("api.exampleRead")}
curl ${origin}/api/v1/status -H "Authorization: Bearer YOUR_KEY"

# ${t("api.exampleReport")}
curl -X POST ${origin}/api/v1/status \\
  -H "Authorization: Bearer YOUR_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"type":"report_incident","title":"Email delays","impact":"major","message":"Email is slow. We are investigating.","service_ids":["SERVICE_ID"],"service_status":"degraded"}'

# ${t("api.exampleResolve")}
curl -X POST ${origin}/api/v1/status \\
  -H "Authorization: Bearer YOUR_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"type":"post_update","incident_id":"INCIDENT_ID","status":"resolved","message":"Email is back to normal.","mark_operational":true}'`;

  return (
    <>
      <section className={CARD}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className={H2}>{t("telegram.title")}</h2>
          {bot && <DisconnectTelegramButton />}
        </div>
        <p className="text-sm text-ink-sub">{t("telegram.description")}</p>
        {!aiReady && (
          <p className="text-sm font-semibold text-danger">
            {t("telegram.aiOff")}{" "}
            <Link href="/dashboard/settings" className="underline">
              {t("telegram.openSettings")}
            </Link>
          </p>
        )}
        {bot ? (
          <>
            <p className="text-sm text-ink">
              {t("telegram.connectedAs")}{" "}
              <strong dir="ltr">@{bot.bot_username}</strong>
            </p>
            {(links ?? []).length > 0 && (
              <ul className="divide-y divide-border rounded-xl border border-border">
                {(links ?? []).map((link) => (
                  <li
                    key={link.id}
                    className="flex items-center justify-between gap-3 px-4 py-2.5 text-[13.5px] text-ink"
                  >
                    {nameById.get(link.profile_id)}
                    <UnlinkTelegramButton linkId={link.id} />
                  </li>
                ))}
              </ul>
            )}
            <LinkTelegramButton />
          </>
        ) : (
          <>
            <ol className="list-decimal space-y-1 ps-5 text-sm text-ink-sub">
              <li>{t("telegram.step1")}</li>
              <li>{t("telegram.step2")}</li>
              <li>{t("telegram.step3")}</li>
            </ol>
            <ConnectTelegramForm />
          </>
        )}
      </section>

      <section className={CARD}>
        <h2 className={H2}>{t("api.title")}</h2>
        <p className="text-sm text-ink-sub">{t("api.description")}</p>
        {(keys ?? []).length > 0 && (
          <div className="overflow-x-auto rounded-xl border border-border">
            <table className="w-full min-w-[560px] text-start text-[13.5px]">
              <thead>
                <tr className="divide-x divide-border border-b border-border">
                  <th className={TH}>{t("api.name")}</th>
                  <th className={TH}>{t("api.key")}</th>
                  <th className={TH}>{t("api.lastUsed")}</th>
                  <th className={TH}>{t("api.actions")}</th>
                </tr>
              </thead>
              <tbody>
                {(keys ?? []).map((key) => (
                  <tr
                    key={key.id}
                    className="divide-x divide-border border-b border-border last:border-0"
                  >
                    <td className="px-4 py-2.5 text-ink">{key.name}</td>
                    <td className="px-4 py-2.5 text-ink-sub">
                      <code dir="ltr">{key.key_prefix}…</code>
                    </td>
                    <td className="px-4 py-2.5 text-ink-sub">
                      {key.last_used_at
                        ? formatDateTime(key.last_used_at, timezone)
                        : t("api.never")}
                    </td>
                    <td className="px-4 py-2.5">
                      <RevokeApiKeyButton keyId={key.id} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <CreateApiKeyForm />
        <details className="text-sm text-ink-sub">
          <summary className="cursor-pointer font-bold text-ink">{t("api.exampleTitle")}</summary>
          <div className="mt-3">
            <CodeExample code={example} />
          </div>
        </details>
      </section>
    </>
  );
}
