import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({ credits: true }))

vi.mock("../../../../lib/config.js", () => ({ hasCredits: () => mocks.credits }))

import { fakePolicy } from "./harness.js"
import { loadPurchasePolicy } from "../policy-load.js"
import { clearPurchasePolicyForTests, purchasePolicy } from "../policy.js"
import { MAX_LOOK_BACK_HOURS } from "../sanitize.js"

let warn: ReturnType<typeof vi.spyOn>
let exit: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  mocks.credits = true
  clearPurchasePolicyForTests()
  warn = vi.spyOn(console, "warn").mockImplementation(() => {})
  vi.spyOn(console, "log").mockImplementation(() => {})
  vi.spyOn(console, "info").mockImplementation(() => {})
  exit = vi.spyOn(process, "exit").mockImplementation((() => undefined) as never)
})

afterEach(() => {
  clearPurchasePolicyForTests()
  vi.restoreAllMocks()
})

const importing = (module: unknown) => vi.fn(async (_name: string) => module)

describe("loading the purchase policy", () => {
  it("registers the policy a module exports as `purchasePolicy`, and answers its id", async () => {
    const importer = importing({ purchasePolicy: fakePolicy })
    expect(await loadPurchasePolicy({ importer })).toBe(fakePolicy.id)
    expect(importer).toHaveBeenCalledTimes(1)
    expect(importer.mock.calls[0]![0]).toMatch(/purchase-policy$/)
    expect(purchasePolicy()).toBe(fakePolicy)
    expect(warn).not.toHaveBeenCalled()
  })

  it("registers nothing, says so, and goes on when the module is not there", async () => {
    const importer = vi.fn(async () => {
      throw new Error("Cannot find package")
    })
    await expect(loadPurchasePolicy({ importer })).resolves.toBeNull()
    expect(purchasePolicy()).toBeNull()
    expect(warn).toHaveBeenCalledTimes(1)
    expect(String(warn.mock.calls[0]![0])).toMatch(/NO POLICY LOADED/)
    expect(exit).not.toHaveBeenCalled()
  })

  it("registers nothing, says so, and goes on when the export is not a usable policy", async () => {
    const malformed: unknown[] = [
      null,
      "a string",
      {},
      { default: fakePolicy },
      { purchasePolicy: null },
      { purchasePolicy: { ...fakePolicy, id: "" } },
      { purchasePolicy: { ...fakePolicy, id: 7 } },
      { purchasePolicy: { ...fakePolicy, lookBackHours: 0 } },
      { purchasePolicy: { ...fakePolicy, lookBackHours: -1 } },
      { purchasePolicy: { ...fakePolicy, lookBackHours: "10" } },
      { purchasePolicy: { ...fakePolicy, lookBackHours: Number.NaN } },
      { purchasePolicy: { ...fakePolicy, lookBackHours: Number.POSITIVE_INFINITY } },
      { purchasePolicy: { ...fakePolicy, lookBackHours: MAX_LOOK_BACK_HOURS + 1 } },
      { purchasePolicy: { ...fakePolicy, judgeAttempt: undefined } },
      { purchasePolicy: { ...fakePolicy, linkedLock: "no" } },
      { purchasePolicy: { ...fakePolicy, vocabulary: {} } },
    ]
    for (const module of malformed) {
      warn.mockClear()
      await expect(loadPurchasePolicy({ importer: importing(module) })).resolves.toBeNull()
      expect(purchasePolicy()).toBeNull()
      expect(warn).toHaveBeenCalledTimes(1)
    }
    expect(exit).not.toHaveBeenCalled()
  })

  it("takes the widest span the host gathers", async () => {
    const widest = { ...fakePolicy, lookBackHours: MAX_LOOK_BACK_HOURS }
    expect(await loadPurchasePolicy({ importer: importing({ purchasePolicy: widest }) })).toBe(fakePolicy.id)
    expect(purchasePolicy()).toBe(widest)
  })

  it("registers nothing, says so, and goes on when reading the export throws", async () => {
    const throwingExport = {
      get purchasePolicy(): unknown {
        throw new Error("not initialised yet")
      },
    }
    const throwingField = {
      purchasePolicy: {
        ...fakePolicy,
        get id(): string {
          throw new Error("not initialised yet")
        },
      },
    }
    for (const module of [throwingExport, throwingField]) {
      warn.mockClear()
      await expect(loadPurchasePolicy({ importer: importing(module) })).resolves.toBeNull()
      expect(purchasePolicy()).toBeNull()
      expect(warn).toHaveBeenCalledTimes(1)
    }
    expect(exit).not.toHaveBeenCalled()
  })

  it("is not even tried on an edition without credits", async () => {
    mocks.credits = false
    const importer = importing({ purchasePolicy: fakePolicy })
    expect(await loadPurchasePolicy({ importer })).toBeNull()
    expect(importer).not.toHaveBeenCalled()
    expect(purchasePolicy()).toBeNull()
  })
})
