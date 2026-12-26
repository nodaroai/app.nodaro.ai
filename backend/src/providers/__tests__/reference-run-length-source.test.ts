// @test-watches backend/src/providers/**/*.ts packages/shared/src/model-catalog.ts
import { describe, it, expect } from "vitest"
import { readFileSync, readdirSync, statSync } from "node:fs"
import { join, resolve } from "node:path"
import { MODEL_CATALOG } from "@nodaro/shared/model-catalog"

/**
 * The length a run with reference pictures renders at is stated ONCE, in the
 * model catalog (`referenceRunDurationSec`), and read by the runner through
 * `videoReferenceRunDurationSec`: a client reads the same field, so the length
 * it shows is the length that is sent.
 *
 * - A provider file may not keep such a length as a number of its own (the
 *   constant this rule replaced was one): a named value or a comparison that
 *   pins a reference run to a literal number of seconds fails here.
 * - The reverse: a catalog entry that declares the length must have a runner
 *   that reads it. The provider's own test sends a run for every declaring
 *   model and holds the length sent to the declaration.
 */
const PROVIDERS = resolve(__dirname, "..")

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    if (name === "__tests__" || name === "node_modules") return []
    const abs = join(dir, name)
    if (statSync(abs).isDirectory()) return walk(abs)
    return /\.ts$/.test(name) && !/\.test\.ts$/.test(name) ? [abs] : []
  })
}

/** A name that pins a reference run's length to a literal: `X_REFERENCE_..._DURATION = 8`, `referenceRunSec: 8`. */
const PINNED_NAME = /\b\w*(?:reference|ref2v|ref_to_video|reftovideo)\w*(?:duration|seconds|_sec|sec)\w*\s*(?::\s*number\s*)?[=:]\s*\d+\b/i
/** A branch on the reference wire mode that answers a literal number of seconds. */
const PINNED_BRANCH = /REFERENCE_2_VIDEO["'`]\s*\)?\s*(?:\?|return)\s*\d+\b/

/** Lines that match by name and are not a rendered length (each with its reason). */
const NOT_A_RUN_LENGTH: ReadonlyArray<{ readonly file: string; readonly line: string; readonly why: string }> = [
  { file: "kie/reference-audio-convert.ts", line: "REFERENCE_AUDIO_DECODE_CAP_SEC", why: "how much of a reference AUDIO clip is decoded, not a rendered length" },
]

describe("a reference run's length is the catalog's, never a provider file's own number", () => {
  const files = walk(PROVIDERS)

  it("no provider file pins a reference-run length", () => {
    const offenders: string[] = []
    for (const abs of files) {
      const file = abs.slice(PROVIDERS.length + 1)
      readFileSync(abs, "utf8").split("\n").forEach((raw, i) => {
        const code = raw.replace(/\/\/.*$/, "").replace(/^\s*\*.*$/, "")
        if (!PINNED_NAME.test(code) && !PINNED_BRANCH.test(code)) return
        if (NOT_A_RUN_LENGTH.some((e) => e.file === file && code.includes(e.line))) return
        offenders.push(`${file}:${i + 1}: ${raw.trim()}`)
      })
    }
    expect(offenders, "declare the length as referenceRunDurationSec on the catalog entry and read videoReferenceRunDurationSec").toEqual([])
  })

  it("a runner reads the catalog's length when a model declares one, and none reads it when no model does", () => {
    const declared = Object.values(MODEL_CATALOG).some((m) => m.referenceRunDurationSec !== undefined)
    const readers = files.filter((abs) => /\bvideoReferenceRunDurationSec\s*\(/.test(readFileSync(abs, "utf8")))
    expect(readers.length > 0, "a declared reference-run length with no runner reading it, or a reader with nothing declared").toBe(declared)
  })

  it("every declaring model's length is one its runner config allows", async () => {
    const { KIE_VIDEO_MODELS } = await import("../kie/models.js")
    for (const m of Object.values(MODEL_CATALOG)) {
      if (m.referenceRunDurationSec === undefined) continue
      const allowed = (KIE_VIDEO_MODELS as Record<string, { allowedDurations?: number[] }>)[m.id]?.allowedDurations
      expect(allowed, `${m.id} has a runner config with its lengths`).toBeDefined()
      expect(allowed).toContain(m.referenceRunDurationSec)
    }
  })
})
