/**
 * The link an agent gives the person: the video editor's page on the tools
 * site, carrying the single-use token in the fragment only — a fragment never
 * leaves the browser, so the token is in no request line, proxy log or
 * Referer.
 */
import { config } from "../../../lib/config.js"
import { appBaseUrl } from "../../../lib/deployment-urls.js"

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"])

function baseOf(url: URL): string {
  return `${url.origin}${url.pathname.replace(/\/+$/, "")}`
}

/**
 * The tools site's address: `override` when set (https, or http on this
 * machine), else the app's address with its `app` host label turned into
 * `tools`. Null when neither gives one — editor sessions are then not
 * available here.
 */
export function toolsSiteBaseFor(appUrl: string, override: string): string | null {
  const set = override.trim()
  if (set) {
    let url: URL
    try {
      url = new URL(set)
    } catch {
      return null
    }
    const secure = url.protocol === "https:" || (url.protocol === "http:" && LOCAL_HOSTS.has(url.hostname))
    return secure ? baseOf(url) : null
  }
  let app: URL
  try {
    app = new URL(appUrl)
  } catch {
    return null
  }
  const labels = app.hostname.split(".")
  const at = labels.indexOf("app")
  if (at < 0 || labels.length < 2) return null
  const host = [...labels.slice(0, at), "tools", ...labels.slice(at + 1)].join(".")
  return `${app.protocol}//${host}${app.port ? `:${app.port}` : ""}`
}

export function toolsSiteBase(): string | null {
  return toolsSiteBaseFor(appBaseUrl(), config.TOOLS_SITE_URL)
}

/**
 * `<base>/video/editor?cut=<project>#agent=<token>`, or with no `?cut` when the
 * session names no project. A session opened on a version of the project adds
 * `&v=<number>` (not a secret: the page asks the person whether to restore it);
 * the token stays in the fragment either way.
 */
export function agentLink(base: string, token: string, projectId: string | null, version: number | null = null): string {
  const query = projectId ? `?cut=${encodeURIComponent(projectId)}${version !== null ? `&v=${version}` : ""}` : ""
  return `${base}/video/editor${query}#agent=${token}`
}
