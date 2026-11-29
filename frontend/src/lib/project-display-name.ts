import type { LocaleId } from "@nodaro/shared/i18n"
import { translate } from "@/lib/i18n"
import { useLocaleStore } from "@/lib/locale-store"
import { useCallback } from "react"

/** The name migration 119 gives every user's default project. */
export const DEFAULT_PROJECT_NAME = "My Recent Flows"

/**
 * A project's name for display. "My Recent Flows" is CREATED by the app, not
 * typed by the user: migration 119 seeds it on every user's default project,
 * and the dashboard's older quick-create and its client fallback made a regular
 * project under the same name. It is chrome, so wherever a project still
 * carries it, it reads in the user's language — the default project and a
 * regular one alike, so one account never shows the same name in two
 * languages. A project the user has RENAMED shows verbatim.
 *
 * `isDefault` is accepted so callers can pass a project as they hold it, but
 * the name alone decides: the workflow lists know the project's name and
 * whether it is the default, and nothing else about it.
 */
export function projectDisplayName(project: { readonly name: string; readonly isDefault?: boolean }, locale: LocaleId): string {
  if (project.name === DEFAULT_PROJECT_NAME) return translate(locale, "projects.defaultName")
  return project.name
}

/** The description migration 119 gives every user's default project. */
export const DEFAULT_PROJECT_DESCRIPTION = "Auto-created workspace for new workflows"

/** Same rule for the seeded DESCRIPTION: chrome while it still equals the seed. */
export function projectDisplayDescription(project: { readonly description: string; readonly isDefault?: boolean }, locale: LocaleId): string {
  if (project.description === DEFAULT_PROJECT_DESCRIPTION) return translate(locale, "projects.defaultDescription")
  return project.description
}

/** id → display name, for joins that render a project name by id (workflow search). */
export function projectNameMap(projects: ReadonlyArray<{ readonly id: string; readonly name: string; readonly isDefault?: boolean }>, locale: LocaleId): Map<string, string> {
  return new Map(projects.map((p) => [p.id, projectDisplayName(p, locale)]))
}

/** Hook: the display-name helper bound to the live locale. */
export function useProjectDisplayName(): (project: { readonly name: string; readonly isDefault?: boolean }) => string {
  const locale = useLocaleStore((s) => s.locale)
  return useCallback((project) => projectDisplayName(project, locale), [locale])
}

/** Hook: the display-description helper bound to the live locale. */
export function useProjectDisplayDescription(): (project: { readonly description: string; readonly isDefault?: boolean }) => string {
  const locale = useLocaleStore((s) => s.locale)
  return useCallback((project) => projectDisplayDescription(project, locale), [locale])
}
