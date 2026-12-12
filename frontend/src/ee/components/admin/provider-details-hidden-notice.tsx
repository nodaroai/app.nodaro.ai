/**
 * What an admin page shows, opened by its address, on a deployment that hides
 * its provider details (`useProviderDetailsHidden`): the server does not serve
 * the page's data there, so the page says so instead of asking.
 */
export function ProviderDetailsHiddenNotice({ title }: { readonly title?: string }) {
  return (
    <div className="space-y-2 p-6">
      {title ? <h1 className="text-2xl font-semibold">{title}</h1> : null}
      <p className="text-sm text-muted-foreground">This page is not available on this deployment.</p>
    </div>
  )
}
