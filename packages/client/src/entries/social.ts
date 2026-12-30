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
  CollabInvite,
  PostingHour,
  SocialConnection,
  SocialNetwork,
  ScheduledMediaInput,
  TiktokPostSettings,
  FirstCommentContent,
  ScheduledPostContent,
  SaveScheduledPostInput,
  UpdateScheduledPostInput,
  ScheduledPost,
  ListScheduledPostsParams,
  PostTimeChoice,
  AudienceCountry,
  RecommendedTimeInput,
  RecommendedTime,
} from "../resources/social.js"

export { SocialResource } from "../resources/social.js"
