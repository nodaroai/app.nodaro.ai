/**
 * The settings and fixed sizes of the stored-file-names filler (filler.ts).
 *
 * The database keeps, for every settled job, workflow run and app run, the
 * names of our stored files the row holds (migration 884: `stored_file_names`,
 * and `file_names_unread` for rows not read yet). The filler reads the unread
 * rows a page at a time and records their names. These numbers bound how much
 * it reads per call and per pass. Two of them are written in the database's
 * functions too and held equal by a test: the small-row size (the database
 * hands out at most one larger row at a time across every process, and gives
 * the same one slot to a small row a whole read could not fit) and the
 * stored ceiling (a row stored larger is recorded `too_large` without being
 * read, and the deletion lookup never casts it either).
 *
 * The rest are environment settings (docs/deployment.md). An invalid value is
 * the default, never an error: the filler is background work.
 */

/**
 * A row stored under this many bytes is small: read with others. The database's "large" rows start here (884's page,
 * which hands out at most one large row at a time and says which one it handed out large: the filler reads the
 * page's lane, so that a row marked to be read as large, whatever its stored size, takes the same one slot).
 */
export const SMALL_ROW_STORED_BYTES = 65_536
/** Small rows are read together up to this many stored bytes per call. */
export const SMALL_BATCH_STORED_BYTES = 262_144
/** A row stored past this is recorded too large without being read. */
export const MAX_STORED_BYTES = 2_097_152
/**
 * A large row is read this many bytes of text at a time (`file_names_texts`'
 * slices): each slice's names are taken as it arrives, and only the names are
 * kept, so one row's text is never held whole.
 */
export const SLICE_BYTES = 8 * 1024 * 1024
/** Rows claimed per page call. */
export const PAGE = 200
/** How long a claimed row stays claimed: no other pass, here or in another process, takes it meanwhile. */
export const LEASE_SECONDS = 600
/** The places whose rows can name a file. */
export const STORED_FILE_NAME_PLACES = ["jobs", "workflow_executions", "app_runs"] as const
export type StoredFileNamePlace = (typeof STORED_FILE_NAME_PLACES)[number]

export interface StoredFileNamesSettings {
  /** `STORED_FILE_NAMES_FILLER`: `off` pauses the filler; anything else runs it. */
  enabled: boolean
  /** `STORED_FILE_NAMES_INTERVAL_MS`: time between passes. */
  intervalMs: number
  /** `STORED_FILE_NAMES_PAUSE_MS`: a pause before each database call of a pass but its first. */
  pauseMs: number
  /** `STORED_FILE_NAMES_PASS_STORED_BYTES`: one pass stops claiming once it has claimed this many stored bytes. */
  passStoredBytes: number
  /** `STORED_FILE_NAMES_MAX_TEXT_BYTES`: a row whose text is longer is recorded too large. */
  maxTextBytes: number
}

const MiB = 1024 * 1024

const DEFAULTS: StoredFileNamesSettings = {
  enabled: true,
  intervalMs: 30_000,
  pauseMs: 100,
  passStoredBytes: 64 * MiB,
  maxTextBytes: 64 * MiB,
}

/** An integer in [min, max] written in decimal, or the default. */
function integer(value: string | undefined, fallback: number, min: number, max: number): number {
  if (value === undefined) return fallback
  const text = value.trim()
  if (!/^\d+$/.test(text)) return fallback
  const n = Number(text)
  return Number.isSafeInteger(n) && n >= min && n <= max ? n : fallback
}

/** The filler's settings from `env` (invalid values are the defaults). */
export function storedFileNamesSettings(env: NodeJS.ProcessEnv | Record<string, string | undefined> = process.env): StoredFileNamesSettings {
  return {
    enabled: env.STORED_FILE_NAMES_FILLER?.trim().toLowerCase() !== "off",
    // At least a second between passes, at most a day.
    intervalMs: integer(env.STORED_FILE_NAMES_INTERVAL_MS, DEFAULTS.intervalMs, 1_000, 86_400_000),
    pauseMs: integer(env.STORED_FILE_NAMES_PAUSE_MS, DEFAULTS.pauseMs, 0, 60_000),
    passStoredBytes: integer(env.STORED_FILE_NAMES_PASS_STORED_BYTES, DEFAULTS.passStoredBytes, 1, Number.MAX_SAFE_INTEGER),
    // One row's text, its JSON answer and its parse must fit the worker's heap (1024 MB) together.
    maxTextBytes: integer(env.STORED_FILE_NAMES_MAX_TEXT_BYTES, DEFAULTS.maxTextBytes, 1, 256 * MiB),
  }
}
