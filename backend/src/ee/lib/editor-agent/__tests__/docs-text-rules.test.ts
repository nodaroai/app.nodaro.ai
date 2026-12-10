// @test-watches docs/api-integration.md
/**
 * The public docs list, by hand, the media file extensions a text an agent
 * sends may name (docs/api-integration.md, editor agent sessions, "Text the
 * person is shown"). The list the server lets through is `MEDIA_FILE_EXTENSIONS`
 * (`shown-text.ts`): this holds the docs' list equal to it, in its order, so
 * neither changes alone.
 */
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"
import { MEDIA_FILE_EXTENSIONS } from "../shown-text.js"

const API_INTEGRATION = fileURLToPath(new URL("../../../../../../docs/api-integration.md", import.meta.url))

/** The sentence that lists them: from "whose last extension is one of" to "(any case)". */
const LIST_SENTENCE = /whose last extension is one of([\s\S]*?)\(any case\)/

describe("the docs' list of media file extensions", () => {
  it("is the server's, in its order", () => {
    const sentence = LIST_SENTENCE.exec(readFileSync(API_INTEGRATION, "utf8"))?.[1]
    // Anti-vacuity: the sentence is there, and lists something.
    expect(sentence, "docs/api-integration.md no longer has the media file extensions sentence").toBeDefined()
    const listed = [...sentence!.matchAll(/`([^`]+)`/g)].map((m) => m[1])
    expect(listed.length).toBeGreaterThan(10)
    expect(listed).toEqual([...MEDIA_FILE_EXTENSIONS])
  })
})
