/**
 * The price row a video's price per second is read from: the one rule of the
 * server's formulas (a run with a reference video, Generate Video Pro, Edit
 * Video Pro) and of the editor's estimate.
 *
 * Such a run costs the row's price ÷ the row's seconds × the seconds it is
 * billed, rounded up once, so the row has to hold the model's exact rate. Most
 * models' 8-second row does. One that was rounded up to a whole price does not:
 * every second of the run would pay its rounding again. Those models have a
 * rate row of 2,000 seconds beside their rows for each length.
 */
import { isMinimaxH3Provider, normalizeMinimaxH3Resolution } from "@nodaro/shared/models"

/** The seconds a rate row prices: the fewest that make every rate read from one a whole number of credits. */
const RATE_ROW_SECONDS = 2000

/** The models with a rate row, and the runs that read it: every run priced by the second, or only one with a reference video. */
const RATE_ROW_RUNS: Readonly<Record<string, "every" | "reference">> = {
  "seedance-2-fast": "every",
  "seedance-2-mini": "every",
  "seedance-2-6": "reference",
  "seedance-2-6-flash": "reference",
}

export interface VideoSecondRateRow {
  /** The price row's id. */
  readonly id: string
  /** The seconds its price covers. */
  readonly seconds: number
}

/**
 * Whether `id` is a rate row: the price of thousands of seconds, which a run's
 * billed seconds are multiplied by. Never the price of a run, so nothing that
 * reads the prices of a model's runs (a "from" price, an audit) counts it.
 */
export function isVideoSecondRateRow(id: string): boolean {
  return RATE_ROW_ID.test(id)
}
const RATE_ROW_ID = /:per-\d{4,}s$/

/** The row a second of `provider` at `resolution` is priced from, with a reference video or without one. */
export function videoSecondRateRow(provider: string, resolution: string, withReference: boolean): VideoSecondRateRow {
  // MiniMax H3's rows name only its smaller size, and a reference video is billed at the same rate.
  if (isMinimaxH3Provider(provider)) {
    return { id: `${provider}:8s${normalizeMinimaxH3Resolution(resolution) === "768P" ? ":768p" : ""}`, seconds: 8 }
  }
  const size = `${resolution}${withReference ? "-ref" : ""}`
  const runs = RATE_ROW_RUNS[provider]
  return runs === "every" || (runs === "reference" && withReference)
    ? { id: `${provider}:${size}:per-${RATE_ROW_SECONDS}s`, seconds: RATE_ROW_SECONDS }
    : { id: `${provider}:8s:${size}`, seconds: 8 }
}
