/**
 * An editor-project refusal: a status and the code the editor reads
 * (`{ error: "<code>" }`), and for a few codes a `message` of fixed words that
 * names where in the request the problem is (never a value the caller sent).
 * Pure, with no imports, so the heavy-work thread (`heavy-worker.ts`) throws
 * the same refusals the routes answer; the codes and their meanings are listed
 * in `errors.ts`.
 */
export class EditorProjectRefusal extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    /** Answered as `message` beside the code: fixed words and a path, never a value from the request. */
    readonly detail?: string,
  ) {
    super(code)
    this.name = "EditorProjectRefusal"
  }
}

export const refuse = (status: number, code: string, detail?: string): EditorProjectRefusal => new EditorProjectRefusal(status, code, detail)
