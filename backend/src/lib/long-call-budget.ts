/**
 * The longest a synchronous route may hold one request open on purpose: the
 * long-call budget of the LLM routes (`LLM_ROUTE_REQUEST_TIMEOUT_MS`,
 * lib/llm-route-timeout.ts), the budget a server-run workflow's call to a
 * composition route gets (`holdRouteForWork`), and the ceiling of
 * `SYNC_ROUTE_DEADLINE_MS` (lib/config.ts). The workflow engine's loopback
 * waits a margin past it (`LOOPBACK_RESPONSE_TIMEOUT_MS`), so a route always
 * answers before its caller stops reading. A leaf, so the configuration can
 * read it.
 */
export const LONG_CALL_BUDGET_MS = 10 * 60 * 1000
