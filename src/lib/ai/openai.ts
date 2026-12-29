import { AI_TIMEOUT_MS } from "./types";
import type { SupabaseClient } from "@supabase/supabase-js";
import type {
  AIOperation,
  AIProvider,
  AgentSkills,
  ClassifyResult,
  SuggestedAnswer,
  TaggingContext,
  UsageLogger,
} from "./types";
import { matchAgentByKeyword } from "./keywordMatch";
import { OpenAIEmbeddings } from "./embeddings";
import {
  classifySystemPrompt,
  classifyUserPrompt,
  parseClassifyJson,
  parseJsonText,
} from "./classifyPrompt";
import {
  STATUS_SYSTEM_PROMPT,
  statusUserPrompt,
  type StatusDraftContext,
} from "./statusPrompt";

const CHAT_MODEL = "gpt-4o-mini";

export class OpenAIProvider implements AIProvider {
  private embeddings: OpenAIEmbeddings;

  constructor(
    private apiKey: string,
    private logUsage: UsageLogger,
  ) {
    // Same key doubles as the embeddings key when OpenAI is the chosen
    // provider — no separate embeddings key needed in that case.
    this.embeddings = new OpenAIEmbeddings(apiKey, logUsage);
  }

  async classify(
    subject: string,
    body: string,
    tagging?: TaggingContext,
  ): Promise<ClassifyResult> {
    const text = await this.chatJson(
      "classify",
      classifySystemPrompt(tagging),
      classifyUserPrompt(subject, body, tagging),
    );
    return parseClassifyJson(text, body);
  }

  async draftStatusUpdate(message: string, context: StatusDraftContext): Promise<unknown> {
    return parseJsonText(
      await this.chatJson(
        "status_draft",
        STATUS_SYSTEM_PROMPT,
        statusUserPrompt(message, context),
      ),
    );
  }

  private async chatJson(
    operation: AIOperation,
    system: string,
    user: string,
  ): Promise<string> {
    const res = await fetch("https://api.openai.com/v1/chat/completions", {
      signal: AbortSignal.timeout(AI_TIMEOUT_MS),
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: CHAT_MODEL,
        temperature: 0,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: system },
          { role: "user", content: user },
        ],
      }),
    });

    if (!res.ok) {
      throw new Error(`OpenAI ${operation} failed: ${res.status} ${await res.text()}`);
    }

    const data = await res.json();
    await this.logUsage(operation, data.usage?.total_tokens ?? 0);
    return data.choices[0].message.content;
  }

  async suggestAgent(
    category: string,
    agents: AgentSkills[],
  ): Promise<string | null> {
    return matchAgentByKeyword(category, agents);
  }

  embed(text: string): Promise<number[]> {
    return this.embeddings.embed(text);
  }

  suggestAnswer(
    supabase: SupabaseClient,
    companyId: string,
    problemText: string,
    excludeTicketId?: string,
  ): Promise<SuggestedAnswer[]> {
    return this.embeddings.suggestAnswer(
      supabase,
      companyId,
      problemText,
      excludeTicketId,
    );
  }
}
