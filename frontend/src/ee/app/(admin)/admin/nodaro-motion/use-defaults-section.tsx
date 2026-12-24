import { useState } from "react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import {
  fetchVideoRemakeDefaults, saveVideoRemakeDefaults, saveVideoRemakeFormStart,
  type VideoRemakeDefaults, type VideoRemakeDefaultsView, type VideoRemakeFormStart,
} from "@/lib/api"
import { hasAdmin } from "@/lib/edition"
import { EngineRunsNote } from "./components/EngineRunsNote"
import { DEFAULTS_SPEC } from "./settings-sections"
import { useSectionDraft } from "./use-section-draft"

const queryKey = ["admin", "video-remake-defaults"] as const

const STYLE_LABELS = { precise: "Precise", motion: "Flex" } as const
const QUALITY_LABELS = { economy: "Economy", full: "Full" } as const
const QUALITIES = ["economy", "full"] as const

const SURFACES = [
  { id: "browser", key: "formStart", label: "Browser", description: "New forms and engine links without a style. Saved work keeps its settings." },
  { id: "mcp", key: "mcpStart", label: "MCP", description: "Video Remake and Modify Video when the agent leaves out the model." },
  { id: "api", key: "apiStart", label: "API", description: "Direct API and SDK requests, including estimates and runs." },
] as const

function FormStartSection({ view, saved, surface }: {
  view: VideoRemakeDefaultsView
  saved: VideoRemakeFormStart
  surface: typeof SURFACES[number]
}) {
  const client = useQueryClient()
  const [draft, setDraft] = useState<VideoRemakeFormStart | null>(null)
  const { engine, style } = draft ?? saved
  const styles = view.styles[engine] ?? ["precise"]
  const changed = saved.engine !== engine || saved.style !== style
  const save = useMutation({
    mutationFn: (start: VideoRemakeFormStart) => saveVideoRemakeFormStart(start, surface.id),
    onSuccess: (formStart) => {
      client.setQueryData<VideoRemakeDefaultsView>(queryKey, (current) => current && { ...current, [surface.key]: formStart })
      setDraft(null)
      toast.success("Saved " + surface.label + " defaults")
    },
  })

  return (
    <section aria-label={surface.label + " defaults"} className="grid min-w-0 content-start gap-2 rounded-md border p-3">
      <h3 className="font-medium">{surface.label}</h3>
      <p className="text-xs text-muted-foreground">{surface.description}</p>
      <div className="grid gap-3 text-sm">
        <label className="grid gap-1">
          Default engine
          <select className="rounded border bg-background p-2" value={engine} disabled={save.isPending} onChange={(event) => {
            const next = view.engines.find(({ id }) => id === event.target.value)
            if (next) setDraft({ engine: next.id, style: view.styles[next.id]?.includes(style) ? style : "precise" })
          }}>
            {view.engines.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
          </select>
        </label>
        <label className="grid gap-1">
          Starting style
          <select className="rounded border bg-background p-2" value={style} disabled={save.isPending} onChange={(event) => {
            const next = styles.find((value) => value === event.target.value)
            if (next) setDraft({ engine, style: next })
          }}>
            {!styles.includes(style) && <option value={style} disabled>{STYLE_LABELS[style]} (unavailable)</option>}
            {styles.map((value) => <option key={value} value={value}>{STYLE_LABELS[value]}</option>)}
          </select>
        </label>
      </div>
      <EngineRunsNote engine={engine} name={view.engines.find(({ id }) => id === engine)?.name ?? engine} />
      <Button type="button" size="sm" className="mt-2" disabled={!changed || save.isPending || !styles.includes(style)}
        onClick={() => save.mutate({ engine, style })}>
        {save.isPending ? "Saving…" : "Save " + surface.label + " defaults"}
      </Button>
      {save.error && <p role="alert" className="mt-2 text-xs text-destructive">{save.error.message}</p>}
    </section>
  )
}

export function useDefaultsSection(held: boolean) {
  const client = useQueryClient()
  const query = useQuery({ queryKey, queryFn: fetchVideoRemakeDefaults, enabled: hasAdmin(), staleTime: 30_000 })
  const mutation = useMutation({
    mutationFn: saveVideoRemakeDefaults,
    onSuccess: (view) => client.setQueryData(queryKey, view),
  })
  const { draft, setDraft, binding } = useSectionDraft(DEFAULTS_SPEC, query.data, (view) => view.defaults, mutation.mutateAsync, held)
  const changed = binding.ready && JSON.stringify(binding.draft) !== JSON.stringify(binding.live)
  const view = query.data
  const runDefaults = (
    <section aria-label="Run defaults" className="mb-6 rounded-lg border p-4">
      <h2 className="mb-2 text-base font-semibold">Run defaults</h2>
      <p className="mb-4 text-xs text-muted-foreground">
        Style applies when you choose a different engine from the one set above. Resolution and quality apply to every client.
        Quality applies at sizes that offer both modes.
      </p>
      <div className="grid gap-4 md:grid-cols-2">
        {view?.engines.map(({ id, name }) => {
          const entry = draft[id] ?? {}
          const sizes = view.resolutions[id] ?? []
          // Only the styles the server takes for this engine (an engine it names none for: Precise, which every engine runs).
          const styles = view.styles[id] ?? ["precise"]
          // Economy and Full only where the server lists a size with both ways for this engine (`quality`); elsewhere
          // every size is made one way and a saved choice is never applied (shown as unavailable, kept on save).
          const qualities: readonly (typeof QUALITIES)[number][] = view.quality[id]?.length ? QUALITIES : []
          const update = (patch: NonNullable<VideoRemakeDefaults[typeof id]>) => {
            setDraft((current) => ({ ...current, [id]: { ...current[id], ...patch } }))
          }
          return (
            <fieldset key={id} className="grid min-w-0 gap-2 rounded-md border p-3 text-sm">
              <legend className="px-1 font-medium">{name}</legend>
              <EngineRunsNote engine={id} name={name} />
              <label className="flex items-center justify-between gap-3">
                Style
                <select className="rounded border bg-background p-1" value={entry.style} onChange={(event) => update({ style: styles.find((style) => style === event.target.value) ?? "precise" })}>
                  {styles.map((style) => <option key={style} value={style}>{STYLE_LABELS[style]}</option>)}
                </select>
              </label>
              <label className="flex items-center justify-between gap-3">
                Quality
                <select className="rounded border bg-background p-1" value={entry.quality ?? ""} onChange={(event) => update({ quality: qualities.find((quality) => quality === event.target.value) })}>
                  <option value="">Automatic</option>
                  {entry.quality && !qualities.includes(entry.quality) && <option value={entry.quality} disabled>{QUALITY_LABELS[entry.quality]} (unavailable)</option>}
                  {qualities.map((quality) => <option key={quality} value={quality}>{QUALITY_LABELS[quality]}</option>)}
                </select>
              </label>
              <label className="flex items-center justify-between gap-3">
                Resolution
                <select className="rounded border bg-background p-1" value={entry.resolution ?? ""} onChange={(event) => update({ resolution: sizes.find((size) => size === event.target.value) })}>
                  <option value="">Automatic</option>
                  {entry.resolution && !sizes.includes(entry.resolution) && <option value={entry.resolution} disabled>{entry.resolution} (unavailable)</option>}
                  {sizes.map((size) => <option key={size} value={size}>{size === "4k" ? "4K" : size}</option>)}
                </select>
              </label>
            </fieldset>
          )
        })}
      </div>
      {!query.data && <p className="text-xs text-muted-foreground">{query.error?.message ?? "Loading…"}</p>}
      {mutation.error && <p role="alert" className="text-xs text-destructive">{mutation.error.message}</p>}
    </section>
  )
  const node = (
    <>
      {view?.formStart && (
        <section aria-label="Video Remake defaults" className="mb-6 rounded-lg border p-4">
          <h2 className="mb-2 text-base font-semibold">Video Remake defaults</h2>
          <p className="mb-4 text-xs text-muted-foreground">
            Save each default separately. An omitted engine uses the selected engine, or Prism if unavailable.
            Its starting style applies even when you name that engine without a style. Explicit choices take priority.
            Drafts, and 3D previs with pictures, default to Prism. 3D previs without pictures uses Wave where offered.
          </p>
          <div className="grid gap-3 lg:grid-cols-3">
            {SURFACES.map((surface) => {
              const saved = view[surface.key]
              return saved && <FormStartSection key={surface.id} view={view} saved={saved} surface={surface} />
            })}
          </div>
        </section>
      )}
      {runDefaults}
    </>
  )
  // Saved in its stored form (DEFAULTS_SPEC: no engine left at its base), as a set saves it.
  return { waveModes: view?.styles["nodaro-wave"]?.includes("motion") === true, binding, changed, pending: mutation.isPending, save: () => binding.save(binding.draft), node }
}
