/**
 * The MCP editor tools (core) restate the scopes, ids and limits of the editor
 * session routes, because core may not import this folder. Each restated value
 * must equal the one the server enforces, and both scopes must be real OAuth
 * scopes a connection can be granted.
 */
import { describe, expect, it } from "vitest"
import { OAUTH_SCOPES } from "@nodaro/shared/apps"
import * as core from "../../../../lib/mcp/editor-session-limits.js"
import * as crew from "../crew.js"
import * as ee from "../keys.js"
import * as show from "../show.js"

describe("the MCP editor tools' limits are the server's", () => {
  it("names the same scopes, and both are OAuth scopes", () => {
    expect(core.EDITOR_READ_SCOPE).toBe(ee.EDITOR_READ_SCOPE)
    expect(core.EDITOR_WRITE_SCOPE).toBe(ee.EDITOR_WRITE_SCOPE)
    expect(OAUTH_SCOPES as readonly string[]).toContain(ee.EDITOR_READ_SCOPE)
    expect(OAUTH_SCOPES as readonly string[]).toContain(ee.EDITOR_WRITE_SCOPE)
  })

  it("checks ids with the server's patterns", () => {
    expect(core.SESSION_ID_PATTERN.source).toBe(ee.SESSION_ID_PATTERN.source)
    expect(core.BATCH_ID_PATTERN.source).toBe(ee.BATCH_ID_PATTERN.source)
    expect(core.PROJECT_REF_PATTERN.source).toBe(ee.PROJECT_REF_PATTERN.source)
    expect(core.AGENT_ID_PATTERN.source).toBe(ee.AGENT_ID_PATTERN.source)
    for (const pair of [
      [core.SESSION_ID_PATTERN, ee.SESSION_ID_PATTERN],
      [core.BATCH_ID_PATTERN, ee.BATCH_ID_PATTERN],
      [core.PROJECT_REF_PATTERN, ee.PROJECT_REF_PATTERN],
      [core.AGENT_ID_PATTERN, ee.AGENT_ID_PATTERN],
    ] as const) {
      expect(pair[0].flags).toBe(pair[1].flags)
    }
  })

  it("states the server's limits", () => {
    expect(core.LABEL_MAX).toBe(ee.LABEL_MAX)
    expect(core.MAX_OPS).toBe(ee.MAX_OPS)
    expect(core.MAX_ADD_ITEMS).toBe(ee.MAX_ADD_ITEMS)
    expect(core.MAX_FRAMES).toBe(ee.MAX_FRAMES)
    expect([...core.FRAME_WIDTHS]).toEqual([...ee.FRAME_WIDTHS])
    expect(core.FRAME_BUDGET_PER_HOUR).toBe(ee.FRAME_BUDGET_PER_HOUR)
    expect(core.FRAMES_COMMANDS_PER_MINUTE).toBe(ee.FRAMES_COMMANDS_PER_MINUTE)
    expect(core.LINK_TTL_S).toBe(ee.LINK_TTL_S)
    expect(core.SESSION_MAX_S).toBe(ee.SESSION_MAX_S)
  })

  it("states the crew's and the show's limits and shapes as the server checks them", () => {
    expect(core.CREW_MAX).toBe(crew.CREW_MAX)
    expect(core.CREW_NAME_MAX).toBe(crew.CREW_NAME_MAX)
    expect(core.CREW_ROLE_MAX).toBe(crew.CREW_ROLE_MAX)
    expect([...core.CREW_HOMES]).toEqual([...crew.CREW_HOMES])
    expect(core.CREW_WRITES_PER_MINUTE).toBe(ee.CREW_WRITES_PER_MINUTE)
    expect(core.SHOWS_PER_MINUTE).toBe(ee.SHOWS_PER_MINUTE)
    expect(core.SHOW_DRAW_MAX_MS).toBe(ee.SHOW_DRAW_MAX_MS)
    expect([...core.SHOW_MOODS]).toEqual([...show.SHOW_MOODS])
    expect(core.SHOW_NOTE_MAX).toBe(show.SHOW_NOTE_MAX)
    expect(core.SHOW_SAY_MAX).toBe(show.SHOW_SAY_MAX)
    expect(core.SHOW_HIGHLIGHTS_MAX).toBe(show.SHOW_HIGHLIGHTS_MAX)
    expect(core.SHOW_TYPED_MAX).toBe(show.SHOW_TYPED_MAX)
    expect(core.SHOW_GESTURE_LABEL_MAX).toBe(show.SHOW_GESTURE_LABEL_MAX)
    expect(core.SHOW_LASSO_POINTS_MAX).toBe(show.SHOW_LASSO_POINTS_MAX)
    for (const [mine, theirs] of [
      [core.CREW_COLOR_PATTERN, crew.CREW_COLOR_PATTERN],
      [core.SHOW_TARGET_PATTERN, show.SHOW_TARGET_PATTERN],
      [core.EDITOR_ID_PATTERN, show.EDITOR_ID_PATTERN],
    ] as const) {
      expect(mine.source).toBe(theirs.source)
      expect(mine.flags).toBe(theirs.flags)
    }
  })
})
