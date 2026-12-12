// @vitest-environment node
/**
 * The names a deployment that hides its provider details keeps out of the text
 * the app shows: the server's rule, mirrored (replaceProviderNames), and the
 * phrase-dropping read for copy and labels, where "the provider" would read
 * worse than saying nothing.
 */
import { describe, it, expect } from "vitest"
import { MODEL_CATALOG } from "@nodaro/shared/model-catalog"
import {
  PROVIDER_NAME_STAND_IN,
  labelWithoutProviderMentions,
  namesHiddenProvider,
  replaceProviderNames,
  withoutProviderMentions,
} from "../provider-names"

describe("replaceProviderNames — the server's rule", () => {
  it.each([
    ["KIE task failed: timeout", "The provider task failed: timeout"],
    ["fal request failed (req-1): bad input", "The provider request failed (req-1): bad input"],
    ["Replicate prediction failed", "The provider prediction failed"],
    ["the KIE.ai account balance is exhausted", "the provider account balance is exhausted"],
    ["Upload to https://api.kie.ai/api/v1/file failed", "Upload to the provider failed"],
    ["fetch tempfile.aiquickdraw.com/x.png failed", "fetch the provider/x.png failed"],
    ["Runs direct on Replicate.", "Runs direct on the provider."],
    ["Done. KIE said no.", "Done. The provider said no."],
    ["Apify actor failed", "The provider actor failed"],
    ["served from v3.fal.media/files/a.mp4", "served from the provider/files/a.mp4"],
  ])("%s", (text, expected) => {
    expect(replaceProviderNames(text)).toBe(expected)
  })

  it.each([
    "model runway-kie is off; kie_task x",
    "ElevenLabs v3 could not voice this; Gemini answered empty",
    "connect nodaro.ai under Integrations",
    "the footage falls back to a still",
  ])("leaves %s as it is, the same string", (text) => {
    expect(replaceProviderNames(text)).toBe(text)
  })
})

describe("namesHiddenProvider", () => {
  it.each([
    ["MMAudio (Replicate)", true],
    ["fetched from apify.com", true],
    ["a link to fal.run", true],
    ["model runway-kie", false],
    ["Anthropic's own API", false],
    ["connect nodaro.ai", false],
  ])("%s → %s", (text, names) => {
    expect(namesHiddenProvider(text)).toBe(names)
  })
})

describe("withoutProviderMentions — a sentence the app wrote", () => {
  it.each([
    ["MMAudio (Replicate)", "MMAudio"],
    ["Powered by Roop (Replicate) — {credits} {unit} per run.", "Powered by Roop — {credits} {unit} per run."],
    ["Fetched directly (no Apify). Emits an array of {fields}.", "Fetched directly. Emits an array of {fields}."],
    [
      "Connect a video and an audio track to dub the footage with sync.so v3 (fal.ai). Billed per second of output.",
      "Connect a video and an audio track to dub the footage with sync.so v3. Billed per second of output.",
    ],
    [
      "My own providers (KIE, Replicate…) run what they can; nodaro.ai fills the gaps.",
      "My own providers run what they can; nodaro.ai fills the gaps.",
    ],
    [
      "KIE.ai, Replicate, ElevenLabs and the other model providers this install can use.",
      "ElevenLabs and the other model providers this install can use.",
    ],
    // A name with no phrase to drop reads as the stand-in, as the server writes it.
    ["Runs direct on Replicate.", "Runs direct on the provider."],
    ["KIE said no.", "The provider said no."],
  ])("en: %s", (text, expected) => {
    expect(withoutProviderMentions(text)).toBe(expected)
  })

  it.each([
    ["he", "MMAudio של Replicate", "MMAudio"],
    ["he", "נמשך ישירות (ללא Apify). מחזיר מערך של {fields}.", "נמשך ישירות. מחזיר מערך של {fields}."],
    ["de", "Meine eigenen Anbieter (KIE, Replicate…) führen aus, was sie können.", "Meine eigenen Anbieter führen aus, was sie können."],
    ["es", "Con tecnología de Roop (Replicate): {credits} {unit} por ejecución.", "Con tecnología de Roop: {credits} {unit} por ejecución."],
    ["ja", "動画とオーディオトラックを接続すると、sync.so v3（fal.ai）で映像を吹き替えます。", "動画とオーディオトラックを接続すると、sync.so v3 で映像を吹き替えます。"],
    ["ja", "技術提供：Roop（Replicate）。1 回の実行につき {credits} {unit}。", "技術提供：Roop。1 回の実行につき {credits} {unit}。"],
    ["ja", "自分のプロバイダー（KIE、Replicate など）で実行できるものはそちらで実行します。", "自分のプロバイダーで実行できるものはそちらで実行します。"],
    ["ja", "KIE.ai、Replicate、ElevenLabs など、この環境で使用できるモデルプロバイダーのキーです。", "ElevenLabs など、この環境で使用できるモデルプロバイダーのキーです。"],
    ["ko", "내 공급자(KIE, Replicate…)로 실행할 수 있는 것은 직접 실행합니다.", "내 공급자로 실행할 수 있는 것은 직접 실행합니다."],
    ["ko", "이 설치 환경에서 사용할 수 있는 KIE.ai, Replicate, ElevenLabs 등 모델 공급자의 키입니다.", "이 설치 환경에서 사용할 수 있는 ElevenLabs 등 모델 공급자의 키입니다."],
    ["ko", "기술 제공: Roop(Replicate) — 실행당 {credits} {unit}.", "기술 제공: Roop — 실행당 {credits} {unit}."],
  ])("%s: %s", (_locale, text, expected) => {
    expect(withoutProviderMentions(text)).toBe(expected)
  })

  it("returns a text that names none as it is, the same string", () => {
    const text = "On Claude models, choosing an effort runs the call on Anthropic's own API."
    expect(withoutProviderMentions(text)).toBe(text)
  })
})

describe("labelWithoutProviderMentions — a label or a model's description", () => {
  it.each([
    ["Runway (via KIE)", "Runway"],
    ["BFL Flux 2 9B via Replicate — fast", "BFL Flux 2 9B — fast"],
    ["Multi-image Flux Kontext via Replicate — up to 4 refs", "Multi-image Flux Kontext — up to 4 refs"],
    ["KIE flexible resolution, 480p–720p", "Flexible resolution, 480p–720p"],
    ["fal.ai sync.so v3 dubbing. Video input, billed per second.", "sync.so v3 dubbing. Video input, billed per second."],
    ["Synchronisation mit fal.ai sync.so v3. Videoeingabe, Abrechnung pro Sekunde.", "Synchronisation mit sync.so v3. Videoeingabe, Abrechnung pro Sekunde."],
    ["BFL Flux 2 9B vía Replicate: rápido", "BFL Flux 2 9B: rápido"],
    ["KIE con resolución flexible, 480p–720p", "Con resolución flexible, 480p–720p"],
    ["BFL Flux 2 9B דרך Replicate — מהיר", "BFL Flux 2 9B — מהיר"],
    ["KIE ברזולוציה גמישה, 480p–720p", "ברזולוציה גמישה, 480p–720p"],
    ["BFL Flux 2 9B（Replicate 経由）：高速", "BFL Flux 2 9B：高速"],
    ["KIE の柔軟な解像度、480p〜720p", "柔軟な解像度、480p〜720p"],
    ["fal.ai sync.so v3 による吹き替え。動画入力、秒単位の課金。", "sync.so v3 による吹き替え。動画入力、秒単位の課金。"],
    ["Replicate를 통한 BFL Flux 2 9B — 빠른 속도", "BFL Flux 2 9B — 빠른 속도"],
    ["KIE 유연한 해상도, 480p–720p", "유연한 해상도, 480p–720p"],
    ["Dublagem fal.ai sync.so v3. Entrada de vídeo, cobrada por segundo.", "Dublagem sync.so v3. Entrada de vídeo, cobrada por segundo."],
    // The phrases the server drops from the model text it serves (discoveryText).
    ["Runway Gen-3 routed through KIE. 5/10s at 720p/1080p.", "Runway Gen-3. 5/10s at 720p/1080p."],
    ["Open Flux 2 9B from BFL — fast. Runs direct on Replicate.", "Open Flux 2 9B from BFL — fast."],
    ["Runs direct on Replicate. Open weights, fast.", "Open weights, fast."],
    ["Flux Fill hosted on fal.ai: masked inpainting", "Flux Fill: masked inpainting"],
    ["Stem separation using Demucs on Replicate.", "Stem separation using Demucs."],
    ["Flux Fill on Replicate's GPUs", "Flux Fill on GPUs"],
    ["Calls Replicate black-forest-labs/flux-fill-pro", "Calls black-forest-labs/flux-fill-pro"],
  ])("%s", (text, expected) => {
    expect(labelWithoutProviderMentions(text)).toBe(expected)
  })

  it("a text that only says where a model runs keeps the stand-in rather than going blank", () => {
    expect(labelWithoutProviderMentions("Runs direct on Replicate.")).toBe("Runs direct on the provider.")
  })

  it("a sentence keeps the longer phrases: only a model's text loses them", () => {
    expect(withoutProviderMentions("Generations are routed through KIE.")).toBe("Generations are routed through the provider.")
  })

  it("a label that is nothing but a name keeps the stand-in rather than going blank", () => {
    expect(labelWithoutProviderMentions("Replicate")).toBe("The provider")
  })

  it("returns a label that names none as it is, the same string", () => {
    const label = "Flux 2 Klein (Open)"
    expect(labelWithoutProviderMentions(label)).toBe(label)
  })
})

/**
 * The editor shows a catalog model's name and description only through
 * lib/catalog-model-text.ts (held by catalog-model-text-sites.test.ts), which
 * reads them with the label rule. The catalog is written for the platform and
 * may say which provider serves a model ("Runway (via KIE)"); the rule has to
 * leave that out by dropping the phrase, never by writing the stand-in into a
 * model's name ("Runway (via the provider)" says the model is routed).
 */
describe("the model catalog's names and descriptions, read with the label rule", () => {
  const texts = Object.entries(MODEL_CATALOG).flatMap(([id, model]) => [
    { id, field: "label", text: model.label },
    { id, field: "description", text: model.description },
  ])
  const naming = texts.filter(({ text }) => namesHiddenProvider(text))

  it("the catalog still names a provider somewhere (guard against a vacuous pass)", () => {
    expect(naming.map(({ id, field }) => `${id}.${field}`)).toContain("runway-kie.label")
  })

  it("lose every provider they name without the stand-in taking its place", () => {
    const standIn = new RegExp(PROVIDER_NAME_STAND_IN, "i")
    const leftovers = naming
      .map(({ id, field, text }) => ({ at: `${id}.${field}`, shown: labelWithoutProviderMentions(text) }))
      .filter(({ shown }) => standIn.test(shown) || namesHiddenProvider(shown))
    expect(leftovers).toEqual([])
  })

  it("are unchanged where they name no provider, the same string", () => {
    for (const { id, field, text } of texts.filter((t) => !namesHiddenProvider(t.text))) {
      expect(labelWithoutProviderMentions(text), `${id}.${field}`).toBe(text)
    }
  })
})
