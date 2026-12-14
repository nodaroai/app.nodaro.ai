/** Whether the browser made an event (the person's own input), not a page script: a script's click never allows a run. */
export const isTrustedEvent = (event: Event): boolean => event.isTrusted
