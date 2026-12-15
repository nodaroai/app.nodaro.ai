// @test-watches docs/api-integration.md docs/mcp/tools.md
/**
 * The public docs list, by hand, the media file extensions a text an agent
 * sends may name (docs/api-integration.md, editor agent sessions, "Text the
 * person is shown"), and the tags a built-in agent's name may not be set
 * beside ("Declaring a crew"), and the MCP docs list the reasons an added
 * file failed (docs/mcp/tools.md, `get_editor_session`). The lists the server
 * holds are `MEDIA_FILE_EXTENSIONS` (`shown-text.ts`), `EXTRA_WORD_TAGS`
 * (`builtin-agent-names.ts`) and `MEDIA_ADD_REASONS` (`media-adds-shown.ts`):
 * this holds the docs' lists equal to them, in their order, so neither
 * changes alone.
 */
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"
import { EXTRA_WORD_TAGS } from "../builtin-agent-names.js"
import { MEDIA_ADD_REASONS } from "../media-adds-shown.js"
import { MEDIA_FILE_EXTENSIONS } from "../shown-text.js"

const API_INTEGRATION = fileURLToPath(new URL("../../../../../../docs/api-integration.md", import.meta.url))
const MCP_TOOLS = fileURLToPath(new URL("../../../../../../docs/mcp/tools.md", import.meta.url))

/** The sentence that lists them: from "whose last extension is one of" to "(any case)". */
const LIST_SENTENCE = /whose last extension is one of([\s\S]*?)\(any case\)/
/** The sentence that lists the tags: from "a tag is one of" to "(compared folded)". */
const TAGS_SENTENCE = /a tag is one of([\s\S]*?)\(compared folded\)/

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

describe("the docs' list of tags beside a built-in agent's name", () => {
  it("is the server's, in its order", () => {
    const sentence = TAGS_SENTENCE.exec(readFileSync(API_INTEGRATION, "utf8"))?.[1]
    expect(sentence, "docs/api-integration.md no longer has the tags sentence").toBeDefined()
    const listed = [...sentence!.matchAll(/`([^`]+)`/g)].map((m) => m[1])
    expect(listed.length).toBeGreaterThan(20)
    expect(listed).toEqual([...EXTRA_WORD_TAGS])
  })
})

describe("the MCP docs' list of the reasons an added file failed", () => {
  it("is the server's, in its order", () => {
    const sentence = /A reason is one of([\s\S]*?)\(any other the tab sends reads `failed`\)/.exec(readFileSync(MCP_TOOLS, "utf8"))?.[1]
    expect(sentence, "docs/mcp/tools.md no longer has the media add reasons sentence").toBeDefined()
    expect([...sentence!.matchAll(/`([^`]+)`/g)].map((m) => m[1])).toEqual([...MEDIA_ADD_REASONS])
  })
})
