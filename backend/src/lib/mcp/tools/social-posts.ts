import { z } from "zod"
import { calendarAction, calendarNetwork, calendarPayload, draftReason, type CalendarFile, type DraftReason } from "../../../services/social/calendar-plan.js"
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

const when = z.string().datetime({ offset: true })

interface Account {
  readonly id: string
  readonly platform: string
  readonly platform_username: string | null
  readonly display_name: string | null
  readonly reconnect_needed: boolean | null
  readonly posting_hours?: ReadonlyArray<{ days: number[]; time: string }> | null
}

interface Post {
  readonly id: string
  readonly connection_id: string | null
  readonly platform: string
  readonly status: string
  readonly scheduled_at: string | null
  readonly payload: { caption?: string; title?: string; description?: string } | null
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
  const text = (post.payload?.caption ?? "").replace(/\s+/g, " ").slice(0, 200)
  const file = post.media?.[0]?.type ?? "text only"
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

  server.registerTool(
    "list_social_accounts",
    {
      title: "List Social Accounts",
      description: "List the social accounts the user connected to Nodaro: network, name, id, usual posting hours, and whether one must be connected again. Connecting an account is done by the user in Nodaro.",
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    async () => {
      const res = await readAccounts()
      if ("refused" in res) return res.refused
      const lines = res.data.connections.map((account) => {
        const hours = (account.posting_hours ?? []).map((h) => `${h.time} on days ${h.days.join(",")}`).join("; ")
        return `- ${nameOf(account)} · id ${account.id}${account.reconnect_needed ? " · must be connected again" : ""}${hours ? ` · usual hours (0 = Sunday): ${hours}` : ""}`
      })
      return say(lines.length > 0 ? lines.join("\n") : "No social account is connected. The user connects one on the Integrations page.")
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
        youtube_privacy: z.enum(["public", "unlisted", "private"]).optional().describe("Default public."),
        ai_generated: z.boolean().optional().describe("Label it as made with AI on YouTube, X, Instagram and Facebook reels. Default true."),
        scheduled_at: when.optional().describe("ISO 8601 with the user's own UTC offset. A draft may leave it out."),
        schedule: z.boolean().optional().describe(`Default false (a draft). ${ONLY_IF_ASKED}`),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    },
    async (args) => {
      if (args.video_url && args.image_url) return refuse("Give video_url or image_url, not both.")
      if (args.schedule && !args.scheduled_at) return refuse("Scheduling needs scheduled_at. Nothing was saved.")
      const accounts = await readAccounts()
      if ("refused" in accounts) return accounts.refused

      const file: CalendarFile | null = args.video_url
        ? { type: "video", url: args.video_url, shape: args.vertical ? "tall" : "wide" }
        : args.image_url ? { type: "photo", url: args.image_url } : null
      const text = args.text ?? ""
      const settings = {
        ...(args.title ? { title: args.title } : {}),
        ...(args.youtube_privacy ? { privacy: args.youtube_privacy } : {}),
        ...(args.ai_generated === undefined ? {} : { aiGenerated: args.ai_generated }),
      }
      const chosen = [...new Set(args.accounts)].map((id) => ({ id, account: accounts.data.connections.find((a) => a.id === id) }))
      const problems = chosen.flatMap(({ id, account }) => {
        if (!account) return [`${id}: no such connected account`]
        const waits = args.schedule ? draftReason(account.platform, text, Boolean(account.reconnect_needed), settings) : null
        const problem = fileProblem(account.platform, file) ?? (waits && WAITS[waits])
        return problem ? [`${nameOf(account)}: ${problem}`] : []
      })
      if (problems.length > 0) return refuse(`Nothing was saved.\n${problems.join("\n")}`)

      const posts = chosen.map(({ id, account }) => ({
        connectionId: id,
        action: calendarAction(account!.platform, file),
        status: args.schedule ? "queued" : "draft",
        ...(args.scheduled_at ? { scheduledAt: args.scheduled_at } : {}),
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
