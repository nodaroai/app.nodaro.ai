/**
 * The bounds a measure before a charge runs under (Trim, Loop and Combine
 * Videos since they were measured; Video SFX and AI Avatar since they read a
 * header-less recording the same way). A leaf, so any measuring module can
 * share them without the modules that use them.
 */

/** How long one clip's header read before a charge may take, on every path. */
export const PRE_CHARGE_PROBE_TIMEOUT_MS = 30_000

/**
 * How long a request may stay unanswered before the proxy in front of the API
 * gives up on it (about 100 seconds), less a margin: the one source of that
 * bound. A synchronous route answers inside it — with its result or its own
 * error — so a client always gets an answer. The composition routes' whole
 * budget defaults to it (`SYNC_ROUTE_DEADLINE_MS`, lib/llm-route-timeout.ts).
 */
export const PROXY_ANSWER_DEADLINE_MS = 90_000

/**
 * How long a route may spend measuring a request's clips before its charge, all
 * clips together: inside {@link PROXY_ANSWER_DEADLINE_MS}, so a client always
 * gets an answer.
 */
export const ROUTE_MEASURE_DEADLINE_MS = PROXY_ANSWER_DEADLINE_MS
