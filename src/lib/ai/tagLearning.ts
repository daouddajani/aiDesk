import type { SupabaseClient } from "@supabase/supabase-js";
import type { TagExample } from "./types";

const MAX_TAGS = 100;
const MAX_CONFIRMED = 300;
const MAX_EXAMPLES = 8;
const EXCERPT_LENGTH = 300;

export type TagLearning = { tags: string[]; confirmed: TagExample[] };

// What the classifier can learn from: the company's tags (most used first)
// and the tickets whose tag an admin saved. The AI's own guesses are left out,
// otherwise it would learn from its own mistakes.
export async function loadTagLearning(
  adminClient: SupabaseClient,
  companyId: string,
): Promise<TagLearning> {
  const [tags, confirmed] = await Promise.all([
    adminClient
      .rpc("company_ticket_tags", { p_company_id: companyId })
      .gt("ticket_count", 0)
      .order("ticket_count", { ascending: false })
      .order("tag")
      .limit(MAX_TAGS),
    adminClient
      .from("tickets")
      .select("subject, description, category")
      .eq("company_id", companyId)
      .is("archived_at", null)
      .not("category", "is", null)
      .not("category_confirmed_at", "is", null)
      .order("category_confirmed_at", { ascending: false })
      .limit(MAX_CONFIRMED),
  ]);
  if (tags.error) throw tags.error;
  if (confirmed.error) throw confirmed.error;

  return {
    tags: ((tags.data ?? []) as { tag: string }[]).map((row) => row.tag),
    confirmed: (confirmed.data ?? []).map((ticket) => ({
      subject: ticket.subject ?? "",
      excerpt: ticket.description ?? "",
      category: ticket.category,
    })),
  };
}

// Common Arabic spelling variants (أ/ا, ة/ه, ى/ي, a leading ال) count as the
// same word.
function wordsOf(text: string): Set<string> {
  const normalized = text
    .toLowerCase()
    .replace(/[\u064B-\u0652\u0640]/g, "")
    .replace(/[أإآ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/ى/g, "ي");
  return new Set(
    (normalized.match(/[\p{L}\p{N}]+/gu) ?? [])
      .map((word) => word.replace(/^ال(?=.{3})/, ""))
      .filter((word) => word.length > 2),
  );
}

/**
 * The confirmed tickets most like this email: ranked by shared words, where a
 * word found in few tickets ("vpn") counts more than one found in many
 * ("please"). Tickets sharing nothing are left out.
 */
export function pickExamples(
  confirmed: TagExample[],
  subject: string,
  body: string,
): TagExample[] {
  const emailWords = wordsOf(`${subject} ${body.slice(0, 1000)}`);
  const candidates = confirmed.map((example) => ({
    example,
    words: wordsOf(`${example.subject} ${example.excerpt.slice(0, 1000)}`),
  }));

  const usedIn = new Map<string, number>();
  for (const { words } of candidates) {
    for (const word of words) usedIn.set(word, (usedIn.get(word) ?? 0) + 1);
  }

  const ranked = candidates
    .map(({ example, words }) => {
      let score = 0;
      for (const word of words) {
        if (emailWords.has(word)) {
          score += Math.log((candidates.length + 1) / usedIn.get(word)!);
        }
      }
      // Otherwise long tickets win just by containing more words.
      return { example, score: score / Math.sqrt(words.size || 1) };
    })
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score);

  // Next to a good match, tickets that only share filler words are noise.
  return ranked
    .filter(({ score }) => score >= ranked[0].score * 0.3)
    .slice(0, MAX_EXAMPLES)
    .map(({ example }) => ({
      ...example,
      excerpt: example.excerpt.replace(/\s+/g, " ").trim().slice(0, EXCERPT_LENGTH),
    }));
}

/** Same normalization company_ticket_tags() groups by. */
export function tagKey(tag: string): string {
  return tag.trim().toLowerCase();
}

/** The existing spelling of a tag, or the tag itself if it's new. */
export function canonicalTag(tag: string, tags: string[]): string {
  const key = tagKey(tag);
  return tags.find((existing) => tagKey(existing) === key) ?? tag.trim();
}
