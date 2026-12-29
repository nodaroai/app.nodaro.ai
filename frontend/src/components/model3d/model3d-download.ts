import type { Model3dResult } from "@nodaro/shared/media"
import { runtimeStorageOrigins } from "@/lib/runtime-config"

/**
 * The Download link of a 3D model result, for every surface that shows one
 * (the node, the Library, a published app, a presentation).
 *
 * A browser ignores a link's `download` name for a file on another origin, so
 * a link straight to storage would save the file under its storage name. A
 * model on the deployment's own storage is therefore downloaded through the
 * app's route, which names it by the result's own file name (`model.glb`,
 * `model-obj.zip`): the link leaves the name to the server. A model anywhere
 * else (a deployment whose `/config.js` names no storage) keeps the link
 * straight to the file, opened in a new tab, with the name as a hint.
 */
export function model3dDownloadLinkProps(model: Pick<Model3dResult, "downloadUrl" | "fileName">): { href: string; download: string; target?: "_blank"; rel?: string } {
  if (isOnOwnStorage(model.downloadUrl)) {
    // download-site: a 3D model file (or its ZIP package), named by the server from the result's file name
    return { href: `/v1/download?url=${encodeURIComponent(model.downloadUrl)}&name=${encodeURIComponent(model.fileName)}`, download: "" }
  }
  // download-site: a 3D model file's own link, on storage the app's route does not serve
  return { href: model.downloadUrl, download: model.fileName, target: "_blank", rel: "noopener noreferrer" }
}

/** Whether `url` is a file on the deployment's own storage (an origin its `/config.js` names). */
export function isOnOwnStorage(url: string): boolean {
  try {
    return runtimeStorageOrigins().includes(new URL(url).origin)
  } catch {
    return false
  }
}
