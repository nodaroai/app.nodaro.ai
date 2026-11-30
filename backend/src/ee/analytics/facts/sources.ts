import { supabase } from "../../../lib/supabase.js"
import { touchKey, touchOf, type TouchFacts } from "../../journey/touch-source.js"

/**
 * Where each account first came from, as the admin's Users and Funnel pages
 * name it: the same facts (`journey_user_first_touch`, migration 797) and the
 * same key (journey/touch-source.ts), so a source's value here and its count
 * there are of the same people. How it may be told is tag-words.ts's to say.
 */

const MAX_IDS = 200

interface FirstTouchRow extends TouchFacts {
  readonly id: string
}

export type ReadFirstTouches = (ids: readonly string[]) => Promise<readonly FirstTouchRow[]>

const readFirstTouches: ReadFirstTouches = async (ids) => {
  const { data, error } = await supabase.rpc("journey_user_first_touch", { p_user_ids: [...ids] })
  if (error) throw new Error(`[analytics] where accounts came from could not be read: ${error.message}`)
  return (data ?? []) as readonly FirstTouchRow[]
}

/** The source key of each account. */
export async function firstTouchKeys(ids: readonly string[], read: ReadFirstTouches = readFirstTouches): Promise<ReadonlyMap<string, string>> {
  const out = new Map<string, string>()
  for (let i = 0; i < ids.length; i += MAX_IDS) {
    for (const row of await read(ids.slice(i, i + MAX_IDS))) out.set(row.id, touchKey(touchOf(row)))
  }
  return out
}
