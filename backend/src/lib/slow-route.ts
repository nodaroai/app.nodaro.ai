/**
 * The marker of a route that may take longer than a minute to answer:
 * `config: { slowRoute: true }` in its registration.
 *
 * Such a route does work inside the request before it answers (a model call,
 * a media probe or download, ffmpeg, a provider call, a wait for a slot), and
 * that work can outlast the 60 s the SDK gives a request by default. The SDK
 * waits longer for exactly the routes that carry this marker: its table of
 * slow routes (`packages/client/src/route-time-limits.ts`) is held to them,
 * and a route file that makes such a call without the marker fails the build
 * (`src/__tests__/sdk-slow-routes.test.ts`).
 *
 * Declare it on the route that does the work, not on one that only queues a
 * job: a job's answer (its id) is immediate however long the job runs.
 */
export const SLOW_ROUTE_CONFIG_KEY = "slowRoute"

declare module "fastify" {
  interface FastifyContextConfig {
    /** This route may take longer than a minute to answer (lib/slow-route.ts). */
    slowRoute?: true
  }
}
