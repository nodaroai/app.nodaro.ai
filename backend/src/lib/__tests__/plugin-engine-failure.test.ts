/**
 * A failure thrown out of a private plugin's engine function
 * (lib/plugin-engine-failure.ts, decided 2026-12-14): the engines are handed
 * out through functions that note what they throw, and the two error-to-text
 * helpers read the note. A built-in step that calls an engine keeps the
 * engine's words for admins, and its owner reads a plain sentence. Every name
 * and text here is invented.
 */
import { describe, expect, it } from "vitest"
import { isAdminOnlyDetail, ADMIN_ONLY_DETAIL_PREFIX } from "../admin-only-detail.js"
import { PROGRAM_FAILURE_MESSAGE } from "../network-errors.js"
import { engineMessageIsRaw, isPluginEngineFailure, markingEngineFailures, notePluginEngineFailure, pluginEngineFailureIn } from "../plugin-engine-failure.js"
import { providerDetailOf } from "../provider-error-detail.js"
import { userFacingMessage } from "../user-facing-error.js"

/** An error as an engine function threw it. */
function engineError<E extends object>(err: E): E {
  notePluginEngineFailure(err)
  return err
}

const withDetails = (message: string, internalDetails: string) => Object.assign(new Error(message), { internalDetails })

describe("the engines as callers receive them (markingEngineFailures)", () => {
  it("a function that rejects, or throws at once, notes its error and throws the same error on", async () => {
    const rejected = new Error("engine-x: step two failed")
    const thrown = new Error("engine-x: step one failed")
    const engines = markingEngineFailures({
      alpha: { later: async () => { throw rejected }, now: () => { throw thrown } },
    })
    await expect(engines.alpha.later()).rejects.toBe(rejected)
    expect(() => engines.alpha.now()).toThrow(thrown)
    expect(isPluginEngineFailure(rejected)).toBe(true)
    expect(isPluginEngineFailure(thrown)).toBe(true)
  })

  it("answers what the engine answers, with its arguments, sync or async", async () => {
    const engines = markingEngineFailures({
      alpha: { add: (a: number, b: number) => a + b, later: async (word: string) => `${word}!` },
    })
    expect(engines.alpha.add(2, 3)).toBe(5)
    await expect(engines.alpha.later("made")).resolves.toBe("made!")
  })

  it("calls a function on the engine it came from: an engine written as a class keeps its state", async () => {
    class Engine {
      #calls = 0
      readonly label = "engine-y"
      async run(): Promise<string> {
        this.#calls += 1
        return `${this.label} ran ${this.#calls}`
      }
      fail(): never {
        throw new Error(`${this.label}: failed after ${this.#calls}`)
      }
    }
    const engines = markingEngineFailures({ beta: new Engine() })
    await expect(engines.beta.run()).resolves.toBe("engine-y ran 1")
    await expect(engines.beta.run()).resolves.toBe("engine-y ran 2")
    let caught: unknown
    try {
      engines.beta.fail()
    } catch (err) {
      caught = err
    }
    expect((caught as Error).message).toBe("engine-y: failed after 2")
    expect(isPluginEngineFailure(caught)).toBe(true)
    // What is not a function is read from the engine itself.
    expect(engines.beta.label).toBe("engine-y")
  })

  it("covers a group of functions inside an engine, and reads figures and lists live", async () => {
    const inner = new Error("engine-z: inner failed")
    const source = { settings: { sizes: ["a", "b"], limit: 3 }, tools: { probe: async () => { throw inner } } }
    const engines = markingEngineFailures({ gamma: source })
    await expect(engines.gamma.tools.probe()).rejects.toBe(inner)
    expect(isPluginEngineFailure(inner)).toBe(true)
    expect(engines.gamma.settings.sizes).toEqual(["a", "b"])
    source.settings.limit = 9
    expect(engines.gamma.settings.limit).toBe(9)
  })

  it("hands back the engine's own promise, noted before the caller reads its failure", async () => {
    const failure = new Error("engine-x: failed late")
    const handle = Object.assign(Promise.reject(failure), { cancel: () => "cancelled" })
    const engines = markingEngineFailures({ alpha: { start: () => handle } })
    const got = engines.alpha.start()
    expect(got).toBe(handle)
    expect(got.cancel()).toBe("cancelled")
    let noted: boolean | undefined
    await got.catch((err: unknown) => {
      noted = isPluginEngineFailure(err)
    })
    expect(noted).toBe(true)
  })

  it("keeps every key of an engine, so a caller's own checks read it as before", () => {
    const engines = markingEngineFailures({ alpha: { one: () => 1, two: () => 2, flag: true } })
    expect(Object.keys(engines.alpha).sort()).toEqual(["flag", "one", "two"])
    expect(typeof engines.alpha.one).toBe("function")
  })

  it("an engine that refers to itself is walked once; a value that is not an object is answered as it is", () => {
    const loop: Record<string, unknown> = { run: () => "ok" }
    loop.self = loop
    const engines = markingEngineFailures({ alpha: loop })
    expect((engines.alpha.run as () => string)()).toBe("ok")
    expect(markingEngineFailures(undefined)).toBeUndefined()
    expect(markingEngineFailures(null)).toBeNull()
  })

  it("a thrown value that is not an object passes through, noted nowhere", async () => {
    const engines = markingEngineFailures({ alpha: { run: async () => { throw "a string" } } })
    await expect(engines.alpha.run()).rejects.toBe("a string")
    expect(isPluginEngineFailure("a string")).toBe(false)
  })

  it("an error nothing noted is no engine failure, alone or as a cause", () => {
    const plain = new Error("a built-in step's own failure")
    expect(isPluginEngineFailure(plain)).toBe(false)
    expect(pluginEngineFailureIn(new Error("outer", { cause: plain }))).toBeNull()
    const engine = engineError(new Error("engine-x: failed"))
    expect(pluginEngineFailureIn(new Error("outer", { cause: new Error("middle", { cause: engine }) }))).toBe(engine)
  })
})

describe("the job's technical detail (providerDetailOf)", () => {
  it("an engine error's operator text is kept for admins", () => {
    const err = engineError(withDetails("The continuation could not be made.", "engine-x: model-q refused the tail at step 3"))
    const detail = providerDetailOf(err)
    expect(detail).toBe(`${ADMIN_ONLY_DETAIL_PREFIX}engine-x: model-q refused the tail at step 3`)
    expect(isAdminOnlyDetail(detail)).toBe(true)
  })

  it("an engine error with no operator text answers its own name and message, kept for admins", () => {
    const detail = providerDetailOf(engineError(new Error("engine-x: could not probe frame count for /tmp/work/a.mp4")))
    expect(detail).toBe(`${ADMIN_ONLY_DETAIL_PREFIX}Error: engine-x: could not probe frame count for /tmp/work/a.mp4`)
  })

  it("links in the engine's words are still cut to their host", () => {
    const detail = providerDetailOf(engineError(new Error("engine-x: fetch of https://files.example.test/a/b.png?token=abc failed")))
    expect(detail).toBe(`${ADMIN_ONLY_DETAIL_PREFIX}Error: engine-x: fetch of files.example.test/… failed`)
  })

  it("a provider's error that passed through an engine function is kept for admins too, and so is one a built-in step wrapped", () => {
    const provider = withDetails("The model refused this request.", "upstream: code 422 for field size")
    const through = engineError(new Error("engine-x: the paint step failed", { cause: provider }))
    expect(providerDetailOf(through)).toBe(`${ADMIN_ONLY_DETAIL_PREFIX}upstream: code 422 for field size`)
    const wrapped = new Error("The step failed.", { cause: engineError(withDetails("x", "engine-x: inner words")) })
    expect(providerDetailOf(wrapped)).toBe(`${ADMIN_ONLY_DETAIL_PREFIX}engine-x: inner words`)
  })

  it("every other error is read exactly as before", () => {
    expect(providerDetailOf(withDetails("The model refused this request.", "upstream: code 422"))).toBe("upstream: code 422")
    expect(providerDetailOf(new Error("a built-in step's own failure"))).toBeNull()
    expect(providerDetailOf("a string")).toBeNull()
  })
})

describe("the owner's sentence (userFacingMessage)", () => {
  it("an engine error's raw message reads as one plain sentence, never the engine's words", () => {
    const err = engineError(new Error("engine-x: could not probe frame count for /tmp/work/a.mp4"))
    expect(engineMessageIsRaw(err)).toBe(true)
    expect(userFacingMessage(err, "fallback")).toBe(PROGRAM_FAILURE_MESSAGE)
  })

  it("an engine error that keeps its operator text apart, or vouches for its message, keeps its sentence", () => {
    const apart = engineError(withDetails("The continuation could not be made. Try another picture.", "engine-x: step 3"))
    expect(engineMessageIsRaw(apart)).toBe(false)
    expect(userFacingMessage(apart, "fallback")).toBe("The continuation could not be made. Try another picture.")
    const vouched = engineError(Object.assign(new Error("This clip is too short to join."), { userSafeMessage: true }))
    expect(engineMessageIsRaw(vouched)).toBe(false)
    expect(userFacingMessage(vouched, "fallback")).toBe("This clip is too short to join.")
  })

  it("a vouching that is not the error's own, or not exactly true, vouches for nothing", () => {
    class Vouching extends Error {}
    Object.defineProperty(Vouching.prototype, "userSafeMessage", { value: true })
    expect(engineMessageIsRaw(engineError(new Vouching("engine-x: raw")))).toBe(true)
    expect(engineMessageIsRaw(engineError(Object.assign(new Error("engine-x: raw"), { userSafeMessage: "yes" })))).toBe(true)
  })

  it("an error that is no engine failure keeps its own message, as before", () => {
    const plain = new Error("The clip is longer than this step takes.")
    expect(engineMessageIsRaw(plain)).toBe(false)
    expect(userFacingMessage(plain, "fallback")).toBe("The clip is longer than this step takes.")
    // A built-in step's own sentence above an engine failure stands: the engine's raw message is not the one shown.
    const wrapped = new Error("This step could not read the clip.", { cause: engineError(new Error("engine-x: raw words")) })
    expect(userFacingMessage(wrapped, "fallback")).toBe("This step could not read the clip.")
  })
})
