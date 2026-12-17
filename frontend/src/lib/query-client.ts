import { QueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import type { WalletOfferToastOptions } from "@/lib/wallet-refusal-copy"

/**
 * What a deployment's external wallet said about a failed mutation, as its
 * toast's options: the wallet helper every other failure toast spreads
 * (`walletOfferToastArgs`, lib/wallet-refusal-copy.ts), adding nothing for any
 * other failure.
 *
 * Handed in by the app's entry (main.tsx), never imported: the helper reads
 * the dictionary, whose provider-details reader loads this module
 * (lib/provider-details-cache.ts), so importing it here would close an import
 * cycle. Where nothing hands it in (a test without the entry), a failure's
 * toast is the one it always was.
 */
let walletOfferToastArgs: (carrier: unknown) => [] | [WalletOfferToastOptions] = () => []

/** Hands the wallet's toast options to the client's own failure toast (main.tsx, once). */
export function registerWalletOfferToastArgs(helper: (carrier: unknown) => [] | [WalletOfferToastOptions]): void {
  walletOfferToastArgs = helper
}

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 60_000,        // 1 minute
      gcTime: 5 * 60_000,       // 5 minutes
      retry: 1,
      refetchOnWindowFocus: false,
    },
    mutations: {
      onError: (error) => {
        toast.error(error instanceof Error ? error.message : "Something went wrong", ...walletOfferToastArgs(error))
      },
    },
  },
})
