import { supabase } from "../../lib/supabase.js"
import type { StepDims } from "./step-store.js"

/**
 * Adds one to a site-step count (migration 892's `bump_site_step`). Never
 * throws: a count that cannot be written comes back as its error message, and
 * null means it was stored.
 */
export async function bumpSiteStep(row: StepDims, country: string, device: string): Promise<string | null> {
  try {
    const { error } = await supabase.rpc("bump_site_step", {
      p_day: row.day,
      p_env: row.env,
      p_site: row.site,
      p_audience: row.audience,
      p_mark: row.mark,
      p_service: row.service,
      p_reason: row.reason,
      p_country: country,
      p_device: device,
    })
    return error ? error.message : null
  } catch (err) {
    return err instanceof Error ? err.message : String(err)
  }
}
