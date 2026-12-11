/**
 * The public addresses of a storage key, on both schemes: the deployment's
 * public base, and the fallback host where one is set. What an edge purge is
 * asked to drop for a key (a restricted file's, lib/content-restriction-bytes.ts;
 * a blocked result's, lib/content-check-hold.ts). A leaf: the config alone.
 */
import { config } from "./config.js"

export function publicAddressesOf(key: string): string[] {
  const path = key.split("/").map(encodeURIComponent).join("/")
  const out: string[] = []
  const base = config.R2_PUBLIC_URL?.trim().replace(/\/+$/, "")
  if (base) {
    out.push(`${base}/${path}`)
    if (base.startsWith("https://")) out.push(`http://${base.slice("https://".length)}/${path}`)
  }
  const fallback = config.R2_PUBLIC_FALLBACK_DOMAIN?.trim()
  if (fallback) out.push(`https://${fallback}/${path}`, `http://${fallback}/${path}`)
  return out
}
