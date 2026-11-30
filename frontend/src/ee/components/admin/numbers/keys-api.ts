import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { numbersKeys, numbersOn, readData } from "./api"
import { saidOnScreen } from "./errors"

/**
 * The keys admins made for their assistants (backend/src/ee/routes/
 * admin-numbers-keys.ts). Nothing of them outlives the panel: a key is told once,
 * and whose each one is depends on who looks.
 */

const URL = "/v1/admin/analytics/keys"

export interface AssistantKey {
  readonly id: string
  readonly email: string | null
  readonly mine: boolean
  readonly endsWith: string
  readonly createdAt: string
  readonly lastUsedAt: string | null
}

export interface MadeKey {
  readonly id: string
  /** Told once. */
  readonly key: string
}

export function useAssistantKeys() {
  return useQuery<readonly AssistantKey[]>({
    queryKey: numbersKeys.keys,
    queryFn: ({ signal }) => readData(URL, { en: "Failed to load the keys", he: "לא ניתן לטעון את המפתחות." }, { signal }),
    enabled: numbersOn(),
    staleTime: 60_000,
    gcTime: 0,
  })
}

export function useMakeKey() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: () => readData<MadeKey>(URL, { en: "Failed to make a key", he: "לא ניתן ליצור מפתח." }, { method: "POST" }),
    onError: saidOnScreen,
    onSuccess: () => void client.invalidateQueries({ queryKey: numbersKeys.keys }),
    gcTime: 0,
  })
}

export function useRemoveKey() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => readData<{ removed: true }>(`${URL}/${encodeURIComponent(id)}`, { en: "Failed to take the key away", he: "לא ניתן לבטל את המפתח." }, { method: "DELETE" }),
    onError: saidOnScreen,
    // Also where somebody else took it away meanwhile: the list says so.
    onSettled: () => void client.invalidateQueries({ queryKey: numbersKeys.keys }),
  })
}
