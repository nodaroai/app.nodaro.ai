import type { NodaroClientCore } from "../core.js"

export type SocialPostAction =
  | "post-image" | "post-reel" | "post-story" | "post-carousel"
  | "post-video" | "upload-video" | "upload-short"
  | "post-text" | "post-tweet"
  | "send-message" | "send-photo" | "send-video" | "send-audio" | "send-media-group"

export type ScheduledPostStatus = "draft" | "queued" | "publishing" | "published" | "error" | "canceled"

/** An hour an account usually posts at: `days` 0-6 (0 = Sunday), `time` as `HH:MM` in your own local time. */
export interface PostingHour {
  days: number[]
  time: string
}

/** A connected account, as the API answers it. */
export interface SocialConnection {
  id: string
  platform: string
  platform_user_id: string
  platform_username: string | null
  platform_avatar_url: string | null
  display_name: string | null
  created_at: string
  updated_at: string
  token_expires_at: string | null
  scopes: string[] | null
  /** The network no longer accepts the sign-in: connect the account again. */
  reconnect_needed: boolean | null
  is_default: boolean | null
  posting_hours?: PostingHour[] | null
  /** Instagram usernames whose invitations to a shared post this account accepts by itself. */
  collab_accept_from?: string[] | null
  /** The country its posts were last given a recommended time for (ISO 3166-1 alpha-2, or a state such as `US-TX`), and its time zone. */
  audience_country?: string | null
  audience_timezone?: string | null
}

/** A network this deployment knows; one it has no credentials for is listed with `available: false`. */
export interface SocialNetwork {
  id: string
  label: string
  category: "social" | "publishing"
  available: boolean
  capabilities: { schedule: boolean; comment: boolean; media: string[]; refresh: "real" | "reconnect" | "none" }
  missingEnv?: string[]
  setupHint?: string
  [key: string]: unknown
}

/** A file of your own library, by its `url` or its storage key. Any other address is refused. */
export type ScheduledMediaInput = { type: "photo" | "video"; url: string } | { type: "photo" | "video"; r2Key: string }

/** What a person decides about one TikTok post. `privacy` has no default: a scheduled post must say it. */
export interface TiktokPostSettings {
  privacy?: "public" | "friends" | "followers" | "private"
  allowComment?: boolean
  allowDuet?: boolean
  allowStitch?: boolean
  discloseContent?: boolean
  yourBrand?: boolean
  brandedContent?: boolean
  aiGenerated?: boolean
  /** A video's cover: the moment of the video it shows, in milliseconds. */
  coverMs?: number
  /** A picture post's title, up to 90 characters. */
  title?: string
  /** A picture post's description, up to 4,000 characters. Default: the post's caption. */
  description?: string
}

export interface ScheduledPostContent {
  caption?: string
  title?: string
  description?: string
  tags?: string[]
  privacy?: "private" | "unlisted" | "public"
  tiktok?: TiktokPostSettings
  aiGenerated?: boolean
  /** YouTube and X: disclose that the post is a paid promotion. */
  paidPromotion?: boolean
  madeForKids?: boolean
  /** YouTube's category number, as text. */
  categoryId?: string
  /** YouTube: the picture shown for the video, a file in your library. `null` takes a saved one off. */
  thumbnailUrl?: string | null
  /** Instagram image, reel and carousel posts: up to 3 usernames invited to share the post. It shows on their profile once they accept. */
  collaborators?: string[]
  /** X: who can reply. Default: everyone. */
  replySettings?: "everyone" | "following" | "mentionedUsers" | "verified" | "subscribers"
  /** LinkedIn, on a post without media: the page to show a card of. `null` takes a saved one off. */
  linkUrl?: string | null
  /** X and LinkedIn: a comment added under the post once it is out. On X it is charged as another post. */
  firstComment?: string
  /** Whole minutes from the moment the post goes out until its first comment does: 0 (default) to 43200. */
  firstCommentDelayMinutes?: number
  chatId?: string
  parseMode?: "Markdown" | "HTML"
}

/** How a post's time was chosen. */
export type PostTimeChoice = "now" | "usual" | "manual" | "recommended_48h" | "recommended_week"

export interface SaveScheduledPostInput extends ScheduledPostContent {
  connectionId: string
  action: SocialPostAction
  media?: ScheduledMediaInput[]
  /** ISO 8601 with an offset. Only a draft may leave it out. */
  scheduledAt?: string | null
  /** `queued` (the server's default) publishes by itself at `scheduledAt`; `draft` never does. */
  status?: "queued" | "draft"
  /**
   * How `scheduledAt` was chosen; kept with the post. Default: `manual`.
   * `recommended_48h`, and `recommended_week` for another day's recommended
   * time, need `audienceCountry` and are checked again: a time that passed or was taken since answers `409 time_taken`.
   */
  timeChoice?: PostTimeChoice
  /** The country the post is timed for (ISO 3166-1 alpha-2, or a state such as `US-TX`). */
  audienceCountry?: string
}

export type UpdateScheduledPostInput = Partial<SaveScheduledPostInput>

/** What the calendar entry of a first comment holds. */
export interface FirstCommentContent {
  commentText: string
  /** The network's id of the post it goes under. */
  targetPostId: string
  parentPostUrl?: string
  /** The calendar entry of that post, when it had one. */
  parentPostId?: string
}

/**
 * A post on the calendar, as the API answers it. A `first-comment` entry is made
 * by the server when its post goes out; it can be cancelled, not edited.
 */
export interface ScheduledPost {
  id: string
  user_id: string
  /** Null once the account was disconnected. */
  connection_id: string | null
  platform: string
  action: SocialPostAction | "first-comment"
  payload: ScheduledPostContent & Partial<FirstCommentContent>
  media: Array<{ type: "photo" | "video"; r2Key: string }>
  scheduled_at: string | null
  status: ScheduledPostStatus
  attempts: number
  last_error: string | null
  platform_post_id: string | null
  platform_post_url: string | null
  job_id: string | null
  created_at: string
  updated_at: string
  /** Shared by posts saved together with `savePosts`. */
  group_id?: string | null
  account_name?: string | null
  account_avatar_url?: string | null
  audience_country?: string | null
  audience_timezone?: string | null
  time_choice?: PostTimeChoice | (string & {}) | null
  /** Of a recommended time: the weekly slot it came from, and the version of the table that held it. */
  recommended_slot?: string | null
  slot_table_version?: string | null
}

/** A country, or a state of a country with several clocks (`US-TX`), a time can be recommended for, and the time zone its hours are read in. */
export interface AudienceCountry {
  code: string
  timeZone: string
}

export interface RecommendedTimeInput {
  /** Where the audience is (ISO 3166-1 alpha-2, or a state such as `US-TX`). */
  country: string
  /** What will be posted: a Short and a long YouTube video have different hours. */
  action: SocialPostAction
  /** A saved post being changed: its own time is not in its way. */
  postId?: string
}

/** A starting point from published studies, not a promise of results. */
export interface RecommendedTime {
  scheduledAt: string
  timeZone: string
  /** False when nothing was free in the next 48 hours, so it is further away. */
  withinHorizon: boolean
  /** The best time on each day of the coming week that has one, this one included. Save another day's with `timeChoice: "recommended_week"`. */
  days: string[]
  tableVersion: string
}

export interface ListScheduledPostsParams {
  from?: string
  to?: string
  status?: ScheduledPostStatus
  connectionId?: string
  /** Only the drafts that have no date. */
  undated?: boolean
  /** 1-1000, default 200. */
  limit?: number
}

/** An invitation to share someone else's Instagram post. */
export interface CollabInvite {
  id: string
  /** The username of the account that sent it. */
  from: string
}

/**
 * Your connected social accounts and the calendar of posts waiting for them.
 *
 * Needs your own API key or session: an OAuth app's token is refused every
 * write here. Connecting an account is done in the web app. To publish at once,
 * run a publishing node (`client.nodes`).
 */
export class SocialResource {
  constructor(private client: NodaroClientCore) {}

  /** `GET /v1/social/providers` → every network, and whether this deployment can connect it. */
  async networks(): Promise<SocialNetwork[]> {
    return (await this.client.request<{ providers: SocialNetwork[] }>("GET", "/v1/social/providers")).providers
  }

  /** `GET /v1/social/connections` → your connected accounts. */
  async connections(): Promise<SocialConnection[]> {
    return (await this.client.request<{ connections: SocialConnection[] }>("GET", "/v1/social/connections")).connections
  }

  /** `PUT /v1/social/connections/:id/posting-hours` → the account's usual hours; an empty list clears them. Nothing publishes because of them. */
  async setPostingHours(connectionId: string, postingHours: PostingHour[]): Promise<void> {
    await this.client.request("PUT", `/v1/social/connections/${encodeURIComponent(connectionId)}/posting-hours`, { body: { postingHours } })
  }

  /** `GET /v1/social/connections/:id/collab-invites` → invitations to share someone else's Instagram post that wait for an answer. */
  async collabInvites(connectionId: string): Promise<CollabInvite[]> {
    return (await this.client.request<{ invites: CollabInvite[] }>("GET", `/v1/social/connections/${encodeURIComponent(connectionId)}/collab-invites`)).invites
  }

  /** `POST /v1/social/connections/:id/collab-invites/:inviteId` → accept (the post shows on this account's profile too) or decline. */
  async answerCollabInvite(connectionId: string, inviteId: string, accept: boolean): Promise<void> {
    await this.client.request("POST", `/v1/social/connections/${encodeURIComponent(connectionId)}/collab-invites/${encodeURIComponent(inviteId)}`, { body: { accept } })
  }

  /** `PUT /v1/social/connections/:id/collab-auto-accept` → accept invitations from these usernames without asking; an empty list stops it. */
  async setCollabAutoAccept(connectionId: string, usernames: string[]): Promise<void> {
    await this.client.request("PUT", `/v1/social/connections/${encodeURIComponent(connectionId)}/collab-auto-accept`, { body: { usernames } })
  }

  /** `GET /v1/social/audience-countries` → every country a time can be recommended for, and the states of the United States, Canada, Australia and Brazil. */
  async audienceCountries(): Promise<AudienceCountry[]> {
    return (await this.client.request<{ countries: AudienceCountry[] }>("GET", "/v1/social/audience-countries")).countries
  }

  /** `GET /v1/social/connections/:id/recommended-time` → a time for the account's next post, in its audience's day and at least 4 hours from its other posts; null when the week has none. Nothing is saved. */
  async recommendedTime(connectionId: string, { country, action, postId }: RecommendedTimeInput): Promise<RecommendedTime | null> {
    const path = `/v1/social/connections/${encodeURIComponent(connectionId)}/recommended-time`
    return (await this.client.request<{ recommendation: RecommendedTime | null }>("GET", path, { query: { country, action, postId } })).recommendation
  }

  /** `GET /v1/social/scheduled-posts` → drafts, waiting posts and past ones, earliest first. */
  async posts(params: ListScheduledPostsParams = {}): Promise<ScheduledPost[]> {
    const { from, to, status, connectionId, undated, limit } = params
    const query = { from, to, status, connectionId, undated: undated ? "true" : undefined, limit }
    return (await this.client.request<{ scheduledPosts: ScheduledPost[] }>("GET", "/v1/social/scheduled-posts", { query })).scheduledPosts
  }

  /**
   * `POST /v1/social/scheduled-posts` → schedule a post, or save a draft with
   * `status: "draft"`. A scheduled post goes out by itself and is charged then.
   * Not safe to send again after an unknown failure: list the posts first.
   */
  async savePost(input: SaveScheduledPostInput): Promise<ScheduledPost> {
    return (await this.client.request<{ scheduledPost: ScheduledPost }>("POST", "/v1/social/scheduled-posts", { body: input })).scheduledPost
  }

  /** `POST /v1/social/scheduled-posts/batch` → up to 30 posts, all saved or none. */
  savePosts(posts: SaveScheduledPostInput[]): Promise<{ groupId: string; scheduledPosts: ScheduledPost[] }> {
    return this.client.request("POST", "/v1/social/scheduled-posts/batch", { body: { posts } })
  }

  /** `PATCH /v1/social/scheduled-posts/:id` → change a draft or a waiting post (`409 not_editable` once it is publishing). */
  async updatePost(id: string, input: UpdateScheduledPostInput): Promise<ScheduledPost> {
    const path = `/v1/social/scheduled-posts/${encodeURIComponent(id)}`
    return (await this.client.request<{ scheduledPost: ScheduledPost }>("PATCH", path, { body: input })).scheduledPost
  }

  /** `DELETE /v1/social/scheduled-posts/:id` → cancel a draft or a waiting post; it stays in the list as `canceled`. */
  async cancelPost(id: string): Promise<void> {
    await this.client.request("DELETE", `/v1/social/scheduled-posts/${encodeURIComponent(id)}`)
  }
}
