import type { MessageKey } from "@/lib/i18n"
import type {
  AutoReplyChannel,
  AutoReplyMatchMode,
  AutoReplyRule,
  AutoReplyRuleInput,
  AutoReplyTrigger,
} from "@/lib/instagram-autoreply-api"

/** The limits the server enforces, mirrored so the form says what is wrong before a round trip. */
export const RULE_LIMITS = {
  name: 80,
  keywords: 20,
  keyword: 50,
  mediaIds: 50,
  publicReply: 2200,
  dmText: 1000,
  buttonTitle: 20,
} as const

export interface RuleFormState {
  readonly name: string
  readonly channel: AutoReplyChannel
  readonly trigger: AutoReplyTrigger
  readonly keywordsText: string
  readonly matchMode: AutoReplyMatchMode
  readonly mediaIdsText: string
  readonly publicReply: string
  readonly dmText: string
  readonly buttonOn: boolean
  readonly buttonTitle: string
  readonly buttonUrl: string
  readonly active: boolean
}

export function formFromRule(rule: AutoReplyRule | null): RuleFormState {
  return {
    name: rule?.name ?? "",
    channel: rule?.channel ?? "instagram",
    trigger: rule?.trigger ?? "comment",
    keywordsText: rule ? rule.keywords.join(", ") : "",
    matchMode: rule?.matchMode ?? "contains",
    mediaIdsText: rule ? rule.mediaIds.join(", ") : "",
    publicReply: rule?.publicReply ?? "",
    dmText: rule?.dmText ?? "",
    buttonOn: rule?.dmButton != null,
    buttonTitle: rule?.dmButton?.title ?? "",
    buttonUrl: rule?.dmButton?.url ?? "",
    active: rule?.active ?? true,
  }
}

/** Comma- or newline-separated text to a list without blanks or repeats. */
export function splitList(text: string): string[] {
  const items = text.split(/[,\n]/).map((s) => s.trim()).filter((s) => s.length > 0)
  return Array.from(new Set(items))
}

function isHttpsUrl(value: string): boolean {
  try {
    return new URL(value).protocol === "https:"
  } catch {
    return false
  }
}

/** The first problem with the form, as a dictionary key, or null when it can be saved. */
export function validateRuleForm(state: RuleFormState, facebookConnected = true): MessageKey | null {
  if (state.channel === "facebook" && !facebookConnected) return "igAuto.fbNeedPage"
  const name = state.name.trim()
  if (name.length === 0 || name.length > RULE_LIMITS.name) return "igAuto.errName"
  const keywords = splitList(state.keywordsText)
  if (keywords.length > RULE_LIMITS.keywords || keywords.some((k) => k.length > RULE_LIMITS.keyword)) {
    return "igAuto.errKeywords"
  }
  if (state.trigger === "comment" && splitList(state.mediaIdsText).length > RULE_LIMITS.mediaIds) {
    return "igAuto.errMediaIds"
  }
  if (state.trigger === "comment" && state.publicReply.trim().length > RULE_LIMITS.publicReply) {
    return "igAuto.errPublicReply"
  }
  const dm = state.dmText.trim()
  if (dm.length === 0 || dm.length > RULE_LIMITS.dmText) return "igAuto.errDmText"
  if (state.buttonOn) {
    const title = state.buttonTitle.trim()
    if (title.length === 0 || title.length > RULE_LIMITS.buttonTitle || !isHttpsUrl(state.buttonUrl.trim())) {
      return "igAuto.errButton"
    }
  }
  return null
}

/** The body POST /rules takes. Fields that only apply to comments are cleared for a message rule. */
export function ruleInputFromForm(state: RuleFormState, connectionId: string): AutoReplyRuleInput {
  const isComment = state.trigger === "comment"
  const publicReply = state.publicReply.trim()
  return {
    connectionId,
    name: state.name.trim(),
    channel: state.channel,
    trigger: state.trigger,
    keywords: splitList(state.keywordsText),
    matchMode: state.matchMode,
    mediaIds: isComment ? splitList(state.mediaIdsText) : [],
    publicReply: isComment && publicReply.length > 0 ? publicReply : null,
    dmText: state.dmText.trim(),
    dmButton: state.buttonOn ? { title: state.buttonTitle.trim(), url: state.buttonUrl.trim() } : null,
    active: state.active,
  }
}
