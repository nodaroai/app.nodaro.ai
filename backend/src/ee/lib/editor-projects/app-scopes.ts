import { requireAllAppScopes } from "../../../lib/scope-prehandler.js"
import { EDITOR_READ_SCOPE, EDITOR_WRITE_SCOPE } from "../editor-agent/keys.js"

/**
 * What a connected app (an OAuth app token) needs to reach the editor-project
 * routes (decided 2026-12-13): the editor scopes, which a person grants only
 * by their own click on the consent screen (`CONSENT_ONLY_SCOPES`), never the
 * library ones (`assets:*`), which a client gets without that click.
 *
 * Reading a project (every `GET`, and the `HEAD` the framework adds for it)
 * needs `editor:read`. Every other route changes the project or its claim and
 * needs `editor:write` with `editor:read`, the pair the MCP editor tools ask
 * for an edit (`EDITOR_EDIT_GATE`). A refusal is the API's `403
 * insufficient_scope`, naming the first scope missing.
 *
 * Only app tokens are checked: a person's own session and their personal API
 * key are not scope-checked, and the MCP server's internal hop carries no app
 * token. Every route registers exactly one of these two (by identity), which
 * `__tests__/editor-projects-app-scopes.test.ts` holds for every route under
 * `/v1/editor-projects`.
 */
export const editorProjectReadScope = requireAllAppScopes([EDITOR_READ_SCOPE])
export const editorProjectWriteScope = requireAllAppScopes([EDITOR_READ_SCOPE, EDITOR_WRITE_SCOPE])
