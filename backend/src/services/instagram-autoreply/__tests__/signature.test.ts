import { describe, it, expect } from "vitest"
import { createHmac } from "node:crypto"
import { validWebhookSignature } from "../signature.js"

const SECRET = "app-secret-fixture" // gitleaks:allow — fake fixture
const sign = (body: string, secret = SECRET) => `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`

describe("validWebhookSignature", () => {
  it("accepts Meta's signature over the raw body", () => {
    const body = '{"object":"instagram","entry":[]}'
    expect(validWebhookSignature(body, sign(body), SECRET)).toBe(true)
  })

  it("refuses another body, another secret, and malformed headers", () => {
    const body = '{"a":1}'
    expect(validWebhookSignature('{"a":2}', sign(body), SECRET)).toBe(false)
    expect(validWebhookSignature(body, sign(body, "other"), SECRET)).toBe(false)
    expect(validWebhookSignature(body, undefined, SECRET)).toBe(false)
    expect(validWebhookSignature(body, "sha1=abc", SECRET)).toBe(false)
    expect(validWebhookSignature(body, "sha256=zz", SECRET)).toBe(false)
  })
})
