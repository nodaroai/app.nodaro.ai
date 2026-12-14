/**
 * What a person reads when Telegram refuses a post.
 *
 * Telegram answers a refused call with a `description` written for the bot's
 * developer ("Bad Request: failed to get HTTP URL content", "Forbidden: bot is
 * not a member of the channel chat"). Until 2026-12-14 that text was the
 * failure a person read. The sentence here is chosen by what the description
 * names, and says what the person can do; a description that names nothing
 * known reads as one plain sentence. Telegram's own words are kept for an
 * operator on one server log line, never in the failure.
 */
import { redactProviderDetail } from "../../../lib/provider-error-detail.js"

/** Telegram could not read the file at the link it was given. */
export const TELEGRAM_MEDIA_UNREADABLE_MESSAGE = "Telegram could not load the media file. Please try again."
/** The Chat ID names no chat the bot can see. */
export const TELEGRAM_CHAT_NOT_FOUND_MESSAGE =
  "Telegram could not find this chat or channel. Check the Chat ID on the node, and that the bot was added to it."
/** The bot is not in the chat, or may not post there. */
export const TELEGRAM_NOT_ALLOWED_MESSAGE =
  "The bot is not allowed to post in this Telegram chat or channel. Add it as an admin that can post messages, then try again."
/** Telegram did not accept the bot's token. */
export const TELEGRAM_TOKEN_REFUSED_MESSAGE = "Telegram did not accept the bot token. Reconnect Telegram and try again."
/** Telegram is throttling the bot. */
export const TELEGRAM_BUSY_MESSAGE = "Telegram is limiting how often this bot can post. Try again in a minute."
/** The text is longer than Telegram takes. */
export const TELEGRAM_TEXT_TOO_LONG_MESSAGE = "The text is too long for a Telegram post. Shorten it and try again."
/** The file is larger than Telegram takes. */
export const TELEGRAM_FILE_TOO_LARGE_MESSAGE = "The file is too large for Telegram. Use a smaller file."
/** Telegram could not read the text's formatting. */
export const TELEGRAM_FORMATTING_MESSAGE =
  "Telegram could not read the formatting of the text. Remove unusual symbols or tags and try again."
/** Any other refusal. */
export const TELEGRAM_REFUSED_MESSAGE = "Telegram refused the post. Check the Telegram connection and the post, then try again."

/** What a description names, most specific first. */
const SENTENCES: ReadonlyArray<readonly [RegExp, string]> = [
  [/failed to get http url content|wrong file identifier\/http url specified|wrong type of the web page content|webpage_curl_failed|webpage_media_empty/i, TELEGRAM_MEDIA_UNREADABLE_MESSAGE],
  [/chat[ _]not[ _]found/i, TELEGRAM_CHAT_NOT_FOUND_MESSAGE],
  [/not enough rights|have no rights|is not a member|bot was kicked|bot was blocked|need administrator rights|chat_write_forbidden|chat_admin_required/i, TELEGRAM_NOT_ALLOWED_MESSAGE],
  [/\bunauthorized\b/i, TELEGRAM_TOKEN_REFUSED_MESSAGE],
  [/too many requests/i, TELEGRAM_BUSY_MESSAGE],
  [/(?:message|caption) is too long|media_caption_too_long|message_too_long/i, TELEGRAM_TEXT_TOO_LONG_MESSAGE],
  [/file is too big|request entity too large/i, TELEGRAM_FILE_TOO_LARGE_MESSAGE],
  [/can't parse entities/i, TELEGRAM_FORMATTING_MESSAGE],
]

/** The sentence for Telegram's `description` of a refused call (absent or empty: the plain refusal). */
export function telegramFailureSentence(description: string | null | undefined): string {
  const words = typeof description === "string" ? description : ""
  return SENTENCES.find(([names]) => names.test(words))?.[1] ?? TELEGRAM_REFUSED_MESSAGE
}

/**
 * A refused call as the publish result's error: the sentence a person reads.
 * Telegram's own words go to one server log line with the method that was
 * refused, redacted like every provider detail (links cut to their host).
 */
export function telegramRefusal(method: string, description: string | null | undefined): string {
  const words = typeof description === "string" && description.trim() ? description : "no description"
  console.warn(`[social] Telegram refused ${method}: ${redactProviderDetail(words) ?? "no description"}`)
  return telegramFailureSentence(description)
}
