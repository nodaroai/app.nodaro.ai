// HTTP_REQUEST_TIMEOUT_MS: how long a request may take to arrive (lib/request-timeout.ts).
// Unset or blank = 330000 (a blank line in an env file, or the compose file's
// `${HTTP_REQUEST_TIMEOUT_MS:-}`, must not turn it off); 0 = off; anything else
// below 10000, or not a whole number, refuses to boot, naming the variable.
import { describe, it, expect } from "vitest"
import { config, envSchema } from "../config.js"
import { requestTimeoutServerOptions } from "../request-timeout.js"

const parse = (value: unknown) => envSchema.shape.HTTP_REQUEST_TIMEOUT_MS.safeParse(value)

describe("HTTP_REQUEST_TIMEOUT_MS parsing", () => {
  it.each([undefined, "", "   "])("reads %j as the default, 330000", (raw) => {
    const result = parse(raw)
    expect(result.success).toBe(true)
    expect(result.data).toBe(330_000)
  })

  it.each([
    ["0", 0],
    ["10000", 10_000],
    [" 600000 ", 600_000],
    ["3600000", 3_600_000],
  ])("reads %j as %d", (raw, want) => {
    const result = parse(raw)
    expect(result.success).toBe(true)
    expect(result.data).toBe(want)
  })

  it.each(["1", "9999", "-5", "1.5", "abc", "3600001", "5m"])("refuses %j", (raw) => {
    expect(parse(raw).success).toBe(false)
  })

  it("a refused value stops the whole configuration, with the rule in the message", () => {
    const result = envSchema.safeParse({ ...process.env, HTTP_REQUEST_TIMEOUT_MS: "5000" })
    expect(result.success).toBe(false)
    expect(result.error?.issues.some((i) => i.path.join(".") === "HTTP_REQUEST_TIMEOUT_MS" && /0 \(off\)/.test(i.message))).toBe(true)
  })

  it("is the default in a process that never set it, and the server options carry it", () => {
    expect(config.HTTP_REQUEST_TIMEOUT_MS).toBe(330_000)
    // At the default Node's own 60 s headers limit is unchanged.
    expect(requestTimeoutServerOptions(config.HTTP_REQUEST_TIMEOUT_MS)).toEqual({ requestTimeout: 330_000, http: { headersTimeout: 60_000 } })
    // A shorter limit lowers it (Node would otherwise cut only at the headers limit).
    expect(requestTimeoutServerOptions(20_000)).toEqual({ requestTimeout: 20_000, http: { headersTimeout: 20_000 } })
    // Off: Node's headers limit is left as it is.
    expect(requestTimeoutServerOptions(0)).toEqual({ requestTimeout: 0, http: {} })
  })
})
