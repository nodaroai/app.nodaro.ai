import { hasUrlParserHazard } from "@nodaro/shared/video"
import { isOurCdnUrl } from "./cdn-host.js"

/**
 * Where this deployment's own stored files are served: the origin of
 * `R2_PUBLIC_URL`, and the exact `R2_PUBLIC_FALLBACK_DOMAIN` host
 * (`cdn-host.ts`). Read when asked, so a caller that hands them to another
 * thread (a worker gets a copy of the environment when it starts) passes what
 * is in force now.
 */
export interface OwnStorageHosts {
  readonly publicUrl: string
  readonly fallbackDomain: string
}

export function ownStorageHosts(): OwnStorageHosts {
  return { publicUrl: process.env.R2_PUBLIC_URL ?? "", fallbackDomain: process.env.R2_PUBLIC_FALLBACK_DOMAIN ?? "" }
}

/**
 * A file of this deployment's own storage, over https: what an app may hand
 * the person's editor to fetch (the files it adds to an open editor, and the
 * media of a project file it saves). No credentials in the address, no
 * address two URL parsers read differently, and no transform of the content
 * network (`/cdn-cgi/…`, which can name another source). Pure but for the
 * hosts, which default to those in force (`ownStorageHosts`).
 */
export function isOwnStorageAddress(url: string, hosts: OwnStorageHosts = ownStorageHosts()): boolean {
  if (hasUrlParserHazard(url)) return false
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return false
  }
  if (parsed.protocol !== "https:" || parsed.username !== "" || parsed.password !== "") return false
  if (/\/cdn-cgi\//i.test(parsed.pathname)) return false
  return isOurCdnUrl(url, hosts.publicUrl, hosts.fallbackDomain)
}
