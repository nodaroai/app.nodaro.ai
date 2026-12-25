/**
 * Matching a request against a list of the server's routes, each written
 * `"METHOD /v1/path/:param"`. A literal segment matches only itself and a
 * `:param` segment any non-empty one, so `/v1/trends/runs` is not
 * `/v1/trends/:slug`. A route ending in `/**` matches every path with at
 * least one more segment there.
 */

const REST = "**"

/** Compiles `routes` once; `path` is the request path as the resources build it (ids encoded, a query string ignored). */
export function routeMatcher(routes: readonly string[]): (method: string, path: string) => boolean {
  const compiled = routes.map((key) => {
    const [method, pattern] = key.split(" ") as [string, string]
    const segments = pattern.split("/")
    const open = segments[segments.length - 1] === REST
    return { method, open, segments: open ? segments.slice(0, -1) : segments }
  })
  return (method, path) => {
    const q = path.search(/[?#]/)
    const segments = (q === -1 ? path : path.slice(0, q)).split("/")
    const m = method.toUpperCase()
    return compiled.some((route) =>
      route.method === m
      && (route.open ? segments.length > route.segments.length : segments.length === route.segments.length)
      && route.segments.every((s, i) => (s.startsWith(":") ? segments[i] !== "" : s === segments[i])),
    )
  }
}
