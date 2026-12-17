import { describe, expect, it } from "vitest"
import {
  EXECUTION_DATA_KEYS,
  TRANSIENT_RUNTIME_KEYS,
  WALLET_REFUSAL_DATA_KEYS,
  nodeDataWithoutWalletRefusals,
  nodeWithoutWalletRefusals,
  nodesWithoutWalletRefusals,
  stripTransientRuntimeData,
} from "../entries/workflow.js"

/**
 * What a deployment's external wallet said when it declined a run belongs to
 * the person who ran it: it is never saved with the workflow, since a saved
 * graph is what a published app, a template or a copy hands to others. Every
 * save drops it from the places a run writes it into node data, reduces a
 * wallet decline's credits hint to its kind and code, keeps a person's own
 * value of the same name anywhere else, and leaves a graph that holds none of
 * it exactly as it was (the same objects).
 */
const REFUSAL = { reason: "not_in_plan", offer: "upgrade", actionUrl: "https://wallet.example.test/plans" }
const WALLET_HINT = { kind: "credits", code: "external_wallet_denied", ...REFUSAL }
const BARE_WALLET_HINT = { kind: "credits", code: "external_wallet_denied" }
/** The sentence the server sends for every decline (backend reserve-errors.ts), with or without fields. */
const DECLINE_SENTENCE = "The shared wallet could not authorize this generation."

describe("nodeDataWithoutWalletRefusals", () => {
  it("names node data's own fields that hold a refusal", () => {
    expect([...WALLET_REFUSAL_DATA_KEYS].sort()).toEqual(["__listWalletRefusals", "failedClipsWalletRefusal", "walletRefusal"])
  })

  it("drops node data's own fields, a row stamp's, a Clip Pack take's and its declined clips', and keeps everything else", () => {
    const data = {
      label: "Clip Pack",
      walletRefusal: REFUSAL,
      failedClipsWalletRefusal: REFUSAL,
      __listWalletRefusals: [null, REFUSAL],
      __listResultStamps: [{ jobId: "j1" }, { jobId: "j2", cancelled: true, walletRefusal: REFUSAL }],
      generatedResults: [
        { url: "https://r2/a.mp4", failedClips: 2, failedClipsWalletRefusal: REFUSAL, failedClipList: [{ index: 3, error: "declined", walletRefusal: REFUSAL }, { index: 4, error: "failed" }] },
        { url: "https://r2/b.mp4", failedClips: 1, failedClipsWalletRefusal: REFUSAL },
      ],
    }
    expect(nodeDataWithoutWalletRefusals(data)).toEqual({
      label: "Clip Pack",
      __listResultStamps: [{ jobId: "j1" }, { jobId: "j2", cancelled: true }],
      generatedResults: [
        { url: "https://r2/a.mp4", failedClips: 2, failedClipList: [{ index: 3, error: "declined" }, { index: 4, error: "failed" }] },
        { url: "https://r2/b.mp4", failedClips: 1 },
      ],
    })
  })

  it("reduces a wallet decline's credits hint to its kind and code, the hint of a decline that said nothing", () => {
    expect(nodeDataWithoutWalletRefusals({ errorMessage: DECLINE_SENTENCE, errorHint: WALLET_HINT })).toEqual({
      errorMessage: DECLINE_SENTENCE,
      errorHint: BARE_WALLET_HINT,
    })
  })

  it("leaves every other hint as it is, a bare wallet hint included", () => {
    for (const errorHint of [
      BARE_WALLET_HINT,
      { kind: "credits", code: "insufficient_credits", required: 40 },
      { kind: "policy-block", policyId: "p1", reason: "not allowed", hookPoint: "request" },
      { kind: "safety-block", class: "content", retried: false, reason: "not_in_plan" },
    ]) {
      const data = { label: "Img", errorHint }
      expect(nodeDataWithoutWalletRefusals(data)).toBe(data)
    }
  })

  it("keeps a person's own value named walletRefusal wherever a run does not write one", () => {
    const own = { reason: "a field of my own", actionUrl: "https://example.test/mine" }
    const data = {
      label: "HTTP",
      generatedJson: { walletRefusal: own, nested: [{ walletRefusal: own }] },
      generatedText: "walletRefusal",
      generatedResults: [{ json: { walletRefusal: own }, walletRefusal: own, timestamp: "t" }],
      items: [{ walletRefusal: own }],
      __listResults: ["https://r2/a.png"],
      __listResultStamps: [{ jobId: "j1", meta: { walletRefusal: own } }],
    }
    expect(nodeDataWithoutWalletRefusals(data)).toBe(data)
    // Beside a refusal a run wrote, the person's own value stays too.
    const declined = { ...data, walletRefusal: REFUSAL, errorHint: WALLET_HINT }
    const kept = nodeDataWithoutWalletRefusals(declined)
    expect(kept).toEqual({ ...data, errorHint: BARE_WALLET_HINT })
    expect(kept.generatedJson).toBe(data.generatedJson)
    expect(kept.generatedResults).toBe(data.generatedResults)
    expect(kept.items).toBe(data.items)
  })

  it("never changes its input", () => {
    const stamp = { jobId: "j2", walletRefusal: REFUSAL }
    const data = { __listResultStamps: [stamp], errorHint: WALLET_HINT }
    nodeDataWithoutWalletRefusals(data)
    expect(data).toEqual({ __listResultStamps: [{ jobId: "j2", walletRefusal: REFUSAL }], errorHint: WALLET_HINT })
    expect(data.__listResultStamps[0]).toBe(stamp)
  })

  it("returns data that holds none as it is, and shares every part the strip did not touch", () => {
    const clean = { label: "Image", generatedResults: [{ url: "https://r2/x.png" }], __listResultStamps: [{ jobId: "j1" }], position: { x: 1, y: 2 } }
    expect(nodeDataWithoutWalletRefusals(clean)).toBe(clean)
    const take = { url: "https://r2/y.png" }
    const out = nodeDataWithoutWalletRefusals({ generatedResults: [take, { url: "https://r2/z.png", failedClipsWalletRefusal: REFUSAL }], walletRefusal: REFUSAL })
    expect(out.generatedResults[0]).toBe(take)
  })

  it("leaves what is not a plain object or array alone", () => {
    const when = new Date(0)
    const data = { when, generatedResults: new Map([["failedClipsWalletRefusal", REFUSAL]]) }
    expect(nodeDataWithoutWalletRefusals(data)).toBe(data)
  })

  it("keeps a key spelled __proto__ as the copy's own key", () => {
    const data = JSON.parse('{"__proto__":{"polluted":true},"walletRefusal":{"reason":"payg_cap"}}') as Record<string, unknown>
    const out = nodeDataWithoutWalletRefusals(data)
    expect(Object.keys(out)).toEqual(["__proto__"])
    expect(Object.getPrototypeOf(out)).toBe(Object.prototype)
    expect(({} as Record<string, unknown>).polluted).toBeUndefined()
  })
})

describe("nodeWithoutWalletRefusals / nodesWithoutWalletRefusals", () => {
  it("copies only a node whose data held a refusal, and only the graph that held one", () => {
    const clean = { id: "a", type: "generate-image", data: { label: "Img", errorHint: BARE_WALLET_HINT } }
    const declined = { id: "b", type: "generate-image", data: { label: "Img", walletRefusal: REFUSAL } }
    const noData = { id: "c", type: "sticky-note" }
    expect(nodeWithoutWalletRefusals(clean)).toBe(clean)
    expect(nodeWithoutWalletRefusals(noData)).toBe(noData)
    const graph = [clean, noData]
    expect(nodesWithoutWalletRefusals(graph)).toBe(graph)
    const [first, second, third] = nodesWithoutWalletRefusals([clean, declined, noData])
    expect(first).toBe(clean)
    expect(second).toEqual({ id: "b", type: "generate-image", data: { label: "Img" } })
    expect(third).toBe(noData)
    expect(declined.data.walletRefusal).toBe(REFUSAL)
  })
})

describe("every save drops what a wallet said (stripTransientRuntimeData)", () => {
  it("never saves a node's or a list run's refusals: they are run state, like its progress", () => {
    for (const key of ["walletRefusal", "__listWalletRefusals"]) {
      expect(TRANSIENT_RUNTIME_KEYS.has(key)).toBe(true)
      expect(EXECUTION_DATA_KEYS.has(key)).toBe(true)
    }
  })

  it("saves a node a wallet declined with a reason exactly as one it declined saying nothing", () => {
    // As the editor leaves a node after the decline: the sentence every decline has, the job's
    // credits hint, the refusal it says while the session lasts, a list run's rows.
    const withFields = {
      id: "n1",
      type: "generate-image",
      data: {
        label: "Img",
        executionStatus: "failed",
        errorMessage: DECLINE_SENTENCE,
        errorHint: WALLET_HINT,
        walletRefusal: REFUSAL,
        __listResults: ["https://r2/a.png", ""],
        __listWalletRefusals: [null, REFUSAL],
        __listResultStamps: [{ jobId: "j1" }, { jobId: "j2", walletRefusal: REFUSAL }],
      },
    }
    const withoutFields = {
      id: "n1",
      type: "generate-image",
      data: {
        label: "Img",
        executionStatus: "failed",
        errorMessage: DECLINE_SENTENCE,
        errorHint: BARE_WALLET_HINT,
        __listResults: ["https://r2/a.png", ""],
        __listResultStamps: [{ jobId: "j1" }, { jobId: "j2" }],
      },
    }
    const [saved] = stripTransientRuntimeData([withFields])
    const [savedBefore] = stripTransientRuntimeData([withoutFields])
    expect(saved).toEqual(savedBefore)
    const text = JSON.stringify(saved)
    for (const said of ["not_in_plan", "upgrade", "wallet.example.test"]) expect(text).not.toContain(said)
    // The editor's copy keeps what it shows.
    expect(withFields.data.__listWalletRefusals).toEqual([null, REFUSAL])
    expect(withFields.data.errorHint).toBe(WALLET_HINT)
  })

  it("saves a graph with no refusal exactly as before: every node the same object", () => {
    const nodes = [
      { id: "n2", type: "generate-image", data: { label: "Img", __listResultStamps: [{ jobId: "j1" }], errorHint: BARE_WALLET_HINT } },
      { id: "n3", type: "http-request", data: { label: "HTTP", generatedJson: { walletRefusal: { reason: "mine" } } } },
      { id: "n4", type: "sticky-note" },
    ]
    const saved = stripTransientRuntimeData(nodes)
    saved.forEach((node, i) => expect(node).toBe(nodes[i]))
  })
})
