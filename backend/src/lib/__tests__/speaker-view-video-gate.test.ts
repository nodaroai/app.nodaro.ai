// @test-watches backend/src/**/*.{ts,tsx} frontend/src/**/*.{ts,tsx} packages/render-rules/src/**/*.{ts,tsx} packages/shared/src/**/*.{ts,tsx} packages/prompts/src/**/*.{ts,tsx} packages/client/src/**/*.{ts,tsx}
/**
 * R15 (decided 2026-10-12): Speaker View's video mode goes live only when
 * Speaker Frames is priced, on top of Speaker View itself being priced. ONE
 * predicate answers it, in `@nodaro/render-rules`, so the video input (Zod,
 * both engines, MCP), the clip-measuring route, the face check, "Add
 * Transcribe", the macro and the template all refuse or hide on the same
 * fact. Edit-driven Speaker View is not behind it.
 */
import { describe, it, expect } from "vitest"
import { scaledTimeout } from "../../../../tools/vitest/ci-limits.mjs"
import { readdirSync, readFileSync, statSync } from "node:fs"
import { join } from "node:path"
import {
  SPEAKER_FRAMES_PRICED,
  SPEAKER_VIEW_PRICED,
  SPEAKER_VIEW_VIDEO_NOT_LIVE_MESSAGE,
  speakerViewVideoModeLive,
  speakerViewVideoModeRefusal,
} from "@nodaro/render-rules"

describe("speakerViewVideoModeLive", () => {
  it("is live only when BOTH Speaker View and Speaker Frames are priced", () => {
    expect(speakerViewVideoModeLive({ viewPriced: true, framesPriced: true })).toBe(true)
    expect(speakerViewVideoModeLive({ viewPriced: true, framesPriced: false })).toBe(false)
    expect(speakerViewVideoModeLive({ viewPriced: false, framesPriced: true })).toBe(false)
    expect(speakerViewVideoModeLive({ viewPriced: false, framesPriced: false })).toBe(false)
  })

  it("reads the real flags when none are given, so a test that stands in for them stands in for the gate", () => {
    expect(speakerViewVideoModeLive()).toBe(SPEAKER_VIEW_PRICED && SPEAKER_FRAMES_PRICED)
    expect(speakerViewVideoModeLive({ framesPriced: true })).toBe(SPEAKER_VIEW_PRICED)
    expect(speakerViewVideoModeLive({ viewPriced: true })).toBe(SPEAKER_FRAMES_PRICED)
  })

  it("is live since Speaker Frames was priced (P3.7, decided 2026-10-16)", () => {
    expect(SPEAKER_VIEW_PRICED).toBe(true)
    expect(SPEAKER_FRAMES_PRICED).toBe(true)
    expect(speakerViewVideoModeLive()).toBe(true)
  })
})

describe("speakerViewVideoModeRefusal", () => {
  it("is null once the mode is live", () => {
    expect(speakerViewVideoModeRefusal({ viewPriced: true, framesPriced: true })).toBeNull()
  })

  it("is ONE clear message, whichever flag is the one that is off", () => {
    const a = speakerViewVideoModeRefusal({ viewPriced: true, framesPriced: false })
    const b = speakerViewVideoModeRefusal({ viewPriced: false, framesPriced: true })
    const c = speakerViewVideoModeRefusal({ viewPriced: false, framesPriced: false })
    for (const r of [a, b, c]) {
      expect(r).toEqual({ code: "video-mode-not-live", message: SPEAKER_VIEW_VIDEO_NOT_LIVE_MESSAGE })
    }
  })

  it("says what to do instead and that nothing was charged, with no flag name or price in it", () => {
    expect(SPEAKER_VIEW_VIDEO_NOT_LIVE_MESSAGE).toMatch(/not available yet/i)
    expect(SPEAKER_VIEW_VIDEO_NOT_LIVE_MESSAGE).toMatch(/edit/i)
    expect(SPEAKER_VIEW_VIDEO_NOT_LIVE_MESSAGE).toMatch(/nothing was charged/i)
    expect(SPEAKER_VIEW_VIDEO_NOT_LIVE_MESSAGE).not.toMatch(/PRICED|\$/)
  })

  it("reads the real flags when none are given", () => {
    expect(speakerViewVideoModeRefusal() === null).toBe(speakerViewVideoModeLive())
  })
})

// ── The gate stays ONE predicate ──────────────────────────────────────────
// Nobody re-derives "video mode is live" by hand-combining the two flags: a
// copy is a surface that opens (or stays shut) when the others do not.

const SRC_ROOTS = ["backend/src", "frontend/src", "packages/render-rules/src", "packages/shared/src", "packages/prompts/src", "packages/client/src"]
const REPO_ROOT = join(__dirname, "..", "..", "..", "..")
const THE_PREDICATE = "packages/render-rules/src/speaker-view-video-gate.ts"

function* sourceFiles(dir: string): Generator<string> {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name === "dist" || name === "__tests__") continue
    const full = join(dir, name)
    if (statSync(full).isDirectory()) yield* sourceFiles(full)
    else if (/\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name)) yield full
  }
}

describe("the video-mode gate has one definition", { timeout: scaledTimeout(30_000) }, () => {
  const files = SRC_ROOTS.flatMap((root) => {
    try {
      return [...sourceFiles(join(REPO_ROOT, root))]
    } catch {
      return []
    }
  })

  it("scans real source", () => {
    expect(files.length).toBeGreaterThan(100)
  })

  it("no file outside the predicate's own module combines SPEAKER_VIEW_PRICED with SPEAKER_FRAMES_PRICED", () => {
    const combined = /SPEAKER_VIEW_PRICED\s*(&&|\|\|)\s*!?\s*SPEAKER_FRAMES_PRICED|SPEAKER_FRAMES_PRICED\s*(&&|\|\|)\s*!?\s*SPEAKER_VIEW_PRICED/
    const offenders = files
      .map((f) => f.slice(REPO_ROOT.length + 1))
      .filter((rel) => rel !== THE_PREDICATE)
      .filter((rel) => combined.test(readFileSync(join(REPO_ROOT, rel), "utf8")))
    expect(offenders, "call speakerViewVideoModeLive() / speakerViewVideoModeRefusal() instead").toEqual([])
  })
})

// ── Every video-mode surface asks the predicate ───────────────────────────
// Video mode is closed until Speaker Frames is priced too (R15), on every
// surface the predicate's module lists. A surface that reads
// SPEAKER_VIEW_PRICED alone opens the day Speaker View is priced, before the
// rest. The edit-driven path keeps that flag; these files gate video only.

/** Files that only serve video mode: the predicate, never Speaker View's flag alone. */
const VIDEO_ONLY_SURFACES = [
  "backend/src/lib/speaker-view-clip-run.ts", // the workflow run's clip measurement
  "backend/src/routes/clip-length.ts", // the clip-measure route (R3)
  "backend/src/routes/speaker-view-video-guard.ts", // POST /v1/speaker-view with a videoUrl
  "backend/src/services/workflow-engine/speaker-view-source.ts", // the source and face check
  "frontend/src/components/editor/workflow-editor/speaker-view-source.ts", // the editor's source check
  "frontend/src/lib/add-transcribe.ts", // Add Transcribe in video mode
  "frontend/src/lib/speaker-view-video.ts", // the canvas badge
  "packages/render-rules/src/speaker-view-video-mode.ts", // the run-start refusal, both engines
  "frontend/src/lib/canvas-macros.ts", // the Reframe macro: hidden and refused (R7)
  "frontend/src/components/nodes/macro-group-estimate.tsx", // the Reframe group's chip
]
/** Files that serve both modes: they ask the predicate on their video path. */
const MIXED_SURFACES = [
  "backend/src/services/workflow-engine/speaker-view-payload.ts",
  "frontend/src/components/editor/workflow-editor/speaker-view-executor.ts",
  "frontend/src/components/editor/config-panels/speaker-view-config.tsx",
]
const ASKS = /speakerViewVideoModeLive|speakerViewVideoModeRefusal/

describe("every video-mode surface asks the one predicate (R15)", { timeout: scaledTimeout(30_000) }, () => {
  it.each(VIDEO_ONLY_SURFACES)("%s asks it and never reads SPEAKER_VIEW_PRICED alone", (rel) => {
    const src = readFileSync(join(REPO_ROOT, rel), "utf8")
    expect(src).toMatch(ASKS)
    expect(src).not.toMatch(/\bSPEAKER_VIEW_PRICED\b/)
  })

  it.each(MIXED_SURFACES)("%s asks it on its video path", (rel) => {
    expect(readFileSync(join(REPO_ROOT, rel), "utf8")).toMatch(ASKS)
  })
})

