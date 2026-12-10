/**
 * The text limits KIE holds Kling subjects and elements to: where the request
 * builders cut them (kling4.ts, kling-image-4.ts, kling3-client.ts), and what
 * a text the content check answers is cut to (content-check-fields.ts). A
 * module of its own, with nothing to import, so both can read one number.
 */

/** The most characters a Kling 4.0 subject's description takes. */
export const KLING_4_SUBJECT_DESCRIPTION_MAX = 100

/** The most characters a Kling 3.0 element's description takes. */
export const KLING3_ELEMENT_DESCRIPTION_MAX = 100
