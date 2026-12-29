/** Who an Instagram post invites to share it: the one rule the editor, the calendar and the publish routes read. */

/** Instagram's own limit for one post. */
export const INSTAGRAM_MAX_COLLABORATORS = 3

const USERNAME = /^[a-z0-9._]{1,30}$/

/** `@Name ` as Instagram knows it (`name`), or null when it cannot be a username. */
export function instagramUsername(raw: unknown): string | null {
  if (typeof raw !== "string") return null
  const name = raw.trim().replace(/^@/, "").toLowerCase()
  return USERNAME.test(name) ? name : null
}

/** The usernames in `raw`, each once, up to Instagram's limit. */
export function instagramCollaborators(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  const names = (raw as unknown[]).map(instagramUsername).filter((name): name is string => name !== null)
  return [...new Set(names)].slice(0, INSTAGRAM_MAX_COLLABORATORS)
}
