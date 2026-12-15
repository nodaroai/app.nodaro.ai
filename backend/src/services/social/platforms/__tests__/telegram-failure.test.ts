import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import {
  TELEGRAM_BUSY_MESSAGE,
  TELEGRAM_CHAT_NOT_FOUND_MESSAGE,
  TELEGRAM_FILE_TOO_LARGE_MESSAGE,
  TELEGRAM_FORMATTING_MESSAGE,
  TELEGRAM_MEDIA_UNREADABLE_MESSAGE,
  TELEGRAM_NOT_ALLOWED_MESSAGE,
  TELEGRAM_REFUSED_MESSAGE,
  TELEGRAM_TEXT_TOO_LONG_MESSAGE,
  TELEGRAM_TOKEN_REFUSED_MESSAGE,
  telegramFailureSentence,
  telegramRefusal,
} from "../telegram-failure.js"
import { telegramPublisher } from "../telegram.js"

describe("telegramFailureSentence", () => {
  it.each([
    // What production showed a person on 2026-12-14, as the failure itself.
    ["Bad Request: failed to get HTTP URL content", TELEGRAM_MEDIA_UNREADABLE_MESSAGE],
    ["Bad Request: wrong file identifier/HTTP URL specified", TELEGRAM_MEDIA_UNREADABLE_MESSAGE],
    ["Bad Request: wrong type of the web page content", TELEGRAM_MEDIA_UNREADABLE_MESSAGE],
    ["Bad Request: chat not found", TELEGRAM_CHAT_NOT_FOUND_MESSAGE],
    ["CHAT_NOT_FOUND", TELEGRAM_CHAT_NOT_FOUND_MESSAGE],
    ["Forbidden: bot is not a member of the channel chat", TELEGRAM_NOT_ALLOWED_MESSAGE],
    ["Bad Request: not enough rights to send photos to the chat", TELEGRAM_NOT_ALLOWED_MESSAGE],
    ["Forbidden: bot was kicked from the supergroup chat", TELEGRAM_NOT_ALLOWED_MESSAGE],
    ["Bad Request: need administrator rights in the channel chat", TELEGRAM_NOT_ALLOWED_MESSAGE],
    ["Unauthorized", TELEGRAM_TOKEN_REFUSED_MESSAGE],
    ["Too Many Requests: retry after 35", TELEGRAM_BUSY_MESSAGE],
    ["Bad Request: message is too long", TELEGRAM_TEXT_TOO_LONG_MESSAGE],
    ["Bad Request: message caption is too long", TELEGRAM_TEXT_TOO_LONG_MESSAGE],
    ["Bad Request: file is too big", TELEGRAM_FILE_TOO_LARGE_MESSAGE],
    ["Request Entity Too Large", TELEGRAM_FILE_TOO_LARGE_MESSAGE],
    ["Bad Request: can't parse entities: Unsupported start tag \"x\" at byte offset 4", TELEGRAM_FORMATTING_MESSAGE],
    ["Bad Request: something Telegram adds next year", TELEGRAM_REFUSED_MESSAGE],
    ["", TELEGRAM_REFUSED_MESSAGE],
    [undefined, TELEGRAM_REFUSED_MESSAGE],
    [null, TELEGRAM_REFUSED_MESSAGE],
  ])("%j", (description, sentence) => {
    expect(telegramFailureSentence(description)).toBe(sentence)
  })

  it("no sentence repeats Telegram's own words", () => {
    for (const description of ["Bad Request: failed to get HTTP URL content", "Forbidden: bot is not a member of the channel chat", "Bad Request: something else"]) {
      expect(telegramFailureSentence(description)).not.toMatch(/Bad Request|Forbidden|HTTP URL/)
    }
  })
})

describe("a refused call", () => {
  const realFetch = globalThis.fetch
  let warn: ReturnType<typeof vi.spyOn>
  beforeEach(() => {
    warn = vi.spyOn(console, "warn").mockImplementation(() => {})
  })
  afterEach(() => {
    globalThis.fetch = realFetch
    warn.mockRestore()
  })

  it("keeps Telegram's words on one server log line, with the method, and answers the sentence", () => {
    expect(telegramRefusal("sendPhoto", "Bad Request: failed to get HTTP URL content")).toBe(TELEGRAM_MEDIA_UNREADABLE_MESSAGE)
    expect(warn).toHaveBeenCalledTimes(1)
    expect(warn.mock.calls[0]?.[0]).toBe("[social] Telegram refused sendPhoto: Bad Request: failed to get HTTP URL content")
  })

  it("a refusal with no description still logs and answers the plain refusal", () => {
    expect(telegramRefusal("sendMessage", undefined)).toBe(TELEGRAM_REFUSED_MESSAGE)
    expect(warn.mock.calls[0]?.[0]).toBe("[social] Telegram refused sendMessage: no description")
  })

  it("the publisher's result carries the sentence, never the description", async () => {
    globalThis.fetch = vi.fn(async () => ({
      ok: false,
      json: async () => ({ ok: false, error_code: 400, description: "Bad Request: failed to get HTTP URL content" }),
    }) as Response) as typeof fetch

    const result = await telegramPublisher.publish(
      "bot-token",
      { action: "send-photo", caption: "hi", mediaUrl: "https://cdn.example.com/a.png" } as never,
      { chatId: "@channel" },
    )
    expect(result).toEqual({ success: false, error: TELEGRAM_MEDIA_UNREADABLE_MESSAGE })
  })
})
