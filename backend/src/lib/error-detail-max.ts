/**
 * The longest `jobs.error_detail` text, in characters. Its own module so the
 * detail writer (`provider-error-detail.ts`, which re-exports it) and the
 * admin-only mark (`admin-only-detail.ts`) share it without importing each other.
 */
export const ERROR_DETAIL_MAX = 500
