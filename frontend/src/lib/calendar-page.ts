/**
 * The page where a person sees, approves and changes what is on their calendar.
 * It lives beside this app on the hosted product (`next.` stays `next.`); an
 * install of its own has none.
 */
export function calendarPageUrl(host: string = window.location.hostname): string | null {
  const match = /^(next\.)?(?:app\.|flow\.)?nodaro\.ai$/.exec(host)
  return match ? `https://${match[1] ?? ""}tools.nodaro.ai/publish` : null
}
