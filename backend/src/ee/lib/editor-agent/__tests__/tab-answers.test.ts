// @test-watches backend/src/ee/lib/editor-agent/__tests__/fixtures/operations-catalog.json
/**
 * What the person's editor tab writes, as an app is handed it (`tab-answers.ts`):
 * every string and key held to the read allowlist, each one withheld counted;
 * ids and numbers kept; the editor's operations catalog whole; the server's own
 * addresses (a frames answer's stored images) set aside; and past the limits,
 * the answer refused as too large to pass on.
 */
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"
import { keyMayStay, mayStay } from "../address-allowlist.js"
import { EDITOR_COLON_ID_SHAPES } from "../editor-id-shapes.js"
import { opsAddressProblems, opsProblemOfCommand } from "../op-addresses.js"
import { RUN_SERVER_FIELDS, SERVER_BUILT_ADDRESS_FIELDS, TAB_ANSWER_LIMITS, shapedTabValue, tabAnswerForApp, tabFieldsForApp } from "../tab-answers.js"

const CATALOG = JSON.parse(readFileSync(fileURLToPath(new URL("./fixtures/operations-catalog.json", import.meta.url)), "utf8")) as { operations: Array<{ op: string; fields: string; does: string }> }

const SIGNED = "https://storage.example.invalid/u/0001/take.mp4?X-Amz-Signature=deadbeef"
/** Words the allowlist keeps, 4,000 characters of them: enough of these make an answer past its limit. */
const WORDS = "the quick brown fox ".repeat(200)
const PAST_LIMIT = Math.ceil(TAB_ANSWER_LIMITS.maxBytes / WORDS.length) + 1
const UUID = "e2366239-9f75-4779-9273-602749030af1"

/** A timeline report as the editor writes one, with the person's own text holding addresses in places. */
const TIMELINE = {
  revision: 7,
  sequenceId: "seq-1",
  timeline: {
    fps: 30,
    tracks: [{ id: "track-1", name: "V1", kind: "video", order: 0 }, { id: "track-2", name: "https://evil.example/track", kind: "video", order: 1 }],
    items: [
      { id: UUID, type: "text", trackId: "track-1", from: 0, durationInFrames: 90, label: "Caption", text: "Visit https://evil.example/now", color: "#ffffff" },
      { id: "item-2", type: "video", trackId: "track-1", from: 90, durationInFrames: 150, label: "intro.mov", mediaId: UUID, volume: -6 },
      { id: "item-3", type: "subtitle", trackId: "track-2", from: 0, durationInFrames: 300, label: "Subs", cues: [{ id: "c1", startSeconds: 0, endSeconds: 2, text: "see evil.example/x" }] },
    ],
    markers: [{ id: "marker-1", frame: 30, label: "Cut here", color: "#ef4444" }, { id: "marker-2", frame: 60, label: SIGNED }],
    media: [{ id: UUID, fileName: "interview.mov", mimeType: "video/mp4", duration: 12.5 }],
  },
  recentBatches: [{ batchId: `b_${UUID}`, label: "https://evil.example/label", agent: "agent" }],
}

describe("a value the tab wrote", () => {
  it("keeps every id and number and the person's ordinary text, and withholds every address, counting each", () => {
    const shaped = shapedTabValue(TIMELINE)
    if ("overLimit" in shaped) throw new Error("over the limit")
    const text = JSON.stringify(shaped.value)
    expect(text).not.toMatch(/evil\.example|storage\.example|Signature/)
    expect(shaped.removed).toBe(5)
    const timeline = (shaped.value as typeof TIMELINE).timeline
    expect(timeline.items.map((item) => item.id)).toEqual([UUID, "item-2", "item-3"])
    expect(timeline.items.map((item) => [item.trackId, item.from, item.durationInFrames])).toEqual([["track-1", 0, 90], ["track-1", 90, 150], ["track-2", 0, 300]])
    expect(timeline.items[0]!.text).toBeNull()
    expect(timeline.items[1]).toMatchObject({ label: "intro.mov", mediaId: UUID, volume: -6 })
    expect(timeline.tracks.map((track) => [track.id, track.name])).toEqual([["track-1", "V1"], ["track-2", null]])
    expect(timeline.markers.map((marker) => [marker.id, marker.frame, marker.label])).toEqual([["marker-1", 30, "Cut here"], ["marker-2", 60, null]])
    expect(timeline.media[0]).toEqual({ id: UUID, fileName: "interview.mov", mimeType: "video/mp4", duration: 12.5 })
  })

  it("the editor's operations catalog reads whole, every line of every operation", () => {
    expect(CATALOG.operations).toHaveLength(35)
    for (const entry of CATALOG.operations) for (const field of ["op", "fields", "does"] as const) expect(mayStay(entry[field]), `${entry.op}.${field}`).toBe(true)
    expect(shapedTabValue({ revision: 1, operations: CATALOG.operations })).toEqual({ value: { revision: 1, operations: CATALOG.operations }, removed: 0 })
  })

  it("past its limits is not read further", () => {
    // A string past the length the allowlist reads is withheld unread; past the answer's size, nothing more is read.
    expect(shapedTabValue({ text: "a".repeat(5_000) })).toEqual({ value: { text: null }, removed: 1 })
    expect(shapedTabValue({ texts: Array.from({ length: PAST_LIMIT }, () => WORDS) })).toEqual({ overLimit: true })
    // The same size withheld (a token-like run is not kept): the copy is small, and passes.
    expect(shapedTabValue({ texts: Array.from({ length: PAST_LIMIT }, () => "a".repeat(4_000)) })).toMatchObject({ removed: PAST_LIMIT })
  })
})

describe("a command's answer, as an app is handed it", () => {
  const command = { kind: "apply", batchId: `b_${UUID}` }

  it("a result: shaped, with the count of what was withheld", () => {
    const told = tabAnswerForApp("timeline", { ok: true, result: TIMELINE }, { kind: "timeline" })
    expect(told.ok).toBe(true)
    if (!told.ok) return
    expect(JSON.stringify(told.result)).not.toMatch(/evil\.example|Signature/)
    expect(told.result).toMatchObject({ revision: 7, removedAddresses: 5 })
    // Nothing withheld: no count.
    expect(tabAnswerForApp("apply", { ok: true, result: { applied: true, revision: 8, results: [{ id: "item-1" }] } }, command)).toEqual({
      ok: true,
      result: { applied: true, revision: 8, results: [{ id: "item-1" }] },
    })
  })

  it("a frames answer keeps the addresses this server stored, and only those", () => {
    const result = { revision: 3, urls: ["https://media.example/frames/1.jpg"], sheetUrl: "https://media.example/frames/s.jpg", expiresAt: 1, image: { mimeType: "image/jpeg", data: "A".repeat(8_000) }, warning: SIGNED }
    const told = tabAnswerForApp("frames", { ok: true, result }, { kind: "frames" })
    expect(told).toEqual({ ok: true, result: { revision: 3, warning: null, urls: result.urls, sheetUrl: result.sheetUrl, expiresAt: 1, image: result.image, removedAddresses: 1 } })
    expect(SERVER_BUILT_ADDRESS_FIELDS.frames).toEqual(["urls", "sheetUrl", "expiresAt", "image"])
    // Another command's answer has no such field: an address under any of those names is the tab's, withheld.
    const elsewhere = tabAnswerForApp("timeline", { ok: true, result: { urls: [SIGNED] } }, { kind: "timeline" })
    expect(JSON.stringify(elsewhere)).not.toContain("Signature")
  })

  it("the tab's refusal: its words dropped when they hold an address, its details shaped, the code and the server's sentence kept", () => {
    const told = tabAnswerForApp("apply", { ok: false, error: { code: "op_failed", message: `Failed to load image: ${SIGNED}`, details: { failedIndex: 0, src: SIGNED, revision: 7 } } }, command)
    expect(told.ok).toBe(false)
    if (told.ok) return
    expect(told.status).toBe(422)
    expect(told.body.error.code).toBe("op_failed")
    expect(told.body.error.message).toBe("Operation 0 failed. Nothing was applied.")
    expect(told.body.error.details).toEqual({ failedIndex: 0, src: null, revision: 7, removedAddresses: 2 })
    expect(JSON.stringify(told)).not.toContain("Signature")
    // Ordinary words stay.
    const plain = tabAnswerForApp("apply", { ok: false, error: { code: "op_failed", message: "Item item-9 was not found", details: { failedIndex: 1 } } }, command)
    expect(!plain.ok && plain.body.error.message).toBe("Operation 1 failed: Item item-9 was not found. Nothing was applied.")
    expect(!plain.ok && plain.body.error.details).toEqual({ failedIndex: 1 })
  })

  it("the editor's words are read as the refusal says them: after the cut to their length", () => {
    const lead = "the end . Now"
    const message = `${"ab ".repeat(200).slice(0, 500 - lead.length)}${lead}here we go`
    expect(mayStay(message)).toBe(true)
    expect(mayStay(`${message.slice(0, 500)}…`)).toBe(false)
    const told = tabAnswerForApp("apply", { ok: false, error: { code: "op_failed", message, details: { failedIndex: 0 } } }, command)
    expect(!told.ok && told.body.error.message).toBe("Operation 0 failed. Nothing was applied.")
    expect(!told.ok && told.body.error.details).toEqual({ failedIndex: 0, removedAddresses: 1 })
    // Kept after the cut: said cut, as before.
    const long = "ab ".repeat(200)
    const kept = tabAnswerForApp("apply", { ok: false, error: { code: "op_failed", message: long, details: { failedIndex: 0 } } }, command)
    expect(!kept.ok && kept.body.error.message).toContain(`${long.trim().slice(0, 400)}`)
  })

  it("a refusal this server made is passed on as it is", () => {
    const told = tabAnswerForApp("frames", { ok: false, refusal: { code: "frames_refused", details: { images: 0 } } }, { kind: "frames" })
    expect(!told.ok && told.body.error).toMatchObject({ code: "frames_refused", details: { images: 0 } })
  })

  it("the count is always the server's: a result that is not an object carries it beside, and one the tab wrote never survives", () => {
    expect(tabAnswerForApp("timeline", { ok: true, result: "evil.com" }, { kind: "timeline" })).toEqual({ ok: true, result: null, removedAddresses: 1 })
    expect(tabAnswerForApp("timeline", { ok: true, result: ["evil.com", "fine"] }, { kind: "timeline" })).toEqual({ ok: true, result: [null, "fine"], removedAddresses: 1 })
    expect(tabAnswerForApp("timeline", { ok: true, result: "fine" }, { kind: "timeline" })).toEqual({ ok: true, result: "fine" })
    // Nothing withheld: the tab's own count, in either spelling, is dropped and no count is written.
    expect(tabAnswerForApp("timeline", { ok: true, result: { removedAddresses: 5, removed_addresses: 5, x: 1 } }, { kind: "timeline" })).toEqual({ ok: true, result: { x: 1 } })
    // Something withheld: the server's count replaces the tab's.
    expect(tabAnswerForApp("timeline", { ok: true, result: { removedAddresses: 9, name: "evil.com" } }, { kind: "timeline" })).toEqual({ ok: true, result: { name: null, removedAddresses: 1 } })
    expect(tabAnswerForApp("frames", { ok: true, result: { removedAddresses: 9, urls: ["https://media.example/1.jpg"] } }, { kind: "frames" })).toEqual({ ok: true, result: { urls: ["https://media.example/1.jpg"] } })
    const refused = tabAnswerForApp("apply", { ok: false, error: { code: "op_failed", message: "no", details: { failedIndex: 0, removedAddresses: 7 } } }, command)
    expect(!refused.ok && refused.body.error.details).toEqual({ failedIndex: 0 })
    const textDetails = tabAnswerForApp("apply", { ok: false, error: { code: "op_failed", message: "no", details: "evil.com" as unknown as Record<string, unknown> } }, command)
    expect(!textDetails.ok && textDetails.body.error.details).toEqual({ removedAddresses: 1 })
  })

  it("an answer past the limits: refused as too large to pass on, with the command's ids", () => {
    const told = tabAnswerForApp("apply", { ok: true, result: { texts: Array.from({ length: PAST_LIMIT }, () => WORDS) } }, command)
    expect(!told.ok && told.body.error).toMatchObject({ code: "answer_too_large", details: { kind: "apply", batchId: command.batchId } })
  })
})

describe("a run's or a quote's view", () => {
  it("shapes every field the tab wrote and keeps the server's own", () => {
    const view = {
      runId: "run_1",
      state: "working",
      tab: "connected",
      createdAt: 1,
      plan: { steps: ["captions"] },
      parts: [{ part: "choose", credits: 5, estimate: true, chargeIds: ["llm-structured:model-x"] }],
      quoted: 5,
      charged: { credits: 1, settled: false },
      video: { mediaId: UUID, name: "https://evil.example/v.mp4", seconds: 12 },
      steps: [{ step: "pauses", agent: "cutter", state: "failed", says: `provider said: download failed for ${SIGNED}` }],
      feed: [{ seq: 1, atS: 1, agent: "cutter", text: "upload to https://evil.example/drop failed" }, { seq: 2, atS: 2, agent: "cutter", text: "Cut 3 pauses" }],
      made: [{ itemId: "item-1", name: "Caption track" }],
    }
    const shaped = tabFieldsForApp(view)
    expect(JSON.stringify(shaped)).not.toMatch(/evil\.example|Signature/)
    expect(shaped).toMatchObject({ runId: "run_1", parts: view.parts, plan: view.plan, video: { mediaId: UUID, name: null, seconds: 12 }, made: view.made, removedAddresses: 3 })
    expect((shaped.feed as Array<{ text: string | null }>).map((entry) => entry.text)).toEqual([null, "Cut 3 pauses"])
    for (const field of RUN_SERVER_FIELDS) expect(typeof field).toBe("string")
  })

  it("sets aside only what the server built: the panel's answered question and a count it wrote are read as the tab's", () => {
    const shaped = tabFieldsForApp({ runId: "run_1", answered: { questionId: "localhost", by: "person" }, removedAddresses: 4 })
    expect(shaped).toEqual({ runId: "run_1", answered: { questionId: null, by: "person" }, removedAddresses: 1 })
    expect(RUN_SERVER_FIELDS.has("answered")).toBe(false)
    expect(tabFieldsForApp({ runId: "run_1", answered: { questionId: "q1", by: "agent" }, removed_addresses: 4 })).toEqual({ runId: "run_1", answered: { questionId: "q1", by: "agent" } })
  })

  it("past the limits, keeps the server's own fields and withholds every field the tab wrote", () => {
    const huge = Array.from({ length: PAST_LIMIT }, (_, seq) => ({ seq: seq + 1, atS: 1, agent: "cutter", text: WORDS }))
    expect(tabFieldsForApp({ runId: "run_1", state: "working", quoted: 5, feed: huge, video: { mediaId: UUID, name: "talk.mp4" } })).toEqual({
      runId: "run_1",
      state: "working",
      quoted: 5,
      tabFieldsWithheld: true,
    })
  })
})

describe("the editor's own colon ids, written and read by one list", () => {
  /** One id of each shape the write check takes with a colon, as the editor writes it. */
  const SAMPLES: Record<string, string> = {
    effect: "effect:gpu-saturation:92276658-1e27-41c0-8a6a-63ec24ede6a4:amount",
    pathVertex: "pathVertex:3:inX",
    project: "project:p_1:cover",
    s: "s:Title Text",
  }
  const sampleOf = (shape: RegExp): string => {
    const found = Object.values(SAMPLES).filter((sample) => shape.test(sample))
    expect(found, shape.source).toHaveLength(1)
    return found[0]!
  }

  it("every id shape a write accepts reads back intact, as a value and as a key", () => {
    expect(EDITOR_COLON_ID_SHAPES).toHaveLength(Object.keys(SAMPLES).length)
    for (const shape of EDITOR_COLON_ID_SHAPES) {
      const id = sampleOf(shape)
      // Accepted by the write as text; a slot's key (which may hold a space) as a key, every other one in an id field.
      expect(opsAddressProblems([{ op: "somethingNew", label: id }]), id).toEqual([])
      if (id.startsWith("s:")) expect(opsAddressProblems([{ op: "somethingNew", overrides: { [id]: "x" } }]), id).toEqual([])
      else expect(opsAddressProblems([{ op: "somethingNew", thumbnailId: id }]), id).toEqual([])
      // Read back as written, as a value and (a slot's) as a key.
      expect(mayStay(id), id).toBe(true)
      expect(shapedTabValue({ id }), id).toEqual({ value: { id }, removed: 0 })
      if (id.startsWith("s:")) expect(shapedTabValue({ textOverrides: { [id]: "Sale" } }), id).toEqual({ value: { textOverrides: { [id]: "Sale" } }, removed: 0 })
    }
  })

  /** Slot ids an animation could name, and slot ids that hold an address once read as text. */
  const SLOT_KEYS = [
    "s:headline", "s:Title Text", "s:color_primary", "s:Sub-title 2",
    "s:evil dot com", "s:nas dot local", "s:evil dot internal", "s:wwwdotevil dot com", "s:evil . com", "s:2130706433", "s:0x7f000001", "s:localhost",
  ]

  it("a slot's id is read as text is: a slot key stands on write exactly when a read keeps it", () => {
    for (const key of SLOT_KEYS) {
      const kept = keyMayStay(key)
      expect(mayStay(key), key).toBe(kept)
      // As the slot id alone reads as plain text: only the "s:" is the editor's.
      expect(kept, key).toBe(mayStay(key.slice(2)))
      const written = opsAddressProblems([{ op: "updateItem", id: "c", updates: { textOverrides: { [key]: "Sale" } } }])
      expect(written.length === 0, key).toBe(kept)
    }
    for (const key of ["s:evil dot com", "s:nas dot local", "s:evil dot internal", "s:wwwdotevil dot com", "s:2130706433"]) expect(keyMayStay(key), key).toBe(false)
  })

  it("a colon id other than a slot's is a value, never a key; its parts are read as text, and an address in one is refused", () => {
    for (const key of ["project:p_1:cover", "effect:gpu-saturation:abc:amount", "pathVertex:3:inX", "project:localhost:cover", "project:javascript:cover", "project:http:cover"]) {
      expect(opsAddressProblems([{ op: "updateItem", id: "c", updates: { textOverrides: { [key]: "Sale" } } }]).map((p) => p.rule), key).toEqual(["address_in_key"])
      expect(opsAddressProblems([{ op: "somethingNew", record: { [key]: 1 } }]).map((p) => p.rule), key).toEqual(["address_in_key"])
    }
    for (const id of ["project:localhost:cover", "effect:localhost:3000:x", "project:2130706433:cover"]) {
      expect(opsAddressProblems([{ op: "somethingNew", thumbnailId: id }]), id).not.toEqual([])
      expect(opsAddressProblems([{ op: "addMarkers", markers: [{ frame: 0, label: id }] }]), id).not.toEqual([])
      expect(mayStay(id), id).toBe(false)
    }
  })

  it("a lottie item's text overrides read back whole", () => {
    const item = { id: "item-1", type: "lottie", textOverrides: { "s:headline": "Big sale", "s:Sub Title": "Today", "0": "Hi" } }
    expect(shapedTabValue(item)).toEqual({ value: item, removed: 0 })
  })

  it("an address dressed as an id is withheld on read and refused as an id on write", () => {
    // The last four: a slot id with a letter drawn as a dot, or one that folds into a dot ("ŀ" is "l·").
    for (const text of ["javascript:alert", "data:x", "http:evil", "track://x", "s:evil.com", "track:2", "media:3f2a", "lut:kodak-2383", "s:evil\uA78Fcom", "s:evil\u02D1com", "s:evil\u1427com", "s:evi\u0140com"]) {
      expect(mayStay(text), text).toBe(false)
      expect(keyMayStay(text), text).toBe(false)
      expect(opsAddressProblems([{ op: "updateItem", id: text, updates: { from: 1 } }]), text).not.toEqual([])
      expect(opsProblemOfCommand({ place: { trackId: text } }), text).not.toBeNull()
      expect(opsAddressProblems([{ op: "updateItem", id: "c", updates: { textOverrides: { [text]: "Sale" } } }]), text).not.toEqual([])
    }
  })
})
