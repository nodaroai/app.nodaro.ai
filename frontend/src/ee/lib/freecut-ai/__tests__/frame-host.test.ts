import { describe, expect, it } from "vitest"
import { NODARO_AI_PANEL_INIT } from "@nodaro/shared/media"
import { classifyHostMessage, readInitPayload } from "../frame-host"

/**
 * What a framed Edit with AI panel takes from the page that frames it. Any
 * window able to post to the frame can send a message, so only the frame's
 * own parent, on a first-party origin, is listened to, and never a host that
 * serves stored files (anyone can put a page there).
 */
const VIDEO = "https://cdn.nodaro.ai/uploads/video/u/take.mp4"
const init = (payload: Record<string, unknown> = {}) => ({
  type: NODARO_AI_PANEL_INIT,
  payload: { version: 1, capabilities: ["edit-ops", "timeline-read", "playback", "presence"], videos: [{ url: VIDEO, name: "Shot 1.mp4" }], openedVideoUrl: VIDEO, ...payload },
})
const parent = { name: "the page that frames this one" }

describe("readInitPayload", () => {
  it("keeps what the panel needs", () => {
    expect(readInitPayload(init().payload, { allowLocalhost: false })).toEqual({
      version: 1,
      capabilities: ["edit-ops", "timeline-read", "playback", "presence"],
      videos: [{ url: VIDEO, name: "Shot 1.mp4" }],
      openedVideoUrl: VIDEO,
    })
  })

  it("refuses another version, and anything that is not a payload", () => {
    expect(readInitPayload({ ...init().payload, version: 2 }, { allowLocalhost: false })).toBeNull()
    expect(readInitPayload(null, { allowLocalhost: false })).toBeNull()
    expect(readInitPayload("init", { allowLocalhost: false })).toBeNull()
  })

  it("drops a video it could not have listened to, and an opened video with no address", () => {
    const read = readInitPayload(
      init({
        videos: [
          { url: VIDEO, name: "Shot 1.mp4" },
          { url: "http://cdn.nodaro.ai/take.mp4", name: "plain http" },
          { url: "blob:https://studio.nodaro.ai/1234", name: "from the computer" },
          { url: "javascript:alert(1)", name: "script" },
          { url: VIDEO, name: "" },
          "Shot 2.mp4",
        ],
        openedVideoUrl: "data:video/mp4;base64,AAAA",
      }).payload,
      { allowLocalhost: false },
    )
    expect(read?.videos).toEqual([{ url: VIDEO, name: "Shot 1.mp4" }])
    expect(read?.openedVideoUrl).toBeUndefined()
  })

  it("takes a local address only on a dev build", () => {
    const local = init({ videos: [{ url: "http://localhost:4332/video.mp4", name: "take.mp4" }] }).payload
    expect(readInitPayload(local, { allowLocalhost: true })?.videos).toHaveLength(1)
    expect(readInitPayload(local, { allowLocalhost: false })?.videos).toHaveLength(0)
  })

  it("keeps only string capabilities", () => {
    expect(readInitPayload(init({ capabilities: ["edit-ops", 7, null, "presence"] }).payload, { allowLocalhost: false })?.capabilities).toEqual(["edit-ops", "presence"])
  })
})

describe("readInitPayload: an agent session's fields", () => {
  const LINK = "Ab3_-x".padEnd(43, "q")
  const PROJECT = "1B2C3D4E-0000-4000-8000-00000000000A"
  const read = (extra: Record<string, unknown>) => readInitPayload(init(extra).payload, { allowLocalhost: false })

  it("reads the agent link and cloud project id", () => {
    expect(read({ agentLink: LINK, cloudProjectId: PROJECT })).toMatchObject({ agentLink: LINK, cloudProjectId: PROJECT.toLowerCase() })
    // null is a value of its own: no account project yet, or a version is being looked at.
    expect(read({ cloudProjectId: null })).toHaveProperty("cloudProjectId", null)
  })

  it("reads a rejoin grant", () => {
    const rejoin = { sessionId: `eas_${"a".repeat(32)}`, credential: "c".repeat(43) }
    expect(read({ agentRejoin: rejoin })?.agentRejoin).toEqual(rejoin)
  })

  it("drops a malformed agent link", () => {
    for (const agentLink of ["short", "x".repeat(201), "has spaces in it and is long enough", "a+b/c=".padEnd(43, "a"), 7, null]) {
      expect(read({ agentLink })).not.toHaveProperty("agentLink")
    }
  })

  it("drops a malformed rejoin grant and a project id that is not one", () => {
    expect(read({ agentRejoin: { sessionId: "eas_1", credential: "c".repeat(43) } })).not.toHaveProperty("agentRejoin")
    expect(read({ agentRejoin: { sessionId: `eas_${"a".repeat(32)}`, credential: "c c" } })).not.toHaveProperty("agentRejoin")
    expect(read({ agentRejoin: "eas_x" })).not.toHaveProperty("agentRejoin")
    expect(read({ cloudProjectId: "not-a-project" })).not.toHaveProperty("cloudProjectId")
    expect(read({ cloudProjectId: 42 })).not.toHaveProperty("cloudProjectId")
  })

  it("reads the page's layout, and only a well-formed one", () => {
    const layout = { device: "phone", panelShown: true, editorCrewShown: false }
    expect(read({ pageLayout: layout })?.pageLayout).toEqual(layout)
    expect(read({ pageLayout: { ...layout, later: 1 } })?.pageLayout).toEqual(layout)
    for (const pageLayout of [
      null,
      "phone",
      { ...layout, device: "tablet" },
      { ...layout, panelShown: "true" },
      { ...layout, editorCrewShown: 1 },
      { device: "desktop", panelShown: true },
      [layout],
    ]) {
      expect(read({ pageLayout })).not.toHaveProperty("pageLayout")
    }
  })

  it("reads what the person chose for the version an agent's link named, and only one of its three words", () => {
    for (const outcome of ["restored", "kept_latest", "not_restored"]) expect(read({ agentVersionOutcome: outcome })?.agentVersionOutcome).toBe(outcome)
    for (const agentVersionOutcome of ["Restored", "maybe", "", 1, null, ["restored"]]) {
      expect(read({ agentVersionOutcome })).not.toHaveProperty("agentVersionOutcome")
    }
  })

  it("reads the version the page asked about only as a whole number from 1", () => {
    expect(read({ agentVersion: 7 })?.agentVersion).toBe(7)
    for (const agentVersion of [0, -1, 1.5, "7", null, 2_147_483_648, Number.NaN]) {
      expect(read({ agentVersion })).not.toHaveProperty("agentVersion")
    }
  })

  it("reads why a restore was refused only from its closed list, and only beside not_restored", () => {
    for (const reason of ["storage_full", "held_elsewhere", "failed"]) {
      expect(read({ agentVersionOutcome: "not_restored", agentVersionReason: reason })?.agentVersionReason).toBe(reason)
    }
    expect(read({ agentVersionOutcome: "restored", agentVersionReason: "failed" })).not.toHaveProperty("agentVersionReason")
    expect(read({ agentVersionReason: "failed" })).not.toHaveProperty("agentVersionReason")
    expect(read({ agentVersionOutcome: "not_restored", agentVersionReason: "the disk is on fire" })).not.toHaveProperty("agentVersionReason")
  })

  it("an INIT without them reads exactly as before", () => {
    expect(Object.keys(read({}) ?? {}).sort()).toEqual(["capabilities", "openedVideoUrl", "version", "videos"])
  })
})

describe("classifyHostMessage", () => {
  const from = (data: unknown, origin = "https://nodaro.ai", source: unknown = parent) => ({ data, origin, source })

  it("listens to the parent on a first-party origin", () => {
    for (const origin of ["https://nodaro.ai", "https://next.tools.nodaro.ai", "https://studio.nodaro.ai"]) {
      expect(classifyHostMessage(from(init(), origin), parent, { allowLocalhost: false })?.origin).toBe(origin)
    }
  })

  it("ignores another window, another site and the stored-file hosts", () => {
    expect(classifyHostMessage(from(init(), "https://nodaro.ai", { other: true }), parent, { allowLocalhost: false })).toBeNull()
    expect(classifyHostMessage(from(init(), "https://evil.example"), parent, { allowLocalhost: false })).toBeNull()
    expect(classifyHostMessage(from(init(), "https://nodaro.ai.evil.example"), parent, { allowLocalhost: false })).toBeNull()
    expect(classifyHostMessage(from(init(), "https://cdn.nodaro.ai"), parent, { allowLocalhost: false })).toBeNull()
    expect(classifyHostMessage(from(init(), "https://assets.nodaro.ai"), parent, { allowLocalhost: false })).toBeNull()
    expect(classifyHostMessage(from(init(), "http://nodaro.ai"), parent, { allowLocalhost: false })).toBeNull()
  })

  it("takes a local parent only on a dev build", () => {
    expect(classifyHostMessage(from(init(), "http://localhost:4332"), parent, { allowLocalhost: true })).not.toBeNull()
    expect(classifyHostMessage(from(init(), "http://localhost:4332"), parent, { allowLocalhost: false })).toBeNull()
  })

  it("carries an agent link through", () => {
    const link = "L".repeat(43)
    expect(classifyHostMessage(from(init({ agentLink: link })), parent, { allowLocalhost: false })?.init.agentLink).toBe(link)
  })

  it("ignores every other message", () => {
    expect(classifyHostMessage(from({ type: "nodaro:setSession" }), parent, { allowLocalhost: false })).toBeNull()
    expect(classifyHostMessage(from({ type: NODARO_AI_PANEL_INIT, payload: { version: 9 } }), parent, { allowLocalhost: false })).toBeNull()
    expect(classifyHostMessage(from(init()), null, { allowLocalhost: false })).toBeNull()
  })
})
