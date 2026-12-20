/**
 * What the MCP editor-session tools check before they reach the server: the
 * scopes, the id shapes and the limits of `/v1/editor-agent/internal/*`.
 *
 * Core may not import the Cloud code that owns these (`ee/lib/editor-agent/
 * keys.ts`), so they are restated here once, for every editor tool, and
 * `ee/lib/editor-agent/__tests__/mcp-tool-limits.test.ts` holds each one equal
 * to its owner's value. The server checks everything again: a tool that asked
 * for less than the server allows would only refuse sooner, never let through
 * what the server refuses.
 */

/** Reading the editor and its projects through a session. */
export const EDITOR_READ_SCOPE = "editor:read"
/** Editing through a session, and starting the paid edits the person confirms in the editor. */
export const EDITOR_WRITE_SCOPE = "editor:write"

export const SESSION_ID_PATTERN = /^eas_[0-9a-f]{32}$/
/** A batch id the server made for an agent's edit: the only batches an undo can name. */
export const BATCH_ID_PATTERN = /^b_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
/** A project id as an agent may give it (the server opens only a project of the caller's). */
export const PROJECT_REF_PATTERN = /^[A-Za-z0-9_-]{1,64}$/
/** The agent an edit is kept under in the person's history. */
export const AGENT_ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,39}$/
export const LABEL_MAX = 80
export const MAX_OPS = 200
export const MAX_ADD_ITEMS = 10
export const MAX_FRAMES = 12
export const FRAME_WIDTHS = [320, 480, 640] as const
/** Frame images one account may have stored in a clock hour. */
export const FRAME_BUDGET_PER_HOUR = 240
/** Frames commands one account may send a minute. */
export const FRAMES_COMMANDS_PER_MINUTE = 10
/** An unused link lives this long. */
export const LINK_TTL_S = 3_600
/** A session lives at most this long. */
export const SESSION_MAX_S = 86_400

/** The agents one declared crew may hold. */
export const CREW_MAX = 8
/** A crew name and role are shown cut to this many characters (the server cleans and cuts; it takes up to four times as many as sent). */
export const CREW_NAME_MAX = 24
export const CREW_ROLE_MAX = 80
/** The lanes a declared agent may rest at. */
export const CREW_HOMES = ["lane.video", "lane.audio", "lane.subtitle", "lane.text", "lane.image", "lane.adjustment"] as const
export const CREW_COLOR_PATTERN = /^#[0-9a-fA-F]{6}$/
/** A named place in the editor: a known area, dotted words and an optional id; no `/`, so never an address. */
export const SHOW_TARGET_PATTERN = /^(lane|tool|rail|panel|prop|workspace|tabs|timeline|transport|preview|media)(\.[a-z0-9-]+)+(:[A-Za-z0-9_-]{1,128})?$/
/** An item or track id, as the editor's timeline gives them. */
export const EDITOR_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/
export const SHOW_MOODS = ["working", "waiting", "done", "needs-you"] as const
export const SHOW_NOTE_MAX = 80
export const SHOW_SAY_MAX = 120
export const SHOW_HIGHLIGHTS_MAX = 8
export const SHOW_TYPED_MAX = 120
export const SHOW_GESTURE_LABEL_MAX = 40
export const SHOW_LASSO_POINTS_MAX = 200
/** The longest a show's gesture plays (before the edit it carries is applied). */
export const SHOW_DRAW_MAX_MS = 3_000
/** Shows a session may send, and crew declarations it may make, a minute. */
export const SHOWS_PER_MINUTE = 60
export const CREW_WRITES_PER_MINUTE = 10

/** What an Edit with AI run can do, by the panel's card ids, in the order the run takes them. */
export const RUN_STEPS = [
  "pauses",
  "fillers",
  "mistakes",
  "captions",
  "music",
  "broll",
  "titles",
  "picture",
  "color",
  "zoom",
  "phone",
  "layout",
  "cameras",
  "clips",
  "trailer",
  "chapters",
] as const
export const RUN_LOOKS = ["warm", "cool", "vivid", "bw"] as const
export const RUN_LAYOUTS = ["stacked", "side", "grid", "pip"] as const
export const RUN_TITLE_LOOKS = ["outline", "clean", "sticker"] as const
/** The counts a run's plan may set, each [min, max], by the route's own name of it. */
export const RUN_COUNTS = { pictureShots: [1, 6], clips: [1, 6], brollCount: [1, 40], titleCount: [1, 20] } as const
/** The longest texts a run's plan may carry. */
export const RUN_MUSIC_STYLE_MAX = 200
export const RUN_PICTURE_WHAT_MAX = 80
export const RUN_PICTURE_INSTRUCTION_MAX = 300
export const RUN_ID_PATTERN = /^run_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
export const QUOTE_ID_PATTERN = /^q_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
/** Quotes and starts a session may ask for a minute, together. */
export const RUNS_PER_MINUTE = 20
/** A quote may be started this long after it was made, once. */
export const QUOTE_TTL_S = 600

/** An export an agent started. */
export const EXPORT_ID_PATTERN = /^exp_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
/** Exports one account may start in one clock hour. */
export const EXPORTS_PER_HOUR = 10
/** The frame sizes and qualities an export takes. */
export const EXPORT_SIZES = ["project", "1080", "720"] as const
export const EXPORT_QUALITIES = ["high", "standard"] as const

/** The most projects one page of `list_editor_projects` holds, and how many when none is asked. */
export const PROJECT_LIST_MAX = 50
export const PROJECT_LIST_DEFAULT = 20
/** The longest name filter, in characters (after trimming). */
export const PROJECT_NAME_FILTER_MAX = 120
/** A name filter is printable text on one line, as the server checks it. */
export const PROJECT_NAME_FILTER_PRINTABLE = /^[^\p{C}\p{Zl}\p{Zp}]+$/u
/** A project's own id, as a page cursor names it after its time. */
export const PROJECT_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
/** The longest page cursor (`next_before`) the list takes back. */
export const PROJECT_CURSOR_MAX = 120
/** A project's name, a version's label or author, a media file's name: at most this many characters, as the server cuts them. */
export const PROJECT_TEXT_MAX_CHARS = 120
/** A media item's id in a project file (the editor's own), at most this many characters. */
export const PROJECT_MEDIA_ID_MAX_CHARS = 200
/** A media item's id in the person's Media, as a project read answers it. */
export const PROJECT_ASSET_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/
/** A media item's type, as a project read answers it: a MIME type of a media kind. */
export const PROJECT_MEDIA_TYPE_PATTERN = /^(?:video|audio|image|text|application|font|model)\/(?:(?:vnd|prs)\.[a-z0-9+-]+(?:\.[a-z0-9+-]+)*|[a-z0-9][a-z0-9+-]{0,99})$/i
/** The highest version number a project's history can hold. */
export const PROJECT_VERSION_MAX = 2_147_483_647
/** The most versions a project read lists, newest first; the rest are counted. */
export const PROJECT_VERSIONS_LISTED_MAX = 50
/** The largest project file a read answers, in bytes of JSON text once its addresses are removed. */
export const PROJECT_FILE_MAX_BYTES = 96 * 1024
/** Lists and reads of the person's projects one account may send a minute, together; and of those, reads of a file or an earlier version. */
export const PROJECT_READS_PER_MINUTE = 60
export const PROJECT_FILE_READS_PER_MINUTE = 10
