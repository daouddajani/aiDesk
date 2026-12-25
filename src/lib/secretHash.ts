import { createHash, timingSafeEqual } from "crypto";

// For high-entropy random secrets (API keys, link codes, webhook secrets),
// where a plain sha256 is enough; not for passwords.
export function sha256Hex(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

export function matchesHash(value: string, hash: string) {
  const a = Buffer.from(sha256Hex(value));
  const b = Buffer.from(hash);
  return a.length === b.length && timingSafeEqual(a, b);
}
