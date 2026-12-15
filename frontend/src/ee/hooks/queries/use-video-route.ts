/**
 * Admin → Video route: GET/PUT /v1/admin/video-route. Every save answers with
 * the whole page as saved, which replaces the cached one.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { hasAdmin } from "@/lib/edition"
import {
  decideVideoRouteHold,
  fetchVideoRoute,
  fetchVideoRouteSwitches,
  revertVideoRoutePolicy,
  saveVideoRouteFactors,
  saveVideoRoutePolicy,
  saveVideoRouteSwitches,
  VideoRouteRefused,
  type VideoRouteView,
} from "@/ee/lib/video-route-api"

export const VIDEO_ROUTE_KEY = ["admin", "video-route"] as const

export function useVideoRoute() {
  return useQuery({ queryKey: VIDEO_ROUTE_KEY, queryFn: fetchVideoRoute, enabled: hasAdmin(), staleTime: 30_000 })
}

function useVideoRouteMutation<A>(fn: (arg: A) => Promise<VideoRouteView>) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: fn,
    onSuccess: (view) => qc.setQueryData(VIDEO_ROUTE_KEY, view),
    // A refusal shows the page as it is now: the view it carried, else a fresh read (a save refused
    // because someone else saved first must show their save).
    onError: (error) => {
      if (error instanceof VideoRouteRefused && error.view) qc.setQueryData(VIDEO_ROUTE_KEY, error.view)
      else void qc.invalidateQueries({ queryKey: VIDEO_ROUTE_KEY })
    },
  })
}

export const useSaveVideoRoutePolicy = () => useVideoRouteMutation(saveVideoRoutePolicy)
export const useRevertVideoRoutePolicy = () => useVideoRouteMutation((_: void) => revertVideoRoutePolicy())
export const useSaveVideoRouteFactors = () => useVideoRouteMutation(saveVideoRouteFactors)
export const useDecideVideoRouteHold = () => useVideoRouteMutation(decideVideoRouteHold)

/** The route's switches per environment (GET/PUT /v1/admin/video-routes/switches): a save answers the view as saved. */
export const VIDEO_ROUTE_SWITCHES_KEY = ["admin", "video-routes", "switches"] as const

export function useVideoRouteSwitches() {
  return useQuery({ queryKey: VIDEO_ROUTE_SWITCHES_KEY, queryFn: fetchVideoRouteSwitches, enabled: hasAdmin(), staleTime: 30_000 })
}

export function useSaveVideoRouteSwitches() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: saveVideoRouteSwitches,
    onSuccess: (view) => qc.setQueryData(VIDEO_ROUTE_SWITCHES_KEY, view),
    // A refused save shows the switches as they are saved now.
    onError: () => void qc.invalidateQueries({ queryKey: VIDEO_ROUTE_SWITCHES_KEY }),
  })
}
