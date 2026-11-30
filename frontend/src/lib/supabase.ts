import type { SupabaseClient } from '@supabase/supabase-js'
import { createSharedSupabaseClient } from '@nodaro/sdk/supabase'
import type { Database } from '@/types/database.types'
import { runtimeSupabaseAnonKey, runtimeSupabaseUrl } from '@/lib/runtime-config'
import { SESSION_COOKIE_DOMAIN } from '@/lib/session-cookie-domain'

let cachedClient: SupabaseClient<Database> | null = null

// Session storage is a shared `.nodaro.ai` cookie (via @nodaro/sdk/supabase),
// so login/logout is shared across all Nodaro apps (studio/voice/person/recast).
// On localhost the cookie stays host-only — dev keeps per-origin sessions.
export function createClient() {
  if (!cachedClient) {
    cachedClient = createSharedSupabaseClient<Database>({
      url: runtimeSupabaseUrl(),
      anonKey: runtimeSupabaseAnonKey(),
      cookieDomain: SESSION_COOKIE_DOMAIN,
      // The project production used before its move; remove after 2027-11, when every such cookie has expired.
      retiredSupabaseUrls: ['https://kvitmiiswsbtxvjgvbkw.supabase.co'],
    })
  }
  return cachedClient
}
