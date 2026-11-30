import { flowBaseUrl } from "../../../lib/deployment-urls.js"
import { getNotifyConfig } from "../../notifications/notify-config.js"
import { sendSlack, type SlackMessage, type SlackResult } from "../../notifications/slack-client.js"
import type { WeekNumbers } from "./numbers.js"
import { claimPost, releasePost, type WeekSummary } from "./store.js"
import { weekWords } from "./week.js"

/**
 * The week in the team's channel: the main thing, what to do, what changed and
 * a link. Counts only: no name and no address, since a channel is not the
 * admin. Posted once per week.
 */

export type PostLanguage = "en" | "he"

const LABELS = {
  en: { title: "Weekly summary", main: "The main thing", todo: "What to do this week", change: "What changed", open: "Open the full summary with example users" },
  he: { title: "סיכום שבועי", main: "הדבר הכי חשוב", todo: "מה לעשות השבוע", change: "מה השתנה", open: "לסיכום המלא, עם המשתמשים לדוגמה" },
} as const

/** Slack's own escaping of text. */
const escape = (text: string): string => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")

const n = (value: number): string => value.toLocaleString("en-US")

/** "up 8%", "2 fewer": a share when there is enough to share, else the difference. */
function changeEn(now: number, before: number): string {
  if (now === before) return "as last week"
  const diff = now - before
  if (before >= 20) return `${diff > 0 ? "up" : "down"} ${Math.round((Math.abs(diff) / before) * 100)}%`
  return `${n(Math.abs(diff))} ${diff > 0 ? "more" : "fewer"} than last week`
}

function changeHe(now: number, before: number): string {
  if (now === before) return "כמו בשבוע שעבר"
  const diff = now - before
  if (before >= 20) return `${diff > 0 ? "עלייה" : "ירידה"} של ${Math.round((Math.abs(diff) / before) * 100)} אחוז`
  const count = Math.abs(diff)
  return `${count === 1 ? "אחד" : n(count)} ${diff > 0 ? "יותר" : "פחות"} מהשבוע שעבר`
}

export function changeLine(numbers: { readonly now: WeekNumbers; readonly before: WeekNumbers }, lang: PostLanguage): string {
  const { now, before } = numbers
  return lang === "en"
    ? `${n(now.signedUp)} signed up, ${changeEn(now.signedUp, before.signedUp)}. ${n(now.paid)} paid for the first time, ${changeEn(now.paid, before.paid)}.`
    : `נרשמו ${n(now.signedUp)}, ${changeHe(now.signedUp, before.signedUp)}. שילמו בפעם הראשונה ${n(now.paid)}, ${changeHe(now.paid, before.paid)}.`
}

const TASKS = 3

/** `verbatim`: only the links we wrote are links. */
const section = (text: string) => ({ type: "section", text: { type: "mrkdwn", text, verbatim: true } })

/** Null when the week has no words yet. */
export function weekMessage(summary: WeekSummary, lang: PostLanguage, baseUrl: string): SlackMessage | null {
  const words = summary.words?.[lang]
  if (!words) return null
  const label = LABELS[lang]
  const title = `${label.title} · ${weekWords(summary.week)[lang]}`
  const tasks = words.findings.slice(0, TASKS).map((f, i) => `${i + 1}. ${escape(f.title)}`)
  return {
    text: escape(`${title}: ${words.mainTitle}`),
    blocks: [
      { type: "header", text: { type: "plain_text", text: title } },
      section(`*${label.main}*\n${escape(words.mainTitle)}`),
      ...(tasks.length > 0 ? [section(`*${label.todo}*\n${tasks.join("\n")}`)] : []),
      section(`*${label.change}*\n${escape(changeLine(summary.data.numbers, lang))}`),
      section(`<${baseUrl}/admin/weekly/${summary.week}|${label.open}>`),
    ],
    noUnfurl: true,
  }
}

export interface PostDeps {
  readonly config?: typeof getNotifyConfig
  readonly send?: (url: string, message: SlackMessage) => Promise<SlackResult>
  readonly claim?: typeof claimPost
  readonly release?: typeof releasePost
}

/** What the channel's client says when it did not even try. */
const NOT_TRIED = "slack_webhook_not_configured"

/** Whether the channel surely does not have it: it said so, or it was not sent. Without an answer it may have arrived. */
const surelyNotPosted = (sent: SlackResult): boolean => sent.status !== undefined || sent.error === NOT_TRIED

/** Posts a week once, never twice; false when there is nowhere to post it, it was posted already, or it did not surely arrive. */
export async function postWeek(summary: WeekSummary, now: number, deps: PostDeps = {}): Promise<boolean> {
  const config = await (deps.config ?? getNotifyConfig)()
  if (!config.weeklySummaryEnabled || !config.slackWebhookUrl || summary.postedAt !== null) return false
  const message = weekMessage(summary, config.weeklySummaryLanguage, flowBaseUrl())
  if (!message || !(await (deps.claim ?? claimPost)(summary.week, now))) return false
  const sent = await (deps.send ?? sendSlack)(config.slackWebhookUrl, message)
  if (sent.ok) return true
  if (surelyNotPosted(sent)) await (deps.release ?? releasePost)(summary.week)
  console.warn(`[weekly] the week could not be posted: ${sent.error ?? sent.status ?? "no reason"}`)
  return false
}
