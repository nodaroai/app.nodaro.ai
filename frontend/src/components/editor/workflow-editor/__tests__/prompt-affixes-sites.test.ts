// @vitest-environment node
/**
 * Source-level guard for the frontend executor's Category-B prompt-read sites
 * (spec §5.2). `executeNode` is a 8k-line dispatcher that calls live APIs, so the
 * per-type marker test lives on the backend (`prompt-affixes-totality.test.ts`);
 * here we assert each bespoke `if (runType === "<type>")` block wraps its
 * prompt with `applyPromptAffixes(` so a new/edited site can't silently drop it.
 */
import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"

const SRC = readFileSync(join(__dirname, "..", "execute-node.ts"), "utf8")

/** Category B on the frontend (Category A goes through promptOf / assembleVideoPrompt / computeLlmChatFields / computeScriptTopic). */
const CATEGORY_B = [
  "generate-mask", "voice-remix", "voice-design", "forced-alignment", "video-analysis",
  "suno-generate", "suno-cover", "suno-extend", "suno-lyrics", "suno-style-boost", "suno-upload-extend",
  "image-to-text", "lip-sync", "motion-transfer", "video-sfx", "video-mask", "3d-title", "motion-graphics", "image-critic",
]

/** Bespoke blocks whose shared composer applies the affixes itself — the one
 *  both engines call, so the block names it instead of `applyPromptAffixes(`. */
const SHARED_COMPOSER: Readonly<Record<string, string>> = {
  "generate-script": "computeScriptTopic(",
  // The Modify Image request's shared assembly (exported by execute-node.ts),
  // which the canvas count of the images that run sends reads too.
  "modify-image": "assembleModifyImagePrompt(",
}

/** Shared composers defined in execute-node.ts itself: their own body must
 *  apply the affixes, or the run block's call to them proves nothing. */
const COMPOSER_DEFINED_HERE = ["assembleModifyImagePrompt"] as const

/** A top-level function's body: from its `export function` line to the
 *  closing brace at the start of a line. */
function functionBody(name: string): string {
  const start = SRC.indexOf(`export function ${name}(`)
  expect(start, `no export function ${name} in execute-node.ts`).toBeGreaterThan(-1)
  const end = SRC.indexOf("\n}\n", start)
  expect(end, `no end of ${name}`).toBeGreaterThan(start)
  return SRC.slice(start, end)
}

function blockFor(type: string): string {
  const start = SRC.indexOf(`if (runType === "${type}")`)
  expect(start, `no dispatch block for ${type}`).toBeGreaterThan(-1)
  const next = SRC.indexOf("\n  if (runType === \"", start + 1)
  return SRC.slice(start, next === -1 ? undefined : next)
}

describe("execute-node Category-B sites wrap the prompt with applyPromptAffixes", () => {
  for (const type of CATEGORY_B) {
    it(type, () => expect(blockFor(type)).toContain("applyPromptAffixes("))
  }
  for (const [type, composer] of Object.entries(SHARED_COMPOSER)) {
    it(`${type} (through ${composer.slice(0, -1)})`, () => expect(blockFor(type)).toContain(composer))
  }
  for (const name of COMPOSER_DEFINED_HERE) {
    it(`${name} applies the affixes itself`, () => expect(functionBody(name)).toContain("applyPromptAffixes("))
  }
})
