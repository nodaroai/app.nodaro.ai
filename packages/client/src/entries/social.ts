/**
 * `@nodaro/sdk/social` — the `social` resource and its types.
 *
 * One of the package's subpath entries (see `src/index.ts`). The root
 * re-exports every entry, so each name here is also importable from
 * `@nodaro/sdk`.
 */
export type {
  // Social accounts and the calendar (`client.social`).
  SocialPostAction,
  ScheduledPostStatus,
  PostingHour,
  SocialConnection,
  SocialNetwork,
  ScheduledMediaInput,
  TiktokPostSettings,
  ScheduledPostContent,
  SaveScheduledPostInput,
  UpdateScheduledPostInput,
  ScheduledPost,
  ListScheduledPostsParams,
} from "../resources/social.js"

export { SocialResource } from "../resources/social.js"
