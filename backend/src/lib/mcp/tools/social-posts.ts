import { z } from "zod"
import { calendarAction, calendarNetwork, calendarPayload, draftReason, type CalendarFile, type DraftReason } from "../../../services/social/calendar-plan.js"
import { FIRST_COMMENT_ACTION } from "../../../services/social/actions.js"
import { COUNTRY_TIME_ZONES, DEFAULT_AUDIENCE, isCountry } from "../../../services/social/recommended-time/countries.js"
import { localStamp } from "../../../services/social/recommended-time/zoned-time.js"
import { mcpInject, type McpInjectOptions } from "../internal-request.js"
import { passesGate, type ToolGate } from "../tool-schemas.js"
import { errorResult } from "./_verb-helpers.js"
import type { RegisterOpts } from "./verbs-image.js"

/**
 * The person's social accounts and calendar over MCP.
 *
 * Writing needs `workflows:execute`, which already lets an agent run a workflow
 * that publishes; the person connected the social account to Nodaro themselves.
 * A post is a draft unless the call says `schedule: true`, and one that needs a
 * person's own choices is never scheduled from here.
 */

const readGate: ToolGate = { required: ["assets:read"] }
const writeGate: ToolGate = { required: ["assets:read", "workflows:execute"] }

const ONLY_IF_ASKED = "Set true ONLY when the user asked for this exact post to go out at this time: it publishes publicly by itself and is charged credits then."

const audienceInput = z.string().max(6).optional().describe("Where the audience is: a country code (FR), or a state in the US, Canada, Australia or Brazil (US-TX). Default: the account's own, else US-NY.")

const when = z.string().datetime({ offset: true })

interface Account {
  readonly id: string
  readonly platform: string
  readonly platform_username: string | null
  readonly display_name: string | null
  readonly reconnect_needed: boolean | null
  readonly posting_hours?: ReadonlyArray<{ days: number[]; time: string }> | null
  readonly audience_country?: string | null
}

interface Recommendation {
  readonly scheduledAt: string
  readonly timeZone: string
  readonly days: readonly string[]
}

interface Post {
  readonly id: string
  readonly connection_id: string | null
  readonly platform: string
  readonly action?: string
  readonly status: string
  readonly scheduled_at: string | null
  readonly payload: { caption?: string; title?: string; description?: string; commentText?: string } | null
  readonly media: ReadonlyArray<{ type: string }> | null
  readonly account_name?: string | null
  readonly platform_post_url: string | null
  readonly last_error: string | null
}

const say = (text: string) => ({ content: [{ type: "text" as const, text }] })
const refuse = (text: string) => ({ ...say(text), isError: true as const })

const WAITS: Readonly<Record<DraftReason, string>> = {
  "tiktok-choices": "a TikTok post needs the user's own choices (who can see it), so it can only be a draft they finish in Nodaro",
  reconnect: "the account must be connected again in Nodaro first",
  "text-too-long": "the text is too long for this network",
  "no-title": "a YouTube video needs a title",
  "step-name": "the text still holds a {placeholder}",
  "no-clock": "it has no time",
}

const nameOf = (account: Account): string => `${account.platform} ${account.display_name ?? account.platform_username ?? account.id}`

function routeProblem(statusCode: number, body: string) {
  try {
    const { error } = JSON.parse(body) as { error?: { code?: string; message?: string } }
    if (error?.code === "not_available_yet") {
      return refuse("This server cannot save a draft without a date, or several posts together, yet. Give a scheduled_at and one account per call; it can still be a draft.")
    }
  } catch {
    // Not ours: the general answer below.
  }
  return errorResult(statusCode, body)
}

function postLine(post: Post): string {
  const isComment = post.action === FIRST_COMMENT_ACTION
  const text = ((isComment ? post.payload?.commentText : post.payload?.caption) ?? "").replace(/\s+/g, " ").slice(0, 200)
  const file = isComment ? "first comment of a published post" : (post.media?.[0]?.type ?? "text only")
  return [
    `- ${post.id} · ${post.status} · ${post.platform}${post.account_name ? ` ${post.account_name}` : ""} · ${post.scheduled_at ?? "no date"} · ${file}`,
    text && `  text: ${text}`,
    post.platform_post_url && `  link: ${post.platform_post_url}`,
    post.last_error && `  problem: ${post.last_error}`,
  ].filter(Boolean).join("\n")
}

const outcome = (post: Post): string =>
  `${post.status === "queued" ? `SCHEDULED: publishes by itself at ${post.scheduled_at}` : "DRAFT: nothing publishes until the user approves it"}\n${postLine(post)}`

/** New words for a YouTube post: its own description would win over them, and an empty title takes their first line. */
function youtubeText(post: Post, text: string | undefined, title: string | undefined) {
  if (post.platform !== "youtube" || text === undefined) return {}
  return {
    ...(post.payload?.description ? { description: text } : {}),
    ...(title === undefined && !post.payload?.title ? { title: calendarPayload("youtube", text).title } : {}),
  }
}

/** Why the network cannot take this file (or its absence), or null. */
function fileProblem(platform: string, file: CalendarFile | null): string | null {
  const network = calendarNetwork(platform)
  if (!network) return "this tool does not post to this network"
  if (!file) return network.textAlone ? null : "this network needs a video or a picture"
  return file.type === "photo" && !network.pictures ? "this network takes only videos" : null
}

export function registerSocialPostTools({ server, session, fastify }: RegisterOpts): void {
  if (!passesGate(session, readGate)) return

  const send = async <T>(opts: McpInjectOptions): Promise<{ data: T } | { refused: ReturnType<typeof refuse> }> => {
    const res = await mcpInject(fastify, session, opts)
    return res.statusCode >= 400 ? { refused: routeProblem(res.statusCode, res.body) } : { data: JSON.parse(res.body) as T }
  }
  const readAccounts = () => send<{ connections: Account[] }>({ method: "GET", url: "/v1/social/connections" })
  const readPosts = (query: Record<string, string>) =>
    send<{ scheduledPosts: Post[] }>({ method: "GET", url: "/v1/social/scheduled-posts", query })

  const audienceOf = (account: Account, audience?: string): string => audience ?? account.audience_country ?? DEFAULT_AUDIENCE
  const readRecommendation = (account: Account, country: string, action: string, postId?: string) =>
    send<{ recommendation: Recommendation | null }>({
      method: "GET",
      url: `/v1/social/connections/${account.id}/recommended-time`,
      query: { country, action, ...(postId ? { postId } : {}) },
    })

  server.registerTool(
    "list_social_accounts",
    {
      title: "List Social Accounts",
      description: "List the social accounts the user connected to Nodaro: network, name, id, usual posting hours, audience, and whether one must be connected again. Connecting an account is done by the user in Nodaro.",
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    async () => {
      const res = await readAccounts()
      if ("refused" in res) return res.refused
      const lines = res.data.connections.map((account) => {
        const hours = (account.posting_hours ?? []).map((h) => `${h.time} on days ${h.days.join(",")}`).join("; ")
        return `- ${nameOf(account)} · id ${account.id}${account.reconnect_needed ? " · must be connected again" : ""}${hours ? ` · usual hours (0 = Sunday): ${hours}` : ""}${account.audience_country ? ` · audience: ${account.audience_country}` : ""}`
      })
      return say(lines.length > 0 ? lines.join("\n") : "No social account is connected. The user connects one on the Integrations page.")
    },
  )

  server.registerTool(
    "recommend_social_times",
    {
      title: "Recommend Social Times",
      description:
        "When to post on each account: the recommended time in the next days and the best time on each other day of the week, by the audience's clock and at least 4 hours from the account's other posts. " +
        "A starting point from published studies, not a promise of results: say so. Offer it when the user has no time in mind. It saves nothing: use `recommended_time` in save_social_post, or pass one of these times as `scheduled_at`.",
      inputSchema: {
        accounts: z.array(z.string().uuid()).min(1).max(30),
        audience: audienceInput,
        vertical: z.boolean().optional().describe("The video is vertical: on YouTube a Short has other hours."),
        post_id: z.string().uuid().optional().describe("A saved post being moved, with its one account."),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ accounts: ids, audience, vertical, post_id }) => {
      if (audience && !isCountry(audience)) return refuse(`Unknown audience "${audience}". Use a code such as US, US-TX, FR or IL.`)
      const accounts = await readAccounts()
      if ("refused" in accounts) return accounts.refused
      const lines = await Promise.all([...new Set(ids)].map(async (id) => {
        const account = accounts.data.connections.find((a) => a.id === id)
        if (!account) return `- ${id}: no such connected account`
        if (!calendarNetwork(account.platform)) return `- ${nameOf(account)}: no recommended hours for this network`
        const country = audienceOf(account, audience)
        const res = await readRecommendation(account, country, calendarAction(account.platform, { type: "video", url: "", shape: vertical ? "tall" : "wide" }), post_id)
        if ("refused" in res) return `- ${nameOf(account)}: could not be read, try again`
        const found = res.data.recommendation
        if (!found) return `- ${nameOf(account)}: no free recommended time this week`
        const local = (at: string) => localStamp(new Date(at), found.timeZone)
        const others = found.days.filter((day) => day !== found.scheduledAt).map(local)
        return `- ${nameOf(account)} · id ${id} · audience ${country} · recommended: ${local(found.scheduledAt)}${others.length > 0 ? ` · other days: ${others.join(", ")}` : ""}`
      }))
      return say(lines.join("\n"))
    },
  )

  server.registerTool(
    "list_social_posts",
    {
      title: "List Social Posts",
      description: "List the user's drafts, scheduled posts and past posts, earliest first, with their status, time, text, link and any problem.",
      inputSchema: {
        status: z.enum(["draft", "queued", "publishing", "published", "error", "canceled"]).optional().describe("queued = scheduled."),
        from: when.optional(),
        to: when.optional(),
        undated: z.boolean().optional().describe("Only the drafts with no date."),
        limit: z.number().int().min(1).max(100).optional().describe("Default 30."),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ status, from, to, undated, limit }) => {
      const res = await readPosts({
        limit: String(limit ?? 30),
        ...(status ? { status } : {}),
        ...(from ? { from } : {}),
        ...(to ? { to } : {}),
        ...(undated ? { undated: "true" } : {}),
      })
      if ("refused" in res) return res.refused
      return say(res.data.scheduledPosts.map(postLine).join("\n") || "No posts match.")
    },
  )

  if (!passesGate(session, writeGate)) return

  server.registerTool(
    "save_social_post",
    {
      title: "Save Social Post",
      description:
        "Save a post for one or more of the user's social accounts (ids from list_social_accounts). It is saved as a DRAFT the user approves in Nodaro, unless `schedule` is true. " +
        "Works for Instagram, Facebook, YouTube, X, LinkedIn and TikTok (TikTok: drafts only). All the accounts are saved or none. After an unclear failure, call list_social_posts before trying again.",
      inputSchema: {
        accounts: z.array(z.string().uuid()).min(1).max(30),
        text: z.string().max(63_206).optional().describe("The words of the post, exactly as they should appear."),
        video_url: z.string().url().optional().describe("A video in the user's Nodaro library."),
        image_url: z.string().url().optional().describe("A picture in the user's Nodaro library, instead of a video."),
        vertical: z.boolean().optional().describe("The video is vertical: on YouTube it becomes a Short."),
        title: z.string().max(100).optional().describe("YouTube title; default: the first line of the text."),
        youtube_description: z.string().max(5000).optional().describe("Default: the text."),
        thumbnail_url: z.string().url().optional().describe("YouTube thumbnail: a picture in the user's Nodaro library. Not for a Short."),
        youtube_privacy: z.enum(["public", "unlisted", "private"]).optional().describe("Default public."),
        ai_generated: z.boolean().optional().describe("Label it as made with AI on YouTube, X, Instagram and Facebook reels. Default true."),
        paid_promotion: z.boolean().optional().describe("Disclose a paid promotion on YouTube and X: only when the user said they were paid for it."),
        instagram_collaborators: z.array(z.string()).max(3).optional().describe("Instagram usernames to invite to share the post: only ones the user named."),
        link_url: z.string().url().optional().describe("LinkedIn, without a file: show a card of this page."),
        first_comment: z.string().max(1250).optional().describe("X and LinkedIn: a comment added under the post once it is out. X charges it as another post."),
        first_comment_delay_minutes: z.number().int().min(0).max(43_200).optional().describe("Counted from when the post goes out. Default 0."),
        scheduled_at: when.optional().describe("ISO 8601 with the user's own UTC offset. A draft may leave it out."),
        recommended_time: z.boolean().optional().describe("Instead of scheduled_at: each account gets its own recommended time (see recommend_social_times)."),
        audience: audienceInput,
        schedule: z.boolean().optional().describe(`Default false (a draft). ${ONLY_IF_ASKED}`),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    },
    async (args) => {
      if (args.video_url && args.image_url) return refuse("Give video_url or image_url, not both.")
      if (args.scheduled_at && args.recommended_time) return refuse("Give scheduled_at or recommended_time, not both. Nothing was saved.")
      if (args.schedule && !args.scheduled_at && !args.recommended_time) return refuse("Scheduling needs scheduled_at or recommended_time. Nothing was saved.")
      if (args.audience && !isCountry(args.audience)) return refuse(`Unknown audience "${args.audience}". Use a code such as US, US-TX, FR or IL. Nothing was saved.`)
      const accounts = await readAccounts()
      if ("refused" in accounts) return accounts.refused

      const file: CalendarFile | null = args.video_url
        ? { type: "video", url: args.video_url, shape: args.vertical ? "tall" : "wide" }
        : args.image_url ? { type: "photo", url: args.image_url } : null
      const text = args.text ?? ""
      const settings = {
        ...(args.title ? { title: args.title } : {}),
        ...(args.youtube_description ? { description: args.youtube_description } : {}),
        ...(args.thumbnail_url ? { thumbnailUrl: args.thumbnail_url } : {}),
        ...(args.youtube_privacy ? { privacy: args.youtube_privacy } : {}),
        ...(args.ai_generated === undefined ? {} : { aiGenerated: args.ai_generated }),
        ...(args.paid_promotion ? { paidPromotion: true } : {}),
        ...(args.instagram_collaborators?.length ? { collaborators: args.instagram_collaborators } : {}),
        ...(args.link_url ? { linkUrl: args.link_url } : {}),
        ...(args.first_comment ? { firstComment: args.first_comment, firstCommentDelayMinutes: args.first_comment_delay_minutes } : {}),
      }
      const chosen = [...new Set(args.accounts)].map((id) => ({ id, account: accounts.data.connections.find((a) => a.id === id) }))
      const problems = chosen.flatMap(({ id, account }) => {
        if (!account) return [`${id}: no such connected account`]
        const waits = args.schedule ? draftReason(account.platform, text, Boolean(account.reconnect_needed), settings) : null
        const problem = fileProblem(account.platform, file) ?? (waits && WAITS[waits])
        return problem ? [`${nameOf(account)}: ${problem}`] : []
      })
      if (problems.length > 0) return refuse(`Nothing was saved.\n${problems.join("\n")}`)

      const times = new Map<string, { scheduledAt: string; timeChoice: string; audienceCountry: string }>()
      if (args.recommended_time) {
        const asked = await Promise.all(chosen.map(async ({ id, account }) => {
          const country = audienceOf(account!, args.audience)
          return { id, account: account!, country, res: await readRecommendation(account!, country, calendarAction(account!.platform, file)) }
        }))
        for (const { id, account, country, res } of asked) {
          if ("refused" in res) return res.refused
          if (!res.data.recommendation) return refuse(`Nothing was saved.\n${nameOf(account)}: no free recommended time this week. Give a scheduled_at.`)
          times.set(id, { scheduledAt: res.data.recommendation.scheduledAt, timeChoice: "recommended_48h", audienceCountry: country })
        }
      }

      const posts = chosen.map(({ id, account }) => ({
        connectionId: id,
        action: calendarAction(account!.platform, file),
        status: args.schedule ? "queued" : "draft",
        ...(times.get(id) ?? (args.scheduled_at ? { scheduledAt: args.scheduled_at, ...(args.audience ? { audienceCountry: args.audience } : {}) } : {})),
        ...(file ? { media: [{ type: file.type, url: file.url }] } : {}),
        ...calendarPayload(account!.platform, text, settings),
      }))
      if (posts.length === 1) {
        const saved = await send<{ scheduledPost: Post }>({ method: "POST", url: "/v1/social/scheduled-posts", payload: posts[0]! })
        return "refused" in saved ? saved.refused : say(outcome(saved.data.scheduledPost))
      }
      const saved = await send<{ scheduledPosts: Post[] }>({ method: "POST", url: "/v1/social/scheduled-posts/batch", payload: { posts } })
      return "refused" in saved ? saved.refused : say(saved.data.scheduledPosts.map(outcome).join("\n"))
    },
  )

  server.registerTool(
    "update_social_post",
    {
      title: "Update Social Post",
      description: "Change a draft or a scheduled post: its text, title or time, or whether it is scheduled. What is left out stays. A scheduled post stays scheduled, so its new text or time goes out by itself.",
      inputSchema: {
        post_id: z.string().uuid(),
        text: z.string().max(63_206).optional(),
        title: z.string().max(100).optional(),
        scheduled_at: when.optional().describe("ISO 8601 with the user's own UTC offset."),
        schedule: z.boolean().optional().describe(`false holds a scheduled post back as a draft. ${ONLY_IF_ASKED}`),
      },
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
    },
    async ({ post_id, text, title, scheduled_at, schedule }) => {
      const patch = {
        ...(text === undefined ? {} : { caption: text }),
        ...(title === undefined ? {} : { title }),
        ...(scheduled_at ? { scheduledAt: scheduled_at } : {}),
        ...(schedule === undefined ? {} : { status: schedule ? "queued" : "draft" }),
      }
      if (Object.keys(patch).length === 0) return refuse("Nothing to change.")

      const [drafts, queued, accounts] = await Promise.all([
        readPosts({ status: "draft", limit: "1000" }),
        readPosts({ status: "queued", limit: "1000" }),
        readAccounts(),
      ])
      if ("refused" in drafts) return drafts.refused
      if ("refused" in queued) return queued.refused
      if ("refused" in accounts) return accounts.refused
      const post = [...drafts.data.scheduledPosts, ...queued.data.scheduledPosts].find((p) => p.id === post_id)
      if (!post) return refuse("No draft or scheduled post has this id. A post that is publishing or published cannot be changed.")

      if (post.action === FIRST_COMMENT_ACTION) return refuse("A first comment cannot be changed. Cancel it with cancel_social_post.")

      const goesOut = schedule ?? post.status === "queued"
      const account = accounts.data.connections.find((a) => a.id === post.connection_id)
      if (goesOut && !calendarNetwork(post.platform)) {
        // A network this tool does not write for: only the time of a post the person already scheduled.
        const onlyMoves = post.status === "queued" && text === undefined && title === undefined
        if (!onlyMoves) return refuse("Nothing was changed: this tool only moves, holds back or cancels scheduled posts on this network.")
      } else if (goesOut) {
        const settings = { title: title ?? post.payload?.title, description: text ?? post.payload?.description }
        const waits = draftReason(post.platform, text ?? post.payload?.caption ?? "", !account || Boolean(account.reconnect_needed), settings)
        if (waits) return refuse(`Nothing was changed: ${WAITS[waits]}.`)
      }
      const saved = await send<{ scheduledPost: Post }>({ method: "PATCH", url: `/v1/social/scheduled-posts/${post_id}`, payload: { ...patch, ...youtubeText(post, text, title) } })
      return "refused" in saved ? saved.refused : say(outcome(saved.data.scheduledPost))
    },
  )

  server.registerTool(
    "cancel_social_post",
    {
      title: "Cancel Social Post",
      description: "Cancel a draft or a scheduled post the user asked to drop. It does not remove a post that is already published.",
      inputSchema: { post_id: z.string().uuid() },
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    },
    async ({ post_id }) => {
      const res = await send<{ success: true }>({ method: "DELETE", url: `/v1/social/scheduled-posts/${post_id}` })
      return "refused" in res ? res.refused : say(`Canceled ${post_id}. It will not be published.`)
    },
  )
}
