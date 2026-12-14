/**
 * The limits of the person's editor projects read by an agent
 * (`EDITOR_AGENT_FEATURES` lists `projects`). Pure constants, read by the
 * routes and the refusals alike; the MCP tools keep their own copy of what
 * their inputs take.
 */

/** Lists and reads of the person's projects one account's agents may send a minute, together. */
export const PROJECT_READS_PER_MINUTE = 60
/** Of those, reads of a project's file or of an earlier version (each rebuilt or walked whole) a minute. */
export const PROJECT_FILE_READS_PER_MINUTE = 10
/** The most projects one page of the list holds, and how many when none is asked. */
export const PROJECT_LIST_MAX = 50
export const PROJECT_LIST_DEFAULT = 20
/** The longest name filter, in characters. */
export const PROJECT_NAME_FILTER_MAX = 120
/**
 * The most rows a name-filtered page reads to match: more than the live
 * projects one person may hold (500), so a filtered list reads every project;
 * a read cut here still answers where to go on from. They are read
 * `PROJECT_LIST_PAGE` at a time, stopping once the page is full.
 */
export const PROJECT_LIST_SCAN = 1_000
export const PROJECT_LIST_PAGE = 100
/** The versions a project read lists, newest first; the rest are counted. */
export const PROJECT_VERSIONS_LISTED_MAX = 50
/** How long a read of stored bytes waits for its account's turn while another read of the account's runs, before it is refused `busy`. */
export const PROJECT_READ_TURN_WAIT_MS = 3_000
/** The media summaries kept by content hash, per instance (each at most the 50 listed media items). */
export const PROJECT_MEDIA_SUMMARIES_KEPT = 256
