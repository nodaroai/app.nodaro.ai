import { getPluginSupports } from "./private-plugins/supports-registry.js"

/** Read at request time. Settings schemas are registered before plugins load. */
export function waveModesEnabled(): boolean {
  return getPluginSupports().castSwap?.waveModes === true
}
