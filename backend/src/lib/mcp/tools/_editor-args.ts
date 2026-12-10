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

/**
 * The name the edit tools' changes are kept under in the person's history.
 * The ids it names as taken are the editor's own agents'; the server also
 * refuses an id that is one of their names (in any of the editor's languages)
 * or holds the platform's name (`reserved_agent`, its `isReservedAgentId`).
 * `ee/lib/editor-agent/__tests__/builtin-agent-names.test.ts` holds the list
 * of ids to the server's.
 */
export const editorAgentArgs = {
  agent: z
    .string()
    .regex(AGENT_ID_PATTERN)
    .optional()
    .describe(
      "The name your edits are kept under in the person's history: lowercase letters, digits and dashes; " +
        "not an id or name of the editor's own agents (lead, cutter, captions, sound, broll, picture, color, framer, director), nor hold the platform's name. " +
        'Default "agent".',
    ),
}

/** A history label is printable on one line, as the server checks it. */
export const PRINTABLE_LABEL = /^[^\p{C}]+$/u

/** What a history label may hold, as the server checks it beyond printable characters (a media file's name is not a web address there). */
export const LABEL_RULE = 'No web address (word.word reads as one unless a media file name: write "word word").'
