import { connectFacebookPages } from "../instagram-autoreply/pages-connect.js"

/**
 * What the OAuth callback does with the tokens of a provider's login variant
 * (`SocialProvider.loginVariants`), keyed `<provider id>:<variant id>`. Kept
 * out of the providers so the provider registry stays free of what a variant
 * completes into; `login-variant-completions.test.ts` holds every declared
 * variant to an entry here.
 */

export type LoginVariantCompletion = (
  userId: string,
  tokens: { readonly accessToken: string; readonly expiresIn?: number },
) => Promise<{ readonly label: string }>

const COMPLETIONS: Readonly<Record<string, LoginVariantCompletion>> = {
  "instagram-standalone:pages": connectFacebookPages,
}

export function loginVariantCompletion(providerId: string, variantId: string): LoginVariantCompletion | undefined {
  return Object.prototype.hasOwnProperty.call(COMPLETIONS, `${providerId}:${variantId}`)
    ? COMPLETIONS[`${providerId}:${variantId}`]
    : undefined
}
