// An agent's read runs on a real heavy-work thread, which loads the reader only then (its dynamic import): the job
// answers what an agent is told, every address removed, and a file that is not the project's is unreadable.
import { afterEach, describe, expect, it } from "vitest"
import { gzipSync } from "node:zlib"
import { scaledTimeout } from "../../../../../../tools/vitest/ci-limits.mjs"
import { canonicalJson, contentHash } from "../../editor-projects/canonical.js"
import { __heavyJobsStartedForTests, __restartHeavyWorkersForTests, agentReadContent } from "../../editor-projects/heavy.js"

afterEach(async () => {
  await __restartHeavyWorkersForTests()
})

const stored = (value: unknown) => {
  const text = canonicalJson(value)
  return { hash: contentHash(text), gz: gzipSync(Buffer.from(text, "utf8")) }
}

describe("an agent's read on a heavy-work thread", () => {
  it("loads its reader in the worker and answers the content, every address removed", async () => {
    const before = __heavyJobsStartedForTests("agentRead")
    const file = stored({ format: 1, projectJson: { name: "Cut", src: "blob:https://tools.example.com/1" }, media: { m1: { ref: "r", name: "a.mov", type: "video/quicktime", assetUrl: "https://media.example.com/a", assetId: "asset-1" } } })
    const text = await agentReadContent(file.gz, file.hash, { withFile: true, fileMaxBytes: 96 * 1024 })
    expect(JSON.parse(text!.toString("utf8"))).toEqual({
      media: [{ mediaId: "m1", name: "a.mov", type: "video/quicktime", assetId: "asset-1", onOneDeviceOnly: false }],
      file: { name: "Cut", src: null },
      removedAddresses: 1,
    })
    expect(__heavyJobsStartedForTests("agentRead")).toBe(before + 1)
  }, scaledTimeout(30_000))

  it("a file that does not hash to the project's content is unreadable, never other content", async () => {
    const file = stored({ format: 1, projectJson: {}, media: {} })
    expect(await agentReadContent(file.gz, "0".repeat(64), { withFile: false, fileMaxBytes: 96 * 1024 })).toBeNull()
  }, scaledTimeout(30_000))
})
