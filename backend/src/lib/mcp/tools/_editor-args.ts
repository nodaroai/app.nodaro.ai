/**
 * Schema fragments the editor-session tools share. Each is spread into a
 * tool's `inputSchema` (`...editorSessionArgs`), never used as a key's value,
 * so the schema walk (`tool-schema-walk.test.ts`, SCHEMA_FRAGMENTS) still sees
 * every key and checks that its handler reads it.
 */
import { z } from "zod"
import { AGENT_ID_PATTERN, SESSION_ID_PATTERN } from "../editor-session-limits.js"

/** The session every in-session tool acts in: always named, never inferred. */
export const editorSessionArgs = {
  session_id: z.string().regex(SESSION_ID_PATTERN).describe("The session_id open_editor_session returned."),
}

/** The name the edit tools' changes are kept under in the person's history. */
export const editorAgentArgs = {
  agent: z
    .string()
    .regex(AGENT_ID_PATTERN)
    .optional()
    .describe('The name your edits are kept under in the person\'s history: lowercase letters, digits and dashes. Default "agent".'),
}

/** A history label is printable on one line, as the server checks it. */
export const PRINTABLE_LABEL = /^[^\p{C}]+$/u
