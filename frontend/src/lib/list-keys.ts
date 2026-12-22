/**
 * Keys for the items of a list that has none of its own (a loop's rows, a
 * Kling node's elements), kept in memory only — nothing is added to the saved
 * data. An item keeps its key while it stays in the list, wherever it moves,
 * and while it is edited where it is; a removed item's key is gone for good.
 *
 * An item is told by its object: an edit of a list keeps, as they are, the
 * items it does not touch. Each look at the list (`listKeys`) is compared with
 * the one before it:
 *  - an item found once in the list before keeps its key (kept, or moved);
 *  - when the list kept its length, an item new at a position whose previous
 *    item is gone takes that item's key (the item was edited in place);
 *  - when the length changed, an item new at a position whose previous item is
 *    gone takes that item's key only when every item before it is unchanged
 *    and every item after the old one follows, unchanged and in order, at the
 *    end of the list: the item was edited where it is while items were put in
 *    right after it (a pasted text split into new rows below its row);
 *  - any other item is new and gets a new key.
 * The same-length rule tells an edit by position: an item replaced by another
 * object at the same place (not an edit of it) is taken for an edit of it.
 * Changes are best seen one at a time (every store change, every render);
 * two seen as one (an edit and a removal together) end the edited item's key
 * at worst — the safe side: a result for it is dropped, never written into
 * another item.
 *
 * Limit: the same-length rule tells an item by its place. A list whose
 * length stays while one item is swapped for a different one at the same
 * place (not an edit of it) gives the new item the old one's key, so an
 * upload waiting for the old item lands in the new one.
 *
 * A list's keys are kept until {@link forgetList}: the node lists of a
 * workflow are forgotten when their node goes or another workflow is opened
 * (`upload-target`).
 */

interface Snapshot {
  items: readonly unknown[]
  keys: readonly string[]
}

const lists = new Map<string, Snapshot>()
let nextKey = 1

const newKey = (): string => `k${nextKey++}`

function reconcile(previous: Snapshot | undefined, items: readonly unknown[]): readonly string[] {
  if (!previous) return items.map(newKey)
  const before = previous.items
  const count = new Map<unknown, number>()
  for (const item of before) count.set(item, (count.get(item) ?? 0) + 1)
  const present = new Set(items)
  const used = new Set<string>()
  const keys: (string | undefined)[] = items.map((item, j) => {
    const seen = count.get(item) ?? 0
    // The same object at several places (one constant shared by every empty row) is told by its place only.
    const i = seen === 1 ? before.indexOf(item) : seen > 1 && before[j] === item ? j : -1
    if (i < 0) return undefined
    const key = previous.keys[i]!
    if (used.has(key)) return undefined
    used.add(key)
    return key
  })
  const sameLength = items.length === before.length
  const editedInPlace = (j: number): boolean => {
    if (j >= before.length || present.has(before[j])) return false
    if (sameLength) return true
    for (let i = 0; i < j; i++) if (items[i] !== before[i]) return false
    const after = before.length - j - 1
    if (items.length - after <= j) return false
    for (let k = 1; k <= after; k++) if (items[items.length - k] !== before[before.length - k]) return false
    return true
  }
  return keys.map((key, j) => {
    if (key !== undefined) return key
    const replaced = editedInPlace(j) ? previous.keys[j] : undefined
    if (replaced !== undefined && !used.has(replaced)) {
      used.add(replaced)
      return replaced
    }
    return newKey()
  })
}

/** The keys of `items`, the list known as `listId`, position by position. */
export function listKeys(listId: string, items: readonly unknown[]): readonly string[] {
  const previous = lists.get(listId)
  if (previous && previous.items === items) return previous.keys
  const keys = reconcile(previous, items)
  lists.set(listId, { items, keys })
  return keys
}

/** Where the item keyed `key` is in `items` now, or -1 when it is gone. */
export function indexOfKey(listId: string, items: readonly unknown[], key: string): number {
  return listKeys(listId, items).indexOf(key)
}

/** Forgets the list known as `listId`: its items all get new keys if it is looked at again. */
export function forgetList(listId: string): void {
  lists.delete(listId)
}

/** How many lists are known (tests). */
export function knownListCount(): number {
  return lists.size
}

/** Forgets every list (tests). */
export function resetListKeys(): void {
  lists.clear()
  nextKey = 1
}
