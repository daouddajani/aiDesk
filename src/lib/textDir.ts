const REPLY_PREFIX = /^\s*(?:(?:re|fwd?|رد|إعادة توجيه)\s*:\s*)+/i;

/**
 * Base direction for user-written text. Like dir="auto" (first letter wins),
 * but a "RE:" in front of an Arabic subject doesn't make it left-to-right.
 */
export function textDir(text: string): "rtl" | "ltr" | "auto" {
  const letter = /\p{L}/u.exec(text.replace(REPLY_PREFIX, ""))?.[0];
  if (!letter) return "auto";
  return /[\p{Script=Arabic}\p{Script=Hebrew}]/u.test(letter) ? "rtl" : "ltr";
}
