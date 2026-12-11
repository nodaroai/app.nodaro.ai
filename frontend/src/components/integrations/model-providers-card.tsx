"use client"

import { useCallback, useEffect, useState } from "react"
import { KeyRound, Loader2 } from "lucide-react"
import { Link } from "react-router-dom"
import { isCloud } from "@/lib/edition"
import { useProviderDetailsHiddenFromCache } from "@/lib/provider-details-cache"
import {
  cloudCoverageSummary,
  groupProviderTiles,
  providerTiles,
  type ProviderMeta,
  type ProviderSource,
  type ProviderTile,
} from "@/lib/provider-tiles"
import { ProviderKeyRow } from "./provider-key-row"
import { useT } from "@/lib/i18n"

/**
 * "Model providers" on Integrations (self-hosted editions; null on cloud) —
 * the in-app home for the same provider keys the /setup Install-health grid
 * manages: paste a key here, it is stored encrypted and live without a
 * restart. Reads GET /v1/setup/status (the one source for which providers
 * exist, what is set and from where) and writes through the same
 * /v1/setup/provider-keys routes as the setup screen.
 */

interface ProvidersStatus {
  readonly nodaroCloud?: boolean
  readonly keys: Record<string, boolean>
  readonly sources?: Record<string, ProviderSource>
  readonly meta?: Record<string, ProviderMeta>
  readonly overrides?: Record<string, { disabled?: boolean; ignoreEnv?: boolean }>
  readonly rawKeys?: Record<string, boolean>
}

interface EncryptionStatus {
  readonly ok: boolean
  readonly hint?: string
}

interface SetupStatusSlice {
  readonly checks: {
    readonly providers: ProvidersStatus
    readonly encryption?: EncryptionStatus
  }
}

export function ModelProvidersCard() {
  const [status, setStatus] = useState<SetupStatusSlice | null>(null)
  const [loading, setLoading] = useState(true)
  const [failed, setFailed] = useState(false)
  const t = useT()
  // Every tile names a provider: a deployment that hides its provider details leaves its keys to the
  // operators who run it (environment and /setup), so the card is not shown, to its admins either.
  const providerDetailsHidden = useProviderDetailsHiddenFromCache()
  const shown = !isCloud() && !providerDetailsHidden

  const refresh = useCallback(async () => {
    try {
      const res = await fetch("/v1/setup/status", { cache: "no-store" })
      if (!res.ok) throw new Error(`status ${res.status}`)
      setStatus((await res.json()) as SetupStatusSlice)
      setFailed(false)
    } catch {
      setFailed(true)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (!shown) return
    void refresh()
  }, [refresh, shown])

  if (!shown) return null

  const providers = status?.checks.providers
  const tiles: ProviderTile[] = providers ? providerTiles({ keys: providers.keys, sources: providers.sources, meta: providers.meta, overrides: providers.overrides, rawKeys: providers.rawKeys }) : []
  const { core, nodeSpecific } = groupProviderTiles(tiles)
  const coverage = cloudCoverageSummary(tiles)
  const connected = providers?.nodaroCloud === true
  const encryptionMissing = status?.checks.encryption ? !status.checks.encryption.ok : false
  const setCount = tiles.filter((t) => t.present).length

  return (
    <section
      aria-labelledby="model-providers-heading"
      className="mb-6 rounded-xl border border-gray-200 dark:border-[#2D2D2D] bg-white dark:bg-[#1E1E1E] p-5 flex flex-col gap-4"
    >
      <div className="flex items-start gap-3">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-[#ff0073]/10 text-primary-ink">
          <KeyRound className="h-6 w-6" />
        </div>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <h3 id="model-providers-heading" className="font-semibold text-gray-900 dark:text-white text-sm">
              {t("integ.modelProviders")}
            </h3>
            {tiles.length > 0 && (
              <span className="text-[11px] font-mono text-gray-500 dark:text-gray-400">
                {t("integ.keysSetCount", { set: setCount, total: tiles.length })}
              </span>
            )}
          </div>
          <p className="text-xs text-gray-500 dark:text-gray-400">
            {t("integ.modelProvidersDesc")}
          </p>
        </div>
      </div>

      {loading ? (
        <div className="flex items-center gap-2 text-xs text-gray-500 dark:text-gray-400">
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
          {t("integ.readingProviderStatus")}
        </div>
      ) : failed || !providers ? (
        <p className="text-xs text-gray-500 dark:text-gray-400">
          {t("integ.providerStatusFailedPre")}{t("common.fragmentGap")}
          <Link to="/setup" className="underline underline-offset-4">
            {t("integ.installHealth")}
          </Link>
          {t("common.sentenceEnd")}
        </p>
      ) : (
        <>
          {encryptionMissing && (
            <p role="alert" className="rounded-lg bg-red-50 dark:bg-red-950/30 p-3 text-xs text-red-700 dark:text-red-400">
              {t("integ.encryptionMissingPre")}{t("common.fragmentGap")}
              <span className="font-mono">NODARO_ENCRYPTION_KEY</span> {t("integ.encryptionMissingSee")}{t("common.fragmentGap")}
              <Link to="/setup" className="underline underline-offset-4">
                {t("integ.installHealth")}
              </Link>
              {t("integ.encryptionMissingPost")}
            </p>
          )}

          <p className="text-xs text-gray-600 dark:text-gray-300">
            {connected ? (
              coverage.uncoveredMissing.length > 0 ? (
                <>{t("integ.coveredStillNeeds", { names: coverage.uncoveredMissing.map((tile) => tile.name).join(t("common.listComma")) })}</>
              ) : (
                <>{t("integ.coveredAll")}</>
              )
            ) : coverage.coveredMissing > 0 ? (
              <>
                {t("integ.clearsMissingKeys", { n: coverage.coveredMissing, total: coverage.coveredMissing + coverage.uncoveredMissing.length })}
                {coverage.uncoveredMissing.length > 0 ? (
                  <>{t("common.fragmentGap")}{t("integ.notCoveredOwnKey", { names: coverage.uncoveredMissing.map((tile) => tile.name).join(t("common.listComma")) })}</>
                ) : null}
                {t("common.sentenceEnd")}
              </>
            ) : null}
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {core.map((tile) => (
              <ProviderKeyRow key={tile.id} tile={tile} onChanged={() => void refresh()} />
            ))}
          </div>

          {nodeSpecific.length > 0 && (
            <div className="flex flex-col gap-3">
              <div>
                <h4 className="text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">
                  {t("integ.usedBySpecificNodes")}
                </h4>
                <p className="text-[11px] text-gray-400 dark:text-gray-500">
                  {t("integ.nodeSpecificHint")}
                </p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {nodeSpecific.map((tile) => (
                  <ProviderKeyRow key={tile.id} tile={tile} onChanged={() => void refresh()} />
                ))}
              </div>
            </div>
          )}
        </>
      )}
    </section>
  )
}
