/**
 * Image mentions in a KIE video prompt — pure, no I/O.
 *
 * The platform numbers a request's reference images `@image_N` in the prompt
 * (and a cast member's mention points at the seat their image occupies). A
 * model whose request body does not carry those images has nothing for the
 * mention to point at, so it loses its `@` and reaches the model as plain
 * words. Grok Imagine Video 1.5 keeps the one mention its body does carry;
 * PixVerse V6 Max, which takes no reference images, keeps none.
 */

/** `@image_N`, `@imageN`, `@image(N)` — every spelling of an image mention. */
const IMAGE_MENTION = /@(image(?:_\d+|\(\d+\)|\d+))(?![\p{L}\p{N}_])/giu

/** The same three spellings of a video and of an audio mention (`@video_1`, `@Video1`, `@audio(2)`), any case. */
const VIDEO_MENTION = /@(video(?:_\d+|\(\d+\)|\d+))(?![\p{L}\p{N}_])/giu
const AUDIO_MENTION = /@(audio(?:_\d+|\(\d+\)|\d+))(?![\p{L}\p{N}_])/giu

/**
 * Drop the `@` from every image mention the request body does not carry.
 * `carried` names the ones it does, by the mention's word (`image1`).
 */
export function neutralizeImageMentions(prompt: string, carried: (word: string) => boolean = () => false): string {
  return prompt.replace(IMAGE_MENTION, (whole, word: string) => (carried(word) ? whole : word))
}

/**
 * Write every image mention the way the model addresses its images: the
 * platform's `@image_N` means nothing to a model that reads plain `image N`.
 * `spell` is that model's ordinal (`imageBindingFor(syntax).ordinal`).
 */
export function respellImageMentions(prompt: string, spell: (n: number) => string): string {
  return prompt.replace(IMAGE_MENTION, (_whole, word: string) => spell(Number(/\d+/.exec(word)?.[0])))
}

/** How a model names one kind of reference, and how many of that kind the request sends. */
export interface MentionSpelling {
  /** The model's ordinal for the kind (`mediaOrdinalsFor(syntax)`). */
  readonly spell: (n: number) => string
  /** How many of the kind the body sends: a mention past it points at nothing and loses its `@`. */
  readonly count: number
}

/**
 * Write every image, video and audio mention the way the model addresses its
 * references (Muse Video 2.0: `@Image1` / `@Video1` / `@Audio1`, numbered in
 * array order and case-sensitive), whichever spelling the prompt carries — the
 * platform's `@image_N`, or the model's own typed in any case. A mention of a
 * reference the body does not send (`n` past its kind's `count`, or a kind the
 * model names no ordinal for) loses its `@` and reaches the model as words.
 */
export function respellMediaMentions(
  prompt: string,
  spellings: { readonly image: MentionSpelling; readonly video?: MentionSpelling; readonly audio?: MentionSpelling },
): string {
  const apply = (text: string, pattern: RegExp, spelling: MentionSpelling | undefined) =>
    text.replace(pattern, (_whole, word: string) => {
      const n = Number(/\d+/.exec(word)?.[0])
      return spelling && n >= 1 && n <= spelling.count ? spelling.spell(n) : word
    })
  return apply(apply(apply(prompt, IMAGE_MENTION, spellings.image), VIDEO_MENTION, spellings.video), AUDIO_MENTION, spellings.audio)
}

/**
 * The platform's spelling (`@image_N` / `@video_N` / `@audio_N`) of every
 * mention a model's own syntax wrote — what the alternate route's request
 * carries (its tokens are the platform's). A mention that lost its `@` stays
 * words.
 */
export function platformMediaMentions(prompt: string): string {
  const platform = (kind: string) => (_whole: string, word: string) => `@${kind}_${Number(/\d+/.exec(word)?.[0])}`
  return prompt
    .replace(IMAGE_MENTION, platform("image"))
    .replace(VIDEO_MENTION, platform("video"))
    .replace(AUDIO_MENTION, platform("audio"))
}
