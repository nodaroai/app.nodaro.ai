import { Command } from "commander"
import type { ListScheduledPostsParams, SaveScheduledPostInput, ScheduledPost, SocialPostAction, UpdateScheduledPostInput } from "@nodaro/sdk/social"
import { buildClient, handleError } from "../client.js"
import { emit, success, table, type OutputOpts } from "../output.js"

interface GlobalOpts extends OutputOpts {
  profile?: string
}

interface PostOpts extends GlobalOpts {
  text?: string
  title?: string
  at?: string
  schedule?: boolean
}

/** The moment as the API takes it. A time with no offset is this computer's local time. */
export function momentOf(raw: string): string {
  const at = new Date(raw)
  if (Number.isNaN(at.getTime())) throw new Error(`--at is not a date: ${raw}`)
  return at.toISOString()
}

const describe = (post: ScheduledPost): string =>
  post.status === "queued" ? `scheduled for ${post.scheduled_at}: it publishes by itself (id ${post.id})` : `saved as a draft (id ${post.id})`

export function socialCommand(): Command {
  const cmd = new Command("social").description("your connected social accounts, and the posts waiting for them")

  cmd
    .command("accounts")
    .description("list your connected accounts")
    .option("--profile <name>")
    .option("--json")
    .action(async (opts: GlobalOpts) => {
      try {
        const accounts = await buildClient(opts.profile).social.connections()
        if (opts.json) return emit(accounts, opts)
        table(
          accounts.map((a) => ({ id: a.id, network: a.platform, name: a.display_name ?? a.platform_username ?? "", state: a.reconnect_needed ? "reconnect needed" : "ok" })),
          ["id", "network", "name", "state"],
        )
      } catch (err) {
        handleError(err)
      }
    })

  cmd
    .command("posts")
    .description("list drafts, waiting posts and past ones, earliest first")
    .option("--from <date>")
    .option("--to <date>")
    .option("--status <status>", "draft, queued, publishing, published, error or canceled")
    .option("--undated", "only the drafts that have no date")
    .option("--limit <n>", "1-1000 (default 200)")
    .option("--profile <name>")
    .option("--json")
    .action(async (opts: { from?: string; to?: string; status?: string; undated?: boolean; limit?: string } & GlobalOpts) => {
      try {
        const posts = await buildClient(opts.profile).social.posts({
          from: opts.from,
          to: opts.to,
          status: opts.status as ListScheduledPostsParams["status"],
          undated: opts.undated,
          limit: opts.limit ? Number(opts.limit) : undefined,
        })
        if (opts.json) return emit(posts, opts)
        table(
          posts.map((p) => ({ id: p.id, network: p.platform, status: p.status, at: p.scheduled_at ?? "", text: (p.payload.caption ?? "").replace(/\s+/g, " ").slice(0, 50), url: p.platform_post_url ?? "" })),
          ["id", "network", "status", "at", "text", "url"],
        )
      } catch (err) {
        handleError(err)
      }
    })

  cmd
    .command("save")
    .description("save a post for one account: a draft, unless you give --schedule")
    .requiredOption("--account <id>", "an id from `social accounts`")
    .requiredOption("--action <action>", "what the network calls it, e.g. post-tweet, post-reel, upload-video")
    .option("--text <text>", "the words of the post")
    .option("--title <title>", "a YouTube title")
    .option("--video <url>", "a video of your own library")
    .option("--image <url>", "a picture of your own library")
    .option("--at <date>", "when to publish; with no offset, this computer's local time")
    .option("--schedule", "publish by itself at --at (charged then)")
    .option("--profile <name>")
    .option("--json")
    .action(async (opts: { account: string; action: string; video?: string; image?: string } & PostOpts) => {
      try {
        if (opts.schedule && !opts.at) throw new Error("--schedule needs --at")
        if (opts.video && opts.image) throw new Error("give --video or --image, not both")
        const file = opts.video ? { type: "video" as const, url: opts.video } : opts.image ? { type: "photo" as const, url: opts.image } : undefined
        const input: SaveScheduledPostInput = {
          connectionId: opts.account,
          action: opts.action as SocialPostAction,
          status: opts.schedule ? "queued" : "draft",
          caption: opts.text,
          title: opts.title,
          ...(file ? { media: [file] } : {}),
          ...(opts.at ? { scheduledAt: momentOf(opts.at) } : {}),
        }
        const post = await buildClient(opts.profile).social.savePost(input)
        if (opts.json) return emit(post, opts)
        success(describe(post))
      } catch (err) {
        handleError(err)
      }
    })

  cmd
    .command("update <id>")
    .description("change a draft or a waiting post; what you leave out stays as it is")
    .option("--text <text>")
    .option("--title <title>")
    .option("--at <date>", "the new time")
    .option("--schedule", "let a draft publish by itself at its time")
    .option("--draft", "hold a waiting post back")
    .option("--profile <name>")
    .option("--json")
    .action(async (id: string, opts: { draft?: boolean } & PostOpts) => {
      try {
        if (opts.schedule && opts.draft) throw new Error("give --schedule or --draft, not both")
        const status = opts.schedule ? "queued" : opts.draft ? "draft" : undefined
        const input: UpdateScheduledPostInput = {
          ...(opts.text === undefined ? {} : { caption: opts.text }),
          ...(opts.title === undefined ? {} : { title: opts.title }),
          ...(opts.at ? { scheduledAt: momentOf(opts.at) } : {}),
          ...(status ? { status } : {}),
        }
        if (Object.keys(input).length === 0) throw new Error("nothing to change: give --text, --title, --at, --schedule or --draft")
        const post = await buildClient(opts.profile).social.updatePost(id, input)
        if (opts.json) return emit(post, opts)
        success(describe(post))
      } catch (err) {
        handleError(err)
      }
    })

  cmd
    .command("cancel <id>")
    .description("cancel a draft or a waiting post")
    .option("--profile <name>")
    .action(async (id: string, opts: GlobalOpts) => {
      try {
        await buildClient(opts.profile).social.cancelPost(id)
        success(`canceled ${id}`)
      } catch (err) {
        handleError(err)
      }
    })

  return cmd
}
