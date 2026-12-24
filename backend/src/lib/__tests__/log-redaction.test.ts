import { describe, it, expect } from "vitest"
import Fastify from "fastify"
import { sanitizeLogUrl, requestLogSerializer } from "../log-redaction.js"

describe("sanitizeLogUrl", () => {
  it("redacts a signed link token in an upload link's path; the page's own segments stay", () => {
    expect(sanitizeLogUrl("/v1/upload-page/eyJ1c2VyIjoxfQ.c2lnbmF0dXJl")).toBe("/v1/upload-page/[redacted]")
    expect(sanitizeLogUrl("/v1/upload-proxy/eyJ1c2VyIjoxfQ.c2lnbmF0dXJl?x=1")).toBe("/v1/upload-proxy/[redacted]?x=1")
    expect(sanitizeLogUrl("/v1/upload-page/video")).toBe("/v1/upload-page/video")
    expect(sanitizeLogUrl("/v1/upload-page/send")).toBe("/v1/upload-page/send")
    expect(sanitizeLogUrl("/v1/upload-page/large/start")).toBe("/v1/upload-page/large/start")
  })

  it("redacts code, state and access_token values", () => {
    expect(sanitizeLogUrl("/v1/social/callback/instagram?code=AQD123&state=abc-def")).toBe(
      "/v1/social/callback/instagram?code=%5Bredacted%5D&state=%5Bredacted%5D",
    )
    expect(sanitizeLogUrl("/x?access_token=EAAG999")).toBe("/x?access_token=%5Bredacted%5D")
  })

  it("keeps non-sensitive params and their values", () => {
    const out = sanitizeLogUrl("/v1/social/callback/x?code=SECRET&error=access_denied")
    expect(out).toContain("error=access_denied")
    expect(out).not.toContain("SECRET")
  })

  it("returns URLs without sensitive params byte-identical (no re-encoding)", () => {
    const weird = "/v1/gallery?cursor=a%2Bb&limit=20"
    expect(sanitizeLogUrl(weird)).toBe(weird)
    expect(sanitizeLogUrl("/health")).toBe("/health")
  })

  it("redacts what an admin looks a person up by", () => {
    const out = sanitizeLogUrl("/v1/admin/analytics/at-risk?search=dana%40example.com&page=1")
    expect(out).toBe("/v1/admin/analytics/at-risk?search=%5Bredacted%5D&page=1")
    expect(sanitizeLogUrl("/v1/admin/user-lookup?email=dana%40example.com")).toBe("/v1/admin/user-lookup?email=%5Bredacted%5D")
    expect(sanitizeLogUrl("/admin/jobs?user=dana%40example.com&page=2")).toBe("/admin/jobs?user=%5Bredacted%5D&page=2")
    expect(sanitizeLogUrl("/v1/admin/jobs?userEmail=dana%40example.com&limit=20")).toBe("/v1/admin/jobs?userEmail=%5Bredacted%5D&limit=20")
  })

  it("is case-insensitive on the param name", () => {
    expect(sanitizeLogUrl("/cb?Code=SECRET")).not.toContain("SECRET")
  })

  it("redacts the External SSO (B6) assertion and sso_token secrets", () => {
    // The signed IdP assertion on the exchange route…
    const withAssertion = sanitizeLogUrl("/v1/sso/librechat?assertion=eyJraWD.SIGNED.SECRET&next=/library")
    expect(withAssertion).not.toContain("eyJraWD.SIGNED.SECRET")
    expect(withAssertion).toContain("assertion=%5Bredacted%5D")
    expect(withAssertion).toContain("next=%2Flibrary") // non-sensitive param kept
    // …and the minted one-time Supabase token on the landing redirect.
    const withToken = sanitizeLogUrl("/sso?sso_token=HASHED_TOKEN_SECRET&next=/projects")
    expect(withToken).not.toContain("HASHED_TOKEN_SECRET")
    expect(withToken).toContain("sso_token=%5Bredacted%5D")
  })
})

describe("requestLogSerializer", () => {
  it("mirrors Fastify's default req shape with a sanitized url", () => {
    const out = requestLogSerializer({
      method: "GET",
      url: "/v1/social/callback/instagram?code=SECRET",
      hostname: "app.nodaro.ai",
      ip: "1.2.3.4",
      socket: { remotePort: 55555 },
    })
    expect(out).toEqual({
      method: "GET",
      url: "/v1/social/callback/instagram?code=%5Bredacted%5D",
      hostname: "app.nodaro.ai",
      remoteAddress: "1.2.3.4",
      remotePort: 55555,
    })
  })
})

describe("end-to-end: Fastify request logging", () => {
  it("logs a /v1/social/callback hit without the code value", async () => {
    const lines: string[] = []
    const app = Fastify({
      logger: {
        // Same serializer wiring as buildApp() (app.ts), captured stream.
        serializers: { req: requestLogSerializer },
        stream: { write: (line: string) => void lines.push(line) },
      },
    })
    app.get("/v1/social/callback/:platform", async () => ({ ok: true }))

    await app.inject({
      method: "GET",
      url: "/v1/social/callback/instagram?code=AQDSECRETCODE123&state=SECRETSTATE456",
    })
    await app.close()

    const joined = lines.join("\n")
    // The request WAS logged, with the path visible…
    expect(joined).toContain("/v1/social/callback/instagram")
    // …but neither secret value survives anywhere in the log output.
    expect(joined).not.toContain("AQDSECRETCODE123")
    expect(joined).not.toContain("SECRETSTATE456")
    expect(joined).toContain("redacted")
  })
})
