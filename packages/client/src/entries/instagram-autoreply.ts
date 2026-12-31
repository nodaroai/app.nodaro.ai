/**
 * `@nodaro/sdk/instagram-autoreply` — the `instagramAutoreply` resource
 * (comment and message auto-replies on a connected Instagram account) and its
 * types.
 *
 * One of the package's subpath entries (see `src/index.ts`). The root
 * re-exports every entry, so each name here is also importable from
 * `@nodaro/sdk`.
 */
export { InstagramAutoreplyResource } from "../resources/instagram-autoreply.js"

export type {
  InstagramAutoreplyTrigger,
  InstagramAutoreplyMatchMode,
  InstagramAutoreplyMode,
  InstagramAutoreplyChannel,
  InstagramAutoreplyButton,
  InstagramAutoreplyRule,
  InstagramAutoreplyRuleInput,
  InstagramAutoreplyRulePatch,
  InstagramAutoreplyAllowance,
  InstagramAutoreplyStatus,
  InstagramAutoreplyAccount,
  InstagramAutoreplyTestInput,
  InstagramAutoreplyTestResult,
  InstagramAutoreplySendKind,
  InstagramAutoreplySendStatus,
  InstagramAutoreplySend,
  InstagramAutoreplySendsQuery,
  InstagramAutoreplyStats,
} from "../resources/instagram-autoreply.js"
