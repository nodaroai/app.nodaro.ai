import { AlertCircle, Settings } from "lucide-react"

/**
 * Admin → Settings on an edition other than Cloud: nothing here is set from the
 * page, so it says where it is set instead. Where the deployment hides its
 * provider details it says that alone, without naming the choice of a provider
 * or the token the server calls one with.
 */
export function SelfHostedNotice({ providerDetailsHidden }: { readonly providerDetailsHidden: boolean }) {
  return (
    <div className="p-6 max-w-2xl mx-auto">
      <div className="flex items-center gap-2 mb-6">
        <Settings className="h-5 w-5 text-primary-ink" />
        <h1 className="text-xl font-bold">Settings</h1>
      </div>

      <div className="border rounded-lg p-6 bg-card">
        <div className="flex items-start gap-3">
          <AlertCircle className="h-5 w-5 text-muted-foreground mt-0.5" />
          <div>
            <p className="font-medium">Self-Hosted Edition</p>
            {providerDetailsHidden ? (
              <p className="text-sm text-muted-foreground mt-1">The settings of this deployment are set on its server.</p>
            ) : (
              <>
                <p className="text-sm text-muted-foreground mt-1">
                  Provider selection is not available in the self-hosted edition.
                  All AI requests use your configured API token.
                </p>
                <p className="text-sm text-muted-foreground mt-2">
                  Configure your API token in the <code className="bg-muted px-1 rounded">.env</code> file.
                </p>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
