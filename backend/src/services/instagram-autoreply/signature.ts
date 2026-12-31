import { createHmac, timingSafeEqual } from "node:crypto"

/**
 * Meta signs every webhook delivery: `X-Hub-Signature-256: sha256=<hex>`, the
 * HMAC-SHA256 of the raw request body with the app secret. Compared in
 * constant time; anything malformed is a mismatch.
 */
export function validWebhookSignature(rawBody: string | Buffer, header: string | undefined, appSecret: string): boolean {
  if (!header || !header.startsWith("sha256=")) return false
  const given = header.slice("sha256=".length).trim()
  if (!/^[0-9a-f]{64}$/i.test(given)) return false
  const expected = createHmac("sha256", appSecret).update(rawBody).digest("hex")
  return timingSafeEqual(Buffer.from(given.toLowerCase(), "hex"), Buffer.from(expected, "hex"))
}
