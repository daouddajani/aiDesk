import type { SupabaseClient } from "@supabase/supabase-js";
import type { StatusDraftContext } from "./statusPrompt";

export type ClassifyResult = {
  // Short free-text label for the type of problem, matched against agent
  // skills by suggestAgent() — not a fixed enum.
  category: string;
  isJunk: boolean;
  // Body with any email signature block (sign-off name, title, contact
  // info, disclaimers) stripped out; falls back to the original body when
  // no signature was detected.
  cleanBody: string;
};

export type TagExample = {
  subject: string;
  excerpt: string;
  category: string;
};

// What classify() is told about how this company tags its tickets.
export type TaggingContext = {
  tags: string[];
  examples: TagExample[];
};

export type AgentSkills = {
  id: string;
  skills: string[];
};

export type SuggestedAnswer = {
  ticketId: string;
  subject: string;
  solutionText: string;
  similarity: number;
};

export type AIProviderName = "openai" | "anthropic" | "gemini";

export type CompanyAIConfig = {
  enabled?: boolean;
  provider?: AIProviderName;
};

export type AIOperation = "classify" | "embed" | "status_draft";

// Called after every billable API call so usage can be shown back to the
// company admin in Settings.
export type UsageLogger = (
  operation: AIOperation,
  totalTokens: number,
) => Promise<void>;

export interface AIProvider {
  classify(
    subject: string,
    body: string,
    tagging?: TaggingContext,
  ): Promise<ClassifyResult>;
  // Turns an admin's free-text message into a status page change. The result
  // is unvalidated model output; see parseStatusAction().
  draftStatusUpdate(message: string, context: StatusDraftContext): Promise<unknown>;
  suggestAgent(category: string, agents: AgentSkills[]): Promise<string | null>;
  embed(text: string): Promise<number[]>;
  suggestAnswer(
    supabase: SupabaseClient,
    companyId: string,
    problemText: string,
    excludeTicketId?: string,
  ): Promise<SuggestedAnswer[]>;
}

// Upper bound on any single AI provider HTTP call, so a hung provider can't
// stall a page render or a mailbox poll; callers already treat errors as
// "skip AI".
export const AI_TIMEOUT_MS = 15_000;
