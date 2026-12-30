/** Derive the target (input) handle ID for a loop column from its base handleId. A module of its own: `types/nodes.ts` loads the app's language. */
export function loopColInputHandle(handleId: string): string {
  return `${handleId}_in`
}
