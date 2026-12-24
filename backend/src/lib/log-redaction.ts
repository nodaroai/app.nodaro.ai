/**
 * Request-log redaction.
 *
 * Fastify's default request log includes the full req.url. OAuth callback
 * URLs carry secrets as query params — `/v1/social/callback/:platform?code=…
 * &state=…` — so with a plain `logger: true` every social connect wrote a
 * live authorization code into the deployment logs. pino's `redact` option
 * can't fix this: it redacts object PATHS, and the whole URL is one string.
 *
 * So the `req` serializer sanitizes the url string itself: the VALUES of the
 * sensitive query params are replaced, the params themselves stay visible
 * (a log line should still show that a code was present). Applied to every
 * route, not just /v1/social/* — none of these param names carries anything
 * a log needs, and a global rule can't miss a future OAuth route.
 */

// `assertion` + `sso_token` are the External SSO (B6) secrets that ride the
// query string on a GET: the signed IdP assertion on `/v1/sso/:provider?
// assertion=…` and the minted one-time Supabase token on the `/sso?sso_token=…`
// redirect. Fastify request logging is ENABLED in app.ts (with this
// serializer), so without these two the assertion/token would be written to the
// deployment logs verbatim. This global set is the single source of truth.
// `token` is the one-time link of the public complaints form
// (`/v1/content-complaints/verify?token=…`, good for 72 hours): logged, it
// would let a log reader verify a complaint in the complainant's place.
// `search`, `email`, `user` and `userEmail` are what an admin looks a person up
// by: a name or an address, which has no place in a log. `nameContains` is
// what an agent looks a person's editor projects up by: words of a project's
// name, the person's own text.
const SENSITIVE_QUERY_PARAMS = new Set(["code", "state", "access_token", "assertion", "sso_token", "token", "search", "email", "user", "useremail", "namecontains"])

const REDACTED = "[redacted]"

/**
 * Paths whose last segment is a signed link token: an MCP upload link minted
 * before its token moved to the address's fragment (`/v1/upload-page/<token>`,
 * answered until such links expire) and the curl upload link
 * (`/v1/upload-proxy/<token>`). A token is a base64url payload, a dot and a
 * base64url signature; the page's own segments (`image`, `send`, `large`) have
 * no dot and stay as they are.
 */
const TOKEN_PATH = /^(\/v1\/upload-(?:page|proxy)\/)[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+(?=$|[?#])/

function redactTokenPaths(url: string): string {
  return TOKEN_PATH.test(url) ? url.replace(TOKEN_PATH, `$1${REDACTED}`) : url
}

/**
 * Replace the values of sensitive query params. URLs without a sensitive
 * param are returned byte-identical (no re-encoding of unrelated URLs).
 */
export function sanitizeLogUrl(url: string): string {
  url = redactTokenPaths(url)
  const q = url.indexOf("?")
  if (q === -1) return url
  const params = new URLSearchParams(url.slice(q + 1))
  let changed = false
  for (const key of new Set(params.keys())) {
    if (SENSITIVE_QUERY_PARAMS.has(key.toLowerCase())) {
      params.set(key, REDACTED)
      changed = true
    }
  }
  return changed ? `${url.slice(0, q)}?${params.toString()}` : url
}

/** The subset of a Fastify request the serializer reads (structural, so the
 *  module has no fastify import and tests can pass plain objects). */
interface LoggableRequest {
  method?: string
  url?: string
  hostname?: string
  ip?: string
  socket?: { remotePort?: number }
}

/**
 * Drop-in replacement for Fastify's default `req` serializer — same shape
 * (method, url, hostname, remoteAddress, remotePort), url sanitized.
 */
export function requestLogSerializer(req: LoggableRequest): Record<string, unknown> {
  return {
    method: req.method,
    url: req.url ? sanitizeLogUrl(req.url) : req.url,
    hostname: req.hostname,
    remoteAddress: req.ip,
    remotePort: req.socket?.remotePort,
  }
}

/**
 * Request headers that carry a credential, as a log line can name them outside the request serializer: the
 * multipart parser logs its options, the request's headers among them, at trace level. Pino's `redact` censors
 * them wherever such a line carries them. `x-upload-link` is an MCP upload link's token
 * (lib/upload-link-address.ts).
 */
export const LOG_REDACT = {
  paths: [
    'busboyOptions.headers["x-upload-link"]',
    "busboyOptions.headers.authorization",
    "busboyOptions.headers.cookie",
  ],
  censor: REDACTED,
}

