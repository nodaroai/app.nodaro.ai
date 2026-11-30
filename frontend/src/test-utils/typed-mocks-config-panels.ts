/**
 * Typed test doubles for the config-panel tests, beside `typed-mocks.ts`
 * (whose header explains the patterns). Product code is imported as TYPES
 * only, so a test may load this module from `vi.hoisted` too.
 */
import { Children, isValidElement, type ComponentProps, type ReactElement, type ReactNode } from "react"
import type { MockInstance } from "vitest"
import type * as SelectUi from "@/components/ui/select"
import type { OnUpdate } from "@/test-utils/typed-mocks"

// ---------------------------------------------------------------------------
// A Select mocked as a native <select>
// ---------------------------------------------------------------------------

type SelectTriggerProps = ComponentProps<typeof SelectUi.SelectTrigger>
type SelectContentProps = ComponentProps<typeof SelectUi.SelectContent>

/** The `displayName` of an element's component; undefined for a host element or a component without one. */
function displayNameOf(element: ReactElement): string | undefined {
  const { type } = element
  if (typeof type === "string" || !("displayName" in type)) return undefined
  return typeof type.displayName === "string" ? type.displayName : undefined
}

/** What a mocked `Select` found among its children. */
export interface SelectParts {
  /** The truthy children of its `SelectContent`: the items, to render inside a native `<select>`. */
  readonly items: ReactNode[]
  /** The props its `SelectTrigger` was given (its `id`, `aria-label`…), when it has one. */
  readonly trigger: SelectTriggerProps | undefined
}

/**
 * Splits a mocked `Select`'s children into its items and its trigger's props,
 * for a mock that renders the Select as a native `<select>`. The test's own
 * mocked parts carry the display names "SelectContent" and "SelectTrigger":
 *
 *   SelectContent: Object.assign(({ children }: ComponentProps<typeof SelectUi.SelectContent>) => <>{children}</>, { displayName: "SelectContent" }),
 *   Select: ({ children, value, onValueChange }: ComponentProps<typeof SelectUi.Select>) => {
 *     const { items, trigger } = selectParts(children)
 *     return <select id={trigger?.id} value={value ?? ""} onChange={(e) => onValueChange?.(e.target.value)}>{items}</select>
 *   },
 *
 * It runs when the Select renders, never while the mock factory runs, so a
 * normal static import of this module is enough.
 */
export function selectParts(children: ReactNode): SelectParts {
  const items: ReactNode[] = []
  let trigger: SelectTriggerProps | undefined
  Children.forEach(children, (child) => {
    if (!isValidElement<SelectContentProps & SelectTriggerProps>(child)) return
    const name = displayNameOf(child)
    if (name === "SelectContent") {
      Children.forEach(child.props.children, (item) => {
        if (item) items.push(item)
      })
    }
    if (name === "SelectTrigger") trigger = child.props
  })
  return { items, trigger }
}

// ---------------------------------------------------------------------------
// What a panel wrote
// ---------------------------------------------------------------------------

function isList(value: unknown): value is readonly unknown[] {
  return Array.isArray(value)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null
}

/**
 * The list a config panel's FIRST update wrote under `key` (its shots, say),
 * each item read as a plain object. Throws when that update wrote no list of
 * objects there, so a test reads the items without casting `onUpdate`'s
 * untyped record.
 */
export function listWritten(onUpdate: MockInstance<OnUpdate>, key: string): readonly Record<string, unknown>[] {
  const [update] = onUpdate.mock.calls[0]
  const list = update[key]
  if (!isList(list) || !list.every(isRecord)) throw new Error(`the first update wrote no list of objects under "${key}"`)
  return list
}
