// @test-watches backend/src/**/*.ts
import { readdirSync, readFileSync } from "node:fs"
import { join, relative } from "node:path"
import { describe, expect, it } from "vitest"

/**
 * WHERE VIDEO REMAKE OFFERS ITS ENGINES is read in one place
 * (lib/cast-swap-engines.ts `offeredVideoRemakeEngines` /
 * `offeredVideoRemakeChoices` / `videoRemakeOfferedIn`): an engine or choice
 * whose rule is `listed` (Nodaro Wave, Nodaro Wave Prime,
 * lib/video-remake-offer.ts) is offered only where the deployment lists this
 * environment. A file that walks the full engine or choice lists to decide what
 * a user is offered would offer Wave everywhere.
 *
 * So every backend source file that names one of the lists is held here, with
 * the reason it may: it goes through the offer reader; it is a settings or
 * admin surface that must show every engine (a page that hid an engine would
 * erase its saved entry); it reads an id's identity, not what is offered; or
 * it only names it in a type or a comment. A new file fails until it states its
 * reason. The `video_remake_offer` row itself is read only by the reader (and
 * written only by its admin route).
 */
// VIDEO_REMAKE_ENGINE_CHOICES (lib/video-remake-delivered-resolution.ts) is the engines and the choices in one list.
const LISTS = /\b(NODARO_MOTION_ENGINES|CAST_SWAP_ENGINES|VIDEO_REMAKE_CHOICES|VIDEO_REMAKE_CHOICE_IDS|CAST_SWAP_ENGINE_IDS_ACCEPTED|VIDEO_REMAKE_ENGINE_CHOICES)\b/

const OFFER = "goes through the offer reader"
const SETTINGS = "a settings or admin surface: every engine, offered here or not (hiding one would erase its saved entry)"
const IDENTITY = "reads an id's identity, not what is offered"
const NAMED_ONLY = "names a list in a type or a comment only"

const ALLOWED: Readonly<Record<string, string>> = {
  // The reader, and the rules it reads.
  "lib/cast-swap-engines.ts": "THE offer reader",
  "lib/video-remake-offer.ts": "the offer rule record, typed over every engine and choice id",
  "lib/video-remake-tools-shown.ts": "what Tools shows of what the reader answers; never decides what is offered",
  // Surfaces that offer: each through the reader.
  "ee/routes/cast-swap-style-choice.ts": `${OFFER}: every map of the answer, and its choices, hold only what is offered here`,
  "lib/mcp/tools/cast-swap.ts": `${OFFER}: the argument takes every id (the generated docs are built without an engine package); the texts name, and the call admits, only what is offered`,
  "lib/mcp/tools/verbs-video.ts": `${OFFER}: modify_video lists the engines offered; a named public id is quoted through video_remake, which refuses one not offered`,
  "lib/mcp/video-remake-sizes.ts": `${OFFER}: the texts name only the offered engines' sizes; unresolved, only the ids whose rule is declared`,
  "lib/video-remake-defaults.ts": `${SETTINGS} (the stored row and its admin view); the answer's defaults are cut to the offered engines by the caller`,
  "lib/video-remake-form-start.ts": `${SETTINGS}. Validates the saved selection. The style-choice route returns it only for an engine in this environment's offer.`,
  "lib/video-remake-flash.ts": "builds the Flash map for every engine; the style-choice answer keeps only the offered engines",
  "lib/video-remake-delivered-resolution.ts": "builds the sizes of every engine choice; the style-choice answer and the MCP texts keep only the offered ones",
  "lib/video-remake-quality.ts": "builds the qualities of every engine choice; the style-choice answer keeps only the offered ones",
  "lib/video-remake-engine-quote.ts": `${IDENTITY}: whether a video-to-video provider is an engine's public id or a choice id; the route asks the offer reader (videoRemakeIdOfferedHere) before it quotes one`,
  // Settings modules and their admin routes: every engine.
  "lib/nodaro-motion-engine-keys.ts": SETTINGS,
  "lib/nodaro-motion-face-grow-setting.ts": SETTINGS,
  "lib/nodaro-motion-flash-offer.ts": SETTINGS,
  "lib/nodaro-motion-no-person.ts": SETTINGS,
  "lib/nodaro-motion-precise-art-style.ts": SETTINGS,
  "lib/nodaro-motion-prompt-wording.ts": SETTINGS,
  "lib/nodaro-motion-shot-lock.ts": SETTINGS,
  "lib/nodaro-motion-style-only.ts": SETTINGS,
  "lib/nodaro-motion-style.ts": SETTINGS,
  "ee/lib/nodaro-motion-previz-prompt-parts-gate.ts": SETTINGS,
  "ee/routes/admin-nodaro-motion.ts": SETTINGS,
  "ee/routes/admin-nodaro-motion-defaults.ts": SETTINGS,
  "ee/routes/admin-nodaro-motion-face-grow.ts": SETTINGS,
  "ee/routes/admin-nodaro-motion-flash-offer.ts": SETTINGS,
  "ee/routes/admin-nodaro-motion-motion.ts": SETTINGS,
  "ee/routes/admin-nodaro-motion-no-person.ts": SETTINGS,
  "ee/routes/admin-nodaro-motion-precise-art-style.ts": SETTINGS,
  "ee/routes/admin-nodaro-motion-prompt-parts.ts": SETTINGS,
  "ee/routes/admin-nodaro-motion-prompt-wording.ts": SETTINGS,
  "ee/routes/admin-nodaro-motion-shot-lock.ts": SETTINGS,
  "ee/routes/admin-nodaro-motion-steps.ts": SETTINGS,
  "ee/routes/admin-nodaro-motion-style-only.ts": SETTINGS,
  "ee/routes/admin-nodaro-motion-style.ts": SETTINGS,
  // Trends: a trend names its engine when it is written (admin), and is checked against the package that runs it.
  "ee/lib/trends/schemas.ts": `${SETTINGS}: a trend's engine, as an admin writes it`,
  "ee/lib/trends/publish-check.ts": `${IDENTITY}: whether an id a trend needs is an engine, then whether the package runs it`,
  "lib/private-plugins/types.ts": NAMED_ONLY,
}

/** The only files that name the `video_remake_offer` row, each with its reason. */
const OFFER_ROW: Readonly<Record<string, string>> = {
  "lib/video-remake-offer.ts": "the row's key, shape and parser",
  "lib/app-settings.ts": "reads the row into the settings, parsed",
  "lib/cast-swap-engines.ts": "THE offer reader: the one place the parsed row is read",
  "ee/routes/admin-video-remake-offer.ts": "the admin route that shows and writes the row",
  "ee/routes/admin-settings.ts": "keeps the generic settings PUT off the row (its own route writes it)",
  "ee/routes/cast-swap-style-choice.ts": NAMED_ONLY,
}

const SRC = join(__dirname, "..", "..")

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return entry.name === "__tests__" || entry.name === "_generated" ? [] : sources(path)
    return entry.name.endsWith(".ts") && !entry.name.endsWith(".test.ts") && !entry.name.endsWith(".d.ts") ? [relative(SRC, path)] : []
  })
}

const files = sources(SRC)
const text = (f: string) => readFileSync(join(SRC, f), "utf8")

describe("Video Remake's engine and choice lists", () => {
  it("are named only by a file that states why it may (a new one fails until it does)", () => {
    expect(files.filter((f) => !ALLOWED[f] && LISTS.test(text(f)))).toEqual([])
  })

  it("every allowance still names a file that names a list (held both ways)", () => {
    for (const f of Object.keys(ALLOWED)) expect(text(f), f).toMatch(LISTS)
  })
})

describe("the video_remake_offer row", () => {
  const ROW = /\bvideo_remake_offer\b|\bVIDEO_REMAKE_OFFER_KEY\b/

  it("is named only by its reader, its parser and its admin route", () => {
    expect(files.filter((f) => !OFFER_ROW[f] && ROW.test(text(f)))).toEqual([])
  })

  it("is read from the settings in one place only: the offer reader (app-settings.ts fills it)", () => {
    const touches = files.filter((f) => /\.video_remake_offer\b/.test(text(f)))
    expect(touches.sort()).toEqual(["lib/app-settings.ts", "lib/cast-swap-engines.ts"])
  })

  it("every allowance still names it (held both ways)", () => {
    for (const f of Object.keys(OFFER_ROW)) expect(text(f), f).toMatch(ROW)
  })
})
