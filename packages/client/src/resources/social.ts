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
}

export interface ScheduledPostContent {
  caption?: string
  title?: string
  description?: string
  tags?: string[]
  privacy?: "private" | "unlisted" | "public"
  tiktok?: TiktokPostSettings
  aiGenerated?: boolean
  madeForKids?: boolean
  /** YouTube's category number, as text. */
  categoryId?: string
  chatId?: string
  parseMode?: "Markdown" | "HTML"
}

export interface SaveScheduledPostInput extends ScheduledPostContent {
  connectionId: string
  action: SocialPostAction
  media?: ScheduledMediaInput[]
  /** ISO 8601 with an offset. Only a draft may leave it out. */
  scheduledAt?: string | null
  /** `queued` (the server's default) publishes by itself at `scheduledAt`; `draft` never does. */
  status?: "queued" | "draft"
}

export type UpdateScheduledPostInput = Partial<SaveScheduledPostInput>

/** A post on the calendar, as the API answers it. */
export interface ScheduledPost {
  id: string
  user_id: string
  /** Null once the account was disconnected. */
  connection_id: string | null
  platform: string
  action: SocialPostAction
  payload: ScheduledPostContent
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
