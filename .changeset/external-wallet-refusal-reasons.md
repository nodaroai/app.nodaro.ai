---
"@nodaro/shared": minor
---

Why a deployment's external wallet declined a run, and the next step it offers. The `402 external_wallet_denied` refusal may now carry three optional fields beside `code` and `message`: `reason` (`daily_cap`, `insufficient_funds`, `payg_cap`, `payg_payment` or `not_in_plan`), `offer` (`enable_payg` or `upgrade`) and `actionUrl`, the `https` address where the offer is taken (present only with `offer`). Each appears only when the wallet sent it and the server kept it; a refusal without them is exactly as before. A failed node's state carries the same fields as `walletRefusal`.

This is part of the public API contract (the 402 envelope and the node state's wire shape):

- `@nodaro/shared` (`@nodaro/shared/credits`): `EXTERNAL_WALLET_DENY_REASONS`, `EXTERNAL_WALLET_OFFERS`, `EXTERNAL_WALLET_ACTION_URL_MAX_LENGTH`, the types `ExternalWalletDenyReason`, `ExternalWalletOffer` and `ExternalWalletRefusal`, and the readers `isExternalWalletDenyReason`, `isExternalWalletOffer`, `externalWalletActionUrl`, `externalWalletRefusalOf` (the kept fields of a refusal's `error` object: known values only, an offer only beside an `https` link with no user name or password) and `hasExternalWalletRefusal`.
- `@nodaro/shared` (`@nodaro/shared/workflow`): `NodeExecutionStateWire.walletRefusal`.
