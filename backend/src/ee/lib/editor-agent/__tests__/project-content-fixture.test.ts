// @test-watches backend/src/ee/lib/editor-agent/__tests__/fixtures/realistic-project.json
// A realistic saved project (the editor's own file shape: tracks, clips, text overlays with ordinary sentences,
// effects with keyframes, transitions, fonts, colours, markers, media references; invented content, placeholder
// addresses): what an agent is told of it withholds every address and digest, and only the ordinary text the
// allowlist leaves withheld on purpose.
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"
import { AGENT_FILE_MAX_BYTES, AGENT_READ_BUDGET_FACTOR, agentProjectContent, withoutAddresses } from "../project-content.js"

const FIXTURE = fileURLToPath(new URL("./fixtures/realistic-project.json", import.meta.url))
const envelope = JSON.parse(readFileSync(FIXTURE, "utf8")) as { projectJson: unknown; media: Record<string, unknown> }

/** Every string of `input` whose place in `output` is null or gone: what was withheld, by path. */
function withheld(input: unknown, output: unknown, path = "file"): string[] {
  if (typeof input === "string") return output === null ? [path] : []
  if (Array.isArray(input)) return input.flatMap((v, i) => withheld(v, (output as unknown[])[i], `${path}[${i}]`))
  if (input && typeof input === "object") {
    return Object.entries(input).flatMap(([k, v]) => (output && typeof output === "object" && Object.hasOwn(output, k) ? withheld(v, (output as Record<string, unknown>)[k], `${path}.${k}`) : [`KEY ${path}.${k}`]))
  }
  return []
}

describe("a realistic project", () => {
  const content = agentProjectContent(envelope, { withFile: true, fileMaxBytes: AGENT_FILE_MAX_BYTES })

  it("withholds every address and digest, and of ordinary text only what is left withheld on purpose", () => {
    expect(content.fileTooLarge).toBeUndefined()
    const lost = withheld(envelope.projectJson, content.file)
    expect(lost).toEqual([
      "file.project.thumbnail",
      "file.project.timeline.items[0].src",
      "file.project.timeline.items[0].thumbnailUrl",
      "file.project.timeline.items[1].src",
      "file.project.timeline.items[1].thumbnailUrl",
      "file.project.timeline.items[2].src",
      "file.project.timeline.items[3].src",
      // Left withheld on purpose: a bare word/word is a two-part path's shape, two slashes in one text are past what
      // a phrase is allowed, a word, a colon and a word is a custom scheme's shape, and a dotted word a host's.
      "file.project.timeline.items[14].label",
      "file.project.timeline.items[14].text",
      "file.project.timeline.items[15].text",
      "file.project.timeline.items[16].text",
      "file.project.timeline.items[20].src",
      "file.mediaReferences[0].contentHash",
      "file.mediaReferences[1].contentHash",
      "file.mediaReferences[2].contentHash",
      "file.mediaReferences[3].contentHash",
      "file.mediaReferences[4].contentHash",
      "file.mediaReferences[5].contentHash",
      "file.checksum",
    ])
    expect(content.removedAddresses).toBe(lost.length)
  })

  it("keeps the ordinary text, the editor's own names and every key", () => {
    const text = JSON.stringify(content.file)
    for (const kept of ["text.text", "shape.fillColor", "Kodak 2383 (D65).cube", "Dana Levi, Head of Product", "Recorded on 12/13/2026 at 10:30", "First line.\\nSecond line", "avc1.640028", "project:", "effect:gpu-temperature:"]) {
      expect(text, kept).toContain(kept)
    }
    expect(text).not.toMatch(/https?:|blob:|data:|example\.com|[0-9a-f]{32}/i)
  })

  it("reads well within the walk's read budget", () => {
    // The whole file is read: the copy's size is what it keeps, its read budget four times the cap.
    const stripped = withoutAddresses(envelope.projectJson, { maxBytes: AGENT_FILE_MAX_BYTES, readBudget: AGENT_FILE_MAX_BYTES * AGENT_READ_BUDGET_FACTOR })
    expect("bytes" in stripped && stripped.bytes).toBeLessThan(AGENT_FILE_MAX_BYTES / 4)
  })
})
