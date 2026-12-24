import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { createClient } from "@/lib/supabase/server";
import { getCurrentProfile, getCurrentUser } from "@/lib/currentUser";
import { buildAgentNameMap } from "@/lib/agentNames";
import { CompanySettingsForm } from "./CompanySettingsForm";
import { AISettingsForm } from "./AISettingsForm";
import { WorkingHoursSettingsForm } from "./WorkingHoursSettingsForm";
import type { AIProviderName, CompanyAIConfig } from "@/lib/ai";
import type { WorkingHoursConfig } from "@/lib/workingHours";
import { getCompanyTimezone } from "@/lib/companyTimezone";
import {
  localDateStringToUtcISO,
  startOfMonthLocalDateString,
} from "@/lib/timezone";

export default async function CompanySettingsPage() {
  const t = await getTranslations("common");
  const supabase = await createClient();
  const user = await getCurrentUser();

  if (!user) {
    redirect("/login");
  }

  const profile = await getCurrentProfile();

  if (profile?.role !== "company_admin" || !profile.company_id) {
    redirect("/dashboard");
  }

  const timezone = await getCompanyTimezone(supabase, profile.company_id);
  const startOfMonthUTC = localDateStringToUtcISO(
    startOfMonthLocalDateString(timezone),
    timezone,
  );

  const [{ data: company }, { data: agentOptions }, { data: usageRows }] =
    await Promise.all([
      supabase
        .from("companies")
        .select(
          "name, timezone, default_agent_id, blocked_sender_emails, company_ai_config, ai_secret_id, ai_embeddings_secret_id, new_ticket_notification_enabled, new_ticket_notification_email, helpdesk_url, working_hours_config, survey_enabled, celebrate_ticket_close, badges_enabled, status_page_enabled, status_slug",
        )
        .eq("id", profile.company_id)
        .single(),
      supabase
        .from("profiles")
        .select("id, full_name, disabled")
        .eq("company_id", profile.company_id)
        .order("created_at", { ascending: true }),
      supabase
        .from("ai_usage_log")
        .select("total_tokens")
        .eq("company_id", profile.company_id)
        .gte("created_at", startOfMonthUTC),
    ]);

  if (!company) {
    redirect("/dashboard");
  }

  const agentNameById = await buildAgentNameMap(agentOptions ?? []);
  const monthTokens = (usageRows ?? []).reduce(
    (sum, row) => sum + row.total_tokens,
    0,
  );
  const aiConfig = (company.company_ai_config ?? {}) as CompanyAIConfig;
  const workingHoursConfig = (company.working_hours_config ??
    {}) as WorkingHoursConfig;

  return (
    <main className="grid gap-6 p-6 md:grid-cols-2">
      <CompanySettingsForm
        company={company}
        agentOptions={(agentOptions ?? [])
          .filter((a) => !a.disabled)
          .map((a) => ({
            id: a.id,
            name: agentNameById.get(a.id) ?? t("unnamed"),
          }))}
      />
      <AISettingsForm
        config={{
          enabled: aiConfig.enabled ?? false,
          provider: (aiConfig.provider ?? "openai") as AIProviderName,
        }}
        hasProviderKey={Boolean(company.ai_secret_id)}
        hasEmbeddingsKey={Boolean(company.ai_embeddings_secret_id)}
        monthTokens={monthTokens}
      />
      <WorkingHoursSettingsForm config={workingHoursConfig} />
    </main>
  );
}
