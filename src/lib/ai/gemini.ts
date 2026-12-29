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
import type { OpenAIEmbeddings } from "./embeddings";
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

const CHAT_MODEL = "gemini-2.5-flash";

export class GeminiProvider implements AIProvider {
  constructor(
    private apiKey: string,
    // Gemini has its own embedding model, but its output dimension doesn't
    // match the ticket_embeddings column — this is a separate, optional
    // OpenAI key the company provides just for the suggested-answers feature.
    private embeddings: OpenAIEmbeddings | null,
    private logUsage: UsageLogger,
  ) {}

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
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${CHAT_MODEL}:generateContent?key=${this.apiKey}`,
      {
        method: "POST",
        signal: AbortSignal.timeout(AI_TIMEOUT_MS),
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          system_instruction: {
            parts: [{ text: system }],
          },
          contents: [
            {
              role: "user",
              parts: [{ text: user }],
            },
          ],
          generationConfig: {
            temperature: 0,
            responseMimeType: "application/json",
          },
        }),
      },
    );

    if (!res.ok) {
      throw new Error(
        `Gemini ${operation} failed: ${res.status} ${await res.text()}`,
      );
    }

    const data = await res.json();
    await this.logUsage(
      operation,
      data.usageMetadata?.totalTokenCount ?? 0,
    );
    return data.candidates[0].content.parts[0].text;
  }

  async suggestAgent(
    category: string,
    agents: AgentSkills[],
  ): Promise<string | null> {
    return matchAgentByKeyword(category, agents);
  }

  embed(text: string): Promise<number[]> {
    if (!this.embeddings) {
      throw new Error(
        "Suggested answers require a separate OpenAI key when the provider is Gemini.",
      );
    }
    return this.embeddings.embed(text);
  }

  suggestAnswer(
    supabase: SupabaseClient,
    companyId: string,
    problemText: string,
    excludeTicketId?: string,
  ): Promise<SuggestedAnswer[]> {
    if (!this.embeddings) {
      throw new Error(
        "Suggested answers require a separate OpenAI key when the provider is Gemini.",
      );
    }
    return this.embeddings.suggestAnswer(
      supabase,
      companyId,
      problemText,
      excludeTicketId,
    );
  }
}
