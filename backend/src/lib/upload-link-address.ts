// @reads-none names an address shape; reads no file
/**
 * How an MCP upload link is handed out and sent (`request_*_upload`,
 * `upload_*_widget`, routes/upload-handoff.ts).
 *
 * The link's token rides the address's FRAGMENT, `<base>/v1/upload-page/<kind>#<token>`:
 * a browser never sends a fragment to a server and never puts it in a
 * `Referer`, so the token is in no request line and no log. The page reads it
 * in its own script and sends it only in a request header
 * ({@link UPLOAD_LINK_HEADER}, never logged: lib/log-redaction.ts logs no
 * header) or in a JSON body (`POST /v1/upload-page/large/*`).
 *
 * A link minted before this, `<base>/v1/upload-page/<token>`, is still
 * answered by its own routes until it expires (one hour after it was minted).
 */

export type UploadLinkKind = "image" | "audio" | "video"

/** The request header the one-request upload carries the link's token in. */
export const UPLOAD_LINK_HEADER = "X-Upload-Link"

/** Where the page and the widget send a file in one request (the link's token in {@link UPLOAD_LINK_HEADER}). */
export const UPLOAD_PAGE_SEND_PATH = "/v1/upload-page/send"

/** The page a link opens, by kind (no token in it). */
export const uploadPagePath = (kind: UploadLinkKind) => `/v1/upload-page/${kind}`

/** The address an upload link is handed out as. The token is base64url and a dot: safe in a fragment as it is. */
export function uploadLinkAddress(base: string, kind: UploadLinkKind, token: string): string {
  return `${base}${uploadPagePath(kind)}#${token}`
}
