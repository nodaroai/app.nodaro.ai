// What the address rule costs a save at the size limit (`project-addresses.ts`): it reads the content the save already
// parsed, once, in time linear in its size, so a whole project at the 8 MB cap is read in a fraction of the heavy job's
// time limit, whatever its shape (many distinct keys, which the key memo cannot help, tiny objects, long values), and
// every pattern it runs on a string reads in linear time. Through the heavy-work thread, a connected app's save of a
// project at the cap is stored within the job's limit.
// @test-watches backend/src/ee/lib/editor-agent/__tests__/fixtures/realistic-project.json
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { gzipSync } from "node:zlib"
import { describe, expect, it } from "vitest"
import { scaledTimeout } from "../../../../../../tools/vitest/ci-limits.mjs"
import { canonicalJson, contentHash } from "../canonical.js"
import { HEAVY_JOB_TIMEOUT_MS, canonicalContent } from "../heavy.js"
import { PROJECT_TEXT_MAX_BYTES } from "../limits.js"
import { projectAddressProblem } from "../project-addresses.js"
import { editorSavedForm, grownProject } from "./editor-saved-form.js"

const RULE = { ownStorage: { publicUrl: "https://media.example.com", fallbackDomain: "" } } as const
const FIXTURE = fileURLToPath(new URL("../../editor-agent/__tests__/fixtures/realistic-project.json", import.meta.url))
const MB = 1024 * 1024
const NEAR_CAP = PROJECT_TEXT_MAX_BYTES - MB / 8

const timed = (read: () => unknown): { ms: number; result: unknown } => {
  const started = performance.now()
  const result = read()
  return { ms: performance.now() - started, result }
}

/** Contents at the cap, each shaped to cost the walk the most of one kind of work. */
function atTheCap(): Record<string, unknown> {
  const distinctKeys: Record<string, number> = {}
  for (let n = 0, size = 0; size < NEAR_CAP; n++) {
    const key = `k${n.toString(36)}`
    distinctKeys[key] = 1
    size += key.length + 5
  }
  const tinyObjects = Array.from({ length: Math.floor(NEAR_CAP / 12) }, () => ({ a: {} }))
  const colours = Array.from({ length: Math.floor(NEAR_CAP / 70) }, () => ({ fillColor: "rgba(0, 0, 0, 0.123456789012345678901234567890)" }))
  const media = Object.fromEntries(Array.from({ length: Math.floor(NEAR_CAP / 280) }, (_, n) => [`m${n}`, { assetUrl: `https://media.example.com/user-uploads/${"a".repeat(200)}/${n}.mp4` }]))
  return {
    "a realistic project, grown": grownProject(editorSavedForm(JSON.parse(readFileSync(FIXTURE, "utf8"))), NEAR_CAP),
    "distinct keys": { format: 1, projectJson: distinctKeys, media: {} },
    "tiny objects": { format: 1, projectJson: tinyObjects, media: {} },
    "colour fields": { format: 1, projectJson: colours, media: {} },
    "media entries": { format: 1, projectJson: {}, media },
    "one inline cover": { format: 1, projectJson: { project: { thumbnail: `data:image/png;base64,${"A".repeat(NEAR_CAP - (NEAR_CAP % 4))}` } }, media: {} },
  }
}

describe("the rule's cost at the size limit", () => {
  for (const [shape, doc] of Object.entries(atTheCap())) {
    it(`${shape}: read whole, well inside the heavy job's time`, () => {
      const bytes = Buffer.byteLength(canonicalJson(doc), "utf8")
      expect(bytes).toBeLessThanOrEqual(PROJECT_TEXT_MAX_BYTES)
      expect(bytes).toBeGreaterThan(PROJECT_TEXT_MAX_BYTES * 0.6)
      const { ms, result } = timed(() => projectAddressProblem(doc, RULE))
      expect(result).toBeNull()
      // Measured locally at 25–1,100 ms for these shapes (the distinct keys the most, about the time JSON.parse takes).
      expect(ms).toBeLessThan(scaledTimeout(2_500))
    })
  }

  it("every pattern it runs on a value reads in linear time (100,000 characters of each pathological input)", () => {
    const N = 100_000
    const inputs = [" ".repeat(N) + "x", `#aaa${", #aaa".repeat(N / 6)}x`, "a".repeat(N), `blob:https://${"a".repeat(N)}`, `media/${"a".repeat(N)}`, `data:image/png;base64,${"A".repeat(N)}=x`, `rgb(${"0 ".repeat(N / 2)}`, "(".repeat(N)]
    const keys = ["customStops", "fillColor", "fontFamily", "id", "reverseConformSrc", "reverseConformPath", "thumbnail", "reverseConformKey"]
    for (const value of inputs) {
      for (const key of keys) {
        const doc = { format: 1, projectJson: { item: { isReversed: true, [key]: value } }, media: {} }
        expect(timed(() => projectAddressProblem(doc, RULE)).ms, key).toBeLessThan(scaledTimeout(400))
      }
      const media = { format: 1, projectJson: {}, media: { m: { assetUrl: value } } }
      expect(timed(() => projectAddressProblem(media, RULE)).ms, "assetUrl").toBeLessThan(scaledTimeout(400))
    }
  })
})

describe("through the heavy-work thread", () => {
  it(
    "a connected app's save of a realistic project at the cap is stored within the job's time limit",
    async () => {
      const doc = grownProject(editorSavedForm(JSON.parse(readFileSync(FIXTURE, "utf8"))), NEAR_CAP)
      const text = canonicalJson(doc)
      const gz = gzipSync(Buffer.from(text, "utf8"))
      // Warm a worker, and load the rule into it, so the measure is the work alone.
      await canonicalContent(gzipSync(Buffer.from("{}", "utf8")), contentHash("{}"), RULE)
      const without = performance.now()
      await canonicalContent(gz, contentHash(text))
      const withoutMs = performance.now() - without
      const held = performance.now()
      const out = await canonicalContent(gz, contentHash(text), RULE)
      const heldMs = performance.now() - held
      expect(out.text.toString("utf8")).toBe(text)
      expect(heldMs).toBeLessThan(HEAVY_JOB_TIMEOUT_MS)
      // The rule adds a part of what the save already costs (measured locally: about a tenth).
      expect(heldMs).toBeLessThan(withoutMs * 3 + scaledTimeout(1_000))
    },
    scaledTimeout(60_000),
  )
})
