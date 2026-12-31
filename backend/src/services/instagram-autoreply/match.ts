import type { CommentEvent, MessageEvent } from "./events.js"
import type { Rule } from "./rules.js"

/**
 * Which rule answers an event. Pure. Keywords compare case-insensitively on
 * text with its spacing folded; `contains` matches a keyword as a whole word
 * or phrase anywhere, `exact` only the whole text. A rule with no keywords
 * answers everything of its kind. The first active rule in the given order
 * wins (the store returns oldest first, so a newer rule never steals an older
 * one's matches silently).
 */

export function normalizeText(text: string): string {
  return text.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim()
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
}

/** Whole word or phrase: not inside a longer word, in any script. */
function containsPhrase(text: string, phrase: string): boolean {
  const pattern = new RegExp(`(^|[^\\p{L}\\p{N}_])${escapeRegExp(phrase)}($|[^\\p{L}\\p{N}_])`, "u")
  return pattern.test(text)
}

export function keywordsMatch(rule: Pick<Rule, "keywords" | "matchMode">, text: string): boolean {
  if (rule.keywords.length === 0) return true
  const normalized = normalizeText(text)
  if (normalized.length === 0) return false
  return rule.keywords.some((raw) => {
    const keyword = normalizeText(raw)
    if (keyword.length === 0) return false
    return rule.matchMode === "exact" ? normalized === keyword : containsPhrase(normalized, keyword)
  })
}

export function ruleMatchesComment(rule: Rule, event: Pick<CommentEvent, "text" | "mediaId">): boolean {
  if (!rule.active || rule.trigger !== "comment") return false
  if (rule.mediaIds.length > 0 && (!event.mediaId || !rule.mediaIds.includes(event.mediaId))) return false
  return keywordsMatch(rule, event.text)
}

export function ruleMatchesMessage(rule: Rule, event: Pick<MessageEvent, "text">): boolean {
  if (!rule.active || rule.trigger !== "dm") return false
  return keywordsMatch(rule, event.text)
}

export function firstMatchingRule<E>(rules: readonly Rule[], event: E, matches: (rule: Rule, event: E) => boolean): Rule | null {
  return rules.find((rule) => matches(rule, event)) ?? null
}
