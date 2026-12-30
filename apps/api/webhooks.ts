import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Verifies an HMAC-SHA256 webhook signature (hex or sha256=<hex>) against
 * the raw request body using constant-time comparison.
 */
export function verifyWebhookSignature(
  rawBody: string,
  signature: string | undefined,
  secret: string | undefined,
): boolean {
  if (!secret || !signature) return false;
  const cleaned = signature.trim().replace(/^sha256=/i, "");
  if (!/^[a-f0-9]{64}$/i.test(cleaned)) return false;
  const expected = createHmac("sha256", secret)
    .update(rawBody, "utf8")
    .digest("hex");
  return timingSafeEqual(
    Buffer.from(cleaned.toLowerCase(), "hex"),
    Buffer.from(expected, "hex"),
  );
}
