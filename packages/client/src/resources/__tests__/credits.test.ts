import { describe, it, expect, vi } from "vitest"
import {
  createClient,
  StaticTokenAuth,
  NodaroError,
  InsufficientCreditsError,
  StorageExceededError,
} from "../../index.js"
import type { CreditHistoryEntry, CreditHistoryPage, ModelCostResult, ModelCostsResult, UsageSummary, UserBalance, WelcomeOfferClaimResult } from "../../index.js"

function mockOk<T>(body: T) {
  return Promise.resolve({ ok: true, status: 200, json: async () => body } as unknown as Response)
}
function mockErr(status: number, body: unknown) {
  return Promise.resolve({ ok: false, status, json: async () => body } as unknown as Response)
}

const BALANCE: UserBalance = {
  total: 1500,
  subscription: 1000,
  topup: 500,
  dailySpent: 20,
  dailyLimit: null,
  monthlyAllocation: 1000,
  tier: "pro",
  effectiveTier: "pro",
  features: { hd: true },
  periodEnd: "2026-07-01T00:00:00.000Z",
  appCreditsAllowance: 0,
}

describe("credits.transactions()", () => {
  const ROW = {
    id: "ul-1",
    created_at: "2026-10-13T20:00:00.000Z",
    credits_charged: 444,
    credits_reserved: 888,
    credits_used: 888,
    action: "seedance-2",
    provider: "kie",
    status: "committed",
    metadata: { model: "seedance-2" },
    payer: "user",
    workspaceId: null,
  }

  it("GETs /v1/credits/transactions and returns the page whole — rows and nextCursor", async () => {
    const fetchMock = vi.fn().mockReturnValueOnce(mockOk({ data: [ROW], nextCursor: ROW.created_at }))
    const c = createClient({ baseUrl: "https://api.example.com", auth: new StaticTokenAuth("t"), fetch: fetchMock })
    const page = await c.credits.transactions()

    expect(fetchMock.mock.calls[0][0]).toBe("https://api.example.com/v1/credits/transactions")
    expect((fetchMock.mock.calls[0][1] as { method: string }).method).toBe("GET")
    expect(page.nextCursor).toBe(ROW.created_at)
    expect(page.data[0]!.credits_charged).toBe(444)
    expect(page.data[0]!.credits_reserved).toBe(888)
  })

  it("passes limit and cursor as query parameters", async () => {
    const fetchMock = vi.fn().mockReturnValueOnce(mockOk({ data: [], nextCursor: null }))
    const c = createClient({ baseUrl: "https://api.example.com", auth: new StaticTokenAuth("t"), fetch: fetchMock })
    const page = await c.credits.transactions({ limit: 50, cursor: "2026-10-13T20:00:00.000Z" })

    const url = new URL(fetchMock.mock.calls[0][0] as string)
    expect(url.pathname).toBe("/v1/credits/transactions")
    expect(url.searchParams.get("limit")).toBe("50")
    expect(url.searchParams.get("cursor")).toBe("2026-10-13T20:00:00.000Z")
    expect(page).toEqual({ data: [], nextCursor: null })
  })
})

describe("credits.usageSummary()", () => {
  const SUMMARY: UsageSummary = {
    period: { from: "2026-10-01T00:00:00.000Z", to: "2026-10-27T00:00:00.000Z", bucket: "week" },
    totals: { used: 110, purchased: 3000, granted: 100, refunded: 7, runs: 4, avgPerRun: 27.5 },
    mostUsed: { model: "kling-3:video", provider: "kie", credits: 80, runs: 1, share: 0.727 },
    byModel: [{ model: "kling-3:video", provider: "kie", credits: 80, runs: 1, share: 0.727 }],
    byCategory: [{ category: "video", credits: 80, runs: 1 }],
    overTime: [{ bucket: "2026-10-26", used: 110, purchased: 3000, runs: 4 }],
    bySession: [{ id: "s1", name: "Rapper portraits", tool: "image", credits: 27, runs: 2, models: ["nano-banana"], lastAt: "2026-10-26T16:07:00.000Z" }],
    byWorkflow: [],
    truncated: false,
    partial: false,
  }

  it("GETs /v1/credits/usage-summary with the period and bucket as query, and unwraps data", async () => {
    const fetchMock = vi.fn().mockReturnValueOnce(mockOk({ data: SUMMARY }))
    const client = createClient({ baseUrl: "https://api.example.com", auth: new StaticTokenAuth("t"), fetch: fetchMock })
    expect(await client.credits.usageSummary({ from: "2026-10-01T00:00:00Z", to: "2026-10-27T00:00:00Z", bucket: "week" })).toEqual(SUMMARY)
    const url = new URL(fetchMock.mock.calls[0][0] as string)
    expect(url.pathname).toBe("/v1/credits/usage-summary")
    expect(Object.fromEntries(url.searchParams)).toEqual({ from: "2026-10-01T00:00:00Z", to: "2026-10-27T00:00:00Z", bucket: "week" })
  })

  it("sends no query by default — the server's last 30 days by day", async () => {
    const fetchMock = vi.fn().mockReturnValueOnce(mockOk({ data: SUMMARY }))
    const client = createClient({ baseUrl: "https://api.example.com", auth: new StaticTokenAuth("t"), fetch: fetchMock })
    await client.credits.usageSummary()
    expect(fetchMock.mock.calls[0][0]).toBe("https://api.example.com/v1/credits/usage-summary")
  })
})

describe("credits.history() and credits.exportHistory()", () => {
  const ENTRY: CreditHistoryEntry = {
    id: "l-1",
    at: "2026-10-26T16:07:00.000Z",
    kind: "usage",
    source: "usage",
    amount: -15,
    balanceAfter: 2950,
    pool: "topup",
    description: "Job job-1: nano-banana",
    model: "nano-banana",
    provider: "kie",
    charge: 12,
    status: "committed",
    job: { id: "job-1", type: "generate-image", status: "completed", startedAt: "2026-10-26T16:07:00.000Z", completedAt: "2026-10-26T16:07:48.000Z", durationMs: 48_000, workflowId: "wf-1", sessionId: "ses-1" },
    receiptUrl: null,
  }

  it("GETs /v1/credits/history with the filters and the page as query, and returns the page whole", async () => {
    const page: CreditHistoryPage = { data: [ENTRY], nextCursor: "2026-10-26T16:07:00.000Z" }
    const fetchMock = vi.fn().mockReturnValueOnce(mockOk(page))
    const client = createClient({ baseUrl: "https://api.example.com", auth: new StaticTokenAuth("t"), fetch: fetchMock })
    const result = await client.credits.history({ kind: "usage", model: "nano-banana", from: "2026-10-01T00:00:00Z", q: "nano", limit: 20, cursor: "2026-10-27T00:00:00Z" })

    const url = new URL(fetchMock.mock.calls[0][0] as string)
    expect(url.pathname).toBe("/v1/credits/history")
    expect(Object.fromEntries(url.searchParams)).toEqual({ kind: "usage", model: "nano-banana", from: "2026-10-01T00:00:00Z", q: "nano", limit: "20", cursor: "2026-10-27T00:00:00Z" })
    expect(result).toEqual(page)
  })

  it("sends no query at all by default", async () => {
    const fetchMock = vi.fn().mockReturnValueOnce(mockOk({ data: [], nextCursor: null }))
    const client = createClient({ baseUrl: "https://api.example.com", auth: new StaticTokenAuth("t"), fetch: fetchMock })
    await client.credits.history()
    expect(fetchMock.mock.calls[0][0]).toBe("https://api.example.com/v1/credits/history")
  })

  it("exportHistory() asks for format=csv with the filters and returns the text", async () => {
    const csv = "at,kind\r\n2026-10-26T16:07:00.000Z,usage\r\n"
    const fetchMock = vi.fn().mockReturnValueOnce(Promise.resolve({ ok: true, status: 200, text: async () => csv } as unknown as Response))
    const client = createClient({ baseUrl: "https://api.example.com", auth: new StaticTokenAuth("t"), fetch: fetchMock })
    expect(await client.credits.exportHistory({ kind: "purchase", to: "2026-10-31T23:59:59Z" })).toBe(csv)
    const url = new URL(fetchMock.mock.calls[0][0] as string)
    expect(Object.fromEntries(url.searchParams)).toEqual({ kind: "purchase", to: "2026-10-31T23:59:59Z", format: "csv" })
  })
})

describe("credits — welcome offer", () => {
  const HEX = "a".repeat(64)

  it("balance() exposes the welcome offer, its credit amount and the free-grant state", async () => {
    const withOffer: UserBalance = {
      ...BALANCE,
      effectiveTier: "free",
      freeGrantState: "unclaimed",
      welcomeOffer: { popupDue: true, popupSeen: false, consentPending: false, credits: 1500 },
    }
    const fetchMock = vi.fn().mockReturnValueOnce(mockOk({ data: withOffer }))
    const c = createClient({ baseUrl: "https://api.example.com", auth: new StaticTokenAuth("t"), fetch: fetchMock })
    const balance = await c.credits.balance()

    expect(balance.freeGrantState).toBe("unclaimed")
    expect(balance.welcomeOffer?.credits).toBe(1500)
    expect(balance.welcomeOffer?.popupDue).toBe(true)
    expect(balance.welcomeOffer?.popupSeen).toBe(false)
  })

  it("claimWelcomeOffer() POSTs /v1/credits/welcome-offer/claim with the app slug and the signals", async () => {
    const answer: WelcomeOfferClaimResult = { consent: "granted", grant: "granted", credits: 1500 }
    const fetchMock = vi.fn().mockReturnValueOnce(mockOk(answer))
    const c = createClient({ baseUrl: "https://api.example.com", auth: new StaticTokenAuth("t"), fetch: fetchMock })
    const result = await c.credits.claimWelcomeOffer({ sourceApp: "studio", browserKey: HEX, deviceKey: HEX })

    expect(fetchMock.mock.calls[0][0]).toBe("https://api.example.com/v1/credits/welcome-offer/claim")
    const init = fetchMock.mock.calls[0][1] as { method: string; body: string }
    expect(init.method).toBe("POST")
    expect(JSON.parse(init.body)).toEqual({ sourceApp: "studio", browserKey: HEX, deviceKey: HEX })
    expect(result).toEqual(answer)
  })

  it("claimWelcomeOffer() forwards the interface language the yes was given in", async () => {
    const fetchMock = vi.fn().mockReturnValueOnce(mockOk({ consent: "granted", grant: "granted", credits: 1500 }))
    const c = createClient({ baseUrl: "https://api.example.com", auth: new StaticTokenAuth("t"), fetch: fetchMock })
    await c.credits.claimWelcomeOffer({ sourceApp: "studio", locale: "ja" })

    const init = fetchMock.mock.calls[0][1] as { body: string }
    expect(JSON.parse(init.body)).toEqual({ sourceApp: "studio", locale: "ja" })
  })

  it("claimWelcomeOffer() with no input sends an empty body", async () => {
    const fetchMock = vi.fn().mockReturnValueOnce(mockOk({ consent: "granted", grant: "withheld", credits: 1500 }))
    const c = createClient({ baseUrl: "https://api.example.com", auth: new StaticTokenAuth("t"), fetch: fetchMock })
    const result = await c.credits.claimWelcomeOffer()

    const init = fetchMock.mock.calls[0][1] as { body: string }
    expect(JSON.parse(init.body)).toEqual({})
    expect(result.grant).toBe("withheld")
  })

  it("markWelcomeOfferSeen() with no event POSTs /v1/credits/welcome-offer/seen with no body, as before, and returns { ok }", async () => {
    const fetchMock = vi.fn().mockReturnValueOnce(mockOk({ ok: true }))
    const c = createClient({ baseUrl: "https://api.example.com", auth: new StaticTokenAuth("t"), fetch: fetchMock })
    const result = await c.credits.markWelcomeOfferSeen()

    expect(fetchMock.mock.calls[0][0]).toBe("https://api.example.com/v1/credits/welcome-offer/seen")
    const init = fetchMock.mock.calls[0][1] as { method: string; body?: string }
    expect(init.method).toBe("POST")
    expect(init.body).toBeUndefined()
    expect(result).toEqual({ ok: true })
  })

  it.each(["shown", "later"] as const)('markWelcomeOfferSeen("%s") sends { event }', async (event) => {
    const fetchMock = vi.fn().mockReturnValueOnce(mockOk({ ok: true }))
    const c = createClient({ baseUrl: "https://api.example.com", auth: new StaticTokenAuth("t"), fetch: fetchMock })
    const result = await c.credits.markWelcomeOfferSeen(event)

    const init = fetchMock.mock.calls[0][1] as { method: string; body: string }
    expect(init.method).toBe("POST")
    expect(JSON.parse(init.body)).toEqual({ event })
    expect(result).toEqual({ ok: true })
  })

  it("an API or app token is refused (403) — the routes answer a browser session only", async () => {
    const fetchMock = vi.fn().mockReturnValueOnce(
      mockErr(403, { error: { code: "forbidden", message: "The welcome offer can only be answered from a first-party browser session" } }),
    )
    const c = createClient({ baseUrl: "https://api.example.com", auth: new StaticTokenAuth("ndr_x"), fetch: fetchMock })
    const err = await c.credits.claimWelcomeOffer().catch((e: unknown) => e)
    expect(err).toBeInstanceOf(NodaroError)
    expect((err as NodaroError).status).toBe(403)
  })

  it("409 welcome_offer_disabled surfaces as a NodaroError with its code", async () => {
    const fetchMock = vi.fn().mockReturnValueOnce(
      mockErr(409, { error: { code: "welcome_offer_disabled", message: "The welcome offer is not available right now" } }),
    )
    const c = createClient({ baseUrl: "https://api.example.com", auth: new StaticTokenAuth("t"), fetch: fetchMock })
    const err = await c.credits.markWelcomeOfferSeen().catch((e: unknown) => e)
    expect(err).toBeInstanceOf(NodaroError)
    expect((err as NodaroError).code).toBe("welcome_offer_disabled")
  })
})

describe("credits resource", () => {
  it("balance() GETs /v1/user/credits and unwraps `data`", async () => {
    const fetchMock = vi.fn().mockReturnValueOnce(mockOk({ data: BALANCE }))
    const c = createClient({
      baseUrl: "https://api.example.com",
      auth: new StaticTokenAuth("t"),
      fetch: fetchMock,
    })
    const balance = await c.credits.balance()

    expect(fetchMock.mock.calls[0][0]).toBe("https://api.example.com/v1/user/credits")
    const init = fetchMock.mock.calls[0][1] as { method: string }
    expect(init.method).toBe("GET")
    expect(balance).toEqual(BALANCE)
    expect(balance.total).toBe(1500)
    expect(balance.tier).toBe("pro")
  })

  it("modelCosts() POSTs /v1/credits/model-costs with `{ models }` and returns the fault-isolation shape", async () => {
    const fetchMock = vi.fn().mockReturnValueOnce(
      mockOk({ data: { a: 12, b: 30 }, missing: ["c"], errors: ["d"] }),
    )
    const c = createClient({
      baseUrl: "https://api.example.com",
      auth: new StaticTokenAuth("t"),
      fetch: fetchMock,
    })
    const result = await c.credits.modelCosts(["a", "b", "c", "d"])

    expect(fetchMock.mock.calls[0][0]).toBe("https://api.example.com/v1/credits/model-costs")
    const init = fetchMock.mock.calls[0][1] as { method: string; body: string }
    expect(init.method).toBe("POST")
    const sent = JSON.parse(init.body) as { models: string[] }
    expect(sent.models).toEqual(["a", "b", "c", "d"])

    expect(result.data).toEqual({ a: 12, b: 30 })
    expect(result.missing).toEqual(["c"])
    expect(result.errors).toEqual(["d"])
  })

  it("modelCosts() carries the metered LLM estimates and error codes", async () => {
    const answer: ModelCostsResult = {
      data: { "llm-chat:claude-opus-5.5": 6, "nano-banana": 44 },
      missing: [],
      errors: ["llm-chat:claude-fable-5"],
      errorCodes: { "llm-chat:claude-fable-5": { code: "llm_model_unpriced", message: "no price" } },
      estimates: ["llm-chat:claude-opus-5.5"],
    }
    const c = createClient({
      baseUrl: "https://api.example.com",
      auth: new StaticTokenAuth("t"),
      fetch: vi.fn().mockReturnValueOnce(mockOk(answer)),
    })
    const result = await c.credits.modelCosts(["llm-chat:claude-opus-5.5", "nano-banana", "llm-chat:claude-fable-5"])
    expect(result.estimates).toEqual(["llm-chat:claude-opus-5.5"])
    expect(result.errorCodes?.["llm-chat:claude-fable-5"]?.code).toBe("llm_model_unpriced")
    const single: ModelCostResult = { model: "llm-chat:claude-opus-5.5", creditCost: 6, estimate: true }
    expect(single.estimate).toBe(true)
  })

  it("modelCosts() sends a whole price list in one request, capped at the route's 5000 identifiers", async () => {
    const fetchMock = vi.fn().mockReturnValueOnce(mockOk({ data: {}, missing: [], errors: [] })).mockReturnValueOnce(mockOk({ data: {}, missing: [], errors: [] }))
    const c = createClient({
      baseUrl: "https://api.example.com",
      auth: new StaticTokenAuth("t"),
      fetch: fetchMock,
    })
    const list = Array.from({ length: 1400 }, (_, i) => `m${i}`)
    await c.credits.modelCosts(list)
    const whole = JSON.parse((fetchMock.mock.calls[0][1] as { body: string }).body) as { models: string[] }
    expect(whole.models).toEqual(list)

    const over = Array.from({ length: 5075 }, (_, i) => `m${i}`)
    await c.credits.modelCosts(over)
    const sent = JSON.parse((fetchMock.mock.calls[1][1] as { body: string }).body) as { models: string[] }
    expect(sent.models).toHaveLength(5000)
    expect(sent.models[0]).toBe("m0")
    expect(sent.models[4999]).toBe("m4999")
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it("rejects with InsufficientCreditsError on 402 (carries required/available)", async () => {
    const fetchMock = vi.fn().mockReturnValueOnce(
      mockErr(402, { error: { code: "insufficient_credits", required: 100, available: 50 } }),
    )
    const c = createClient({
      baseUrl: "https://api.example.com",
      auth: new StaticTokenAuth("t"),
      fetch: fetchMock,
    })
    await expect(c.credits.modelCosts(["a"])).rejects.toMatchObject({
      name: "InsufficientCreditsError",
      required: 100,
      available: 50,
    })
  })

  it("a 402 error is an instanceof both InsufficientCreditsError AND the NodaroError base (additive)", async () => {
    const fetchMock = vi.fn().mockReturnValueOnce(
      mockErr(402, { error: { code: "insufficient_credits", required: 100, available: 50 } }),
    )
    const c = createClient({
      baseUrl: "https://api.example.com",
      auth: new StaticTokenAuth("t"),
      fetch: fetchMock,
    })
    const err = await c.credits.balance().catch((e: unknown) => e)
    expect(err).toBeInstanceOf(InsufficientCreditsError)
    expect(err).toBeInstanceOf(NodaroError)
  })

  it("rejects with StorageExceededError on 413 (carries limitBytes) and is also a NodaroError", async () => {
    const fetchMock = vi.fn().mockReturnValueOnce(
      mockErr(413, { error: { code: "storage_exceeded", limitBytes: 10_000_000 } }),
    )
    const c = createClient({
      baseUrl: "https://api.example.com",
      auth: new StaticTokenAuth("t"),
      fetch: fetchMock,
    })
    const err = await c.credits.modelCosts(["a"]).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(StorageExceededError)
    expect(err).toBeInstanceOf(NodaroError)
    expect((err as StorageExceededError).limitBytes).toBe(10_000_000)
  })
})

describe("credits resource — the deployment's display unit", () => {
  it("balance() passes the server-converted display figures and the allowance through untouched", async () => {
    const answer: UserBalance = {
      ...BALANCE,
      allowance: { granted: 400, remaining: 150, enforced: false },
      display: {
        unit: "Points",
        decimals: 0,
        total: 3000,
        subscription: 2000,
        topup: 1000,
        dailySpent: 40,
        dailyLimit: null,
        monthlyAllocation: 2000,
        appCreditsAllowance: 0,
        allowance: { granted: 800, remaining: 300 },
      },
    }
    const c = createClient({
      baseUrl: "https://api.example.com",
      auth: new StaticTokenAuth("t"),
      fetch: vi.fn().mockReturnValueOnce(mockOk({ data: answer })),
    })
    const balance = await c.credits.balance()

    expect(balance.display).toEqual(answer.display)
    expect(balance.display?.dailyLimit).toBeNull()
    expect(balance.allowance?.enforced).toBe(false)
    // The raw figures are what they always were.
    expect(balance.total).toBe(1500)
  })

  it("a balance from a deployment with no display unit has no display key", async () => {
    const c = createClient({
      baseUrl: "https://api.example.com",
      auth: new StaticTokenAuth("t"),
      fetch: vi.fn().mockReturnValueOnce(mockOk({ data: BALANCE })),
    })
    const balance = await c.credits.balance()
    expect(balance.display).toBeUndefined()
  })

  it("modelCosts() carries display.data beside data, and the single lookup's type carries display", async () => {
    const answer: ModelCostsResult = {
      data: { a: 12, "llm-chat:claude-opus-5.5": 6 },
      missing: ["c"],
      errors: [],
      estimates: ["llm-chat:claude-opus-5.5"],
      display: { unit: "Points", decimals: 0, data: { a: 24, "llm-chat:claude-opus-5.5": 12 } },
    }
    const c = createClient({
      baseUrl: "https://api.example.com",
      auth: new StaticTokenAuth("t"),
      fetch: vi.fn().mockReturnValueOnce(mockOk(answer)),
    })
    const result = await c.credits.modelCosts(["a", "llm-chat:claude-opus-5.5", "c"])

    expect(result.display).toEqual(answer.display)
    expect(result.data.a).toBe(12)
    const single: ModelCostResult = { model: "a", creditCost: 12, display: { unit: "Points", decimals: 0, creditCost: 24 } }
    expect(single.display?.creditCost).toBe(24)
  })
})
