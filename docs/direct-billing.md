# Direct billing: from one payer to users who pay for themselves

For a hosted deployment where one account pays for everyone (`billing.payerAccount`), and that should start selling plans and credits to its own users through a Stripe account of its own. The switch is made with settings. Do the steps in order, and rehearse them on a staging environment in Stripe's test mode first.

## 1. Prepare Stripe

1. Create Basic, Standard, Pro and Business in your Stripe catalogue. If you also configure Starter, the default offer changes to Starter, Pro and Business. Keep the other products in the catalogue for existing subscriptions. Create the prices with the tax behaviour "exclusive" or unspecified, never "inclusive". Then the three credit packs.
   To sell in a currency other than the dollar, create every price in it. The catalogue then names the currency and what each pack costs, `"currency": "ils", "packs": [{ "amount": 93, "credits": 8000 }, …]`: the same packs in the same order, each larger one no dearer per credit. A deployment sells in one currency, and customers always pay the amount shown; Stripe converts what it pays out to your account, so leave room for the exchange rate and its fee. Turn off Adaptive Pricing in Stripe's settings, or its payment page may offer some visitors another currency.
2. If tax is added to the prices, create one tax rate: **exclusive**, with the percentage and a name such as `VAT`.
3. Add a webhook endpoint at `https://<the deployment's host>/v1/billing/stripe-webhook` with the events `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted`, `invoice.paid`, `invoice.payment_failed`, `payment_intent.succeeded`, `payment_intent.payment_failed`, `charge.refunded` and `charge.dispute.funds_withdrawn`.
4. Configure the customer portal. Leave plan switching off in it: the app changes plans itself.

## 2. Before the switch

- **Set `KEEP_USER_MEDIA=true`** if users' media must stay. Under a payer every user is stored on the free plan. Without this setting, the first nightly cleanup after the switch deletes their media older than 60 days, and it cannot be brought back.
- **Name the operators.** Where SSO is the only sign-in, adding credits and changing prices stays with the accounts in `PLATFORM_OPERATOR_EMAILS` after the switch. Before it, make sure an operator can sign in: an account with a password, a confirmed address listed in `PLATFORM_OPERATOR_EMAILS`, the admin role, and no link to the identity provider (an account that was linked carries the `sso` mark in both `app_metadata` and `user_metadata`; clear both). Best is an account that was never linked. After unlinking one, sign out all its sessions, revoke its tokens and set a new password. Create the account before listing its address. It signs in at `/login?billing=1`. To let the deployment's own administrators do it too, set `ADMINS_MANAGE_BILLING=true`. Where people can sign in another way, every administrator may: review who is one.
- **Let running work finish.** A run started under the payer is charged to the payer even after the switch. Stop new runs and wait for the queues to empty.
- **Drain the external wallet, if there is one.** In `external_wallet_operations`, wait until no row has an empty `authorized_at` or `delivered_at`. A row left open when the wallet's settings are removed is never settled ([External wallet](./external-wallet.md)).
- **Then close what is open at the old Stripe account**, while its webhook still reaches this deployment. Cancel the payer's subscription and wait until it shows as ended here. Do this only after the work has finished: the payer's plan credits and its grade end with the plan. Turn off its automatic top-up, and leave no payment page open (a page lives for a day). Any other account with a live row in `subscriptions` needs the same.

## 3. Switch

Change these together, then restart every service:

| Setting | Value |
|---|---|
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_PUBLISHABLE_KEY` | the deployment's own Stripe account |
| `STRIPE_CATALOG` (live) or `STRIPE_TEST_CATALOG` (test mode) | its price ids, and its currency with the packs' amounts if it is not the dollar |
| `STRIPE_TAX_RATE` | its tax rate, if tax is added |
| `DEPLOYMENT_WALLET_URL`, `DEPLOYMENT_WALLET_TOKEN`, `DEPLOYMENT_WALLET_SSO_PROVIDER` | removed, all three |
| `billing.payerAccount`, `billing.defaultAllowanceUnits`, `billing.allowances` in `NODARO_SURFACE_PROFILE` | removed |
| `billing.selfServe` | `true` |
| `billing.publicPricing` | `true`, if the pricing page should open without signing in |
| `billing.unitLabel`, `billing.unitLabels`, `billing.unitRate`, `billing.unitDecimals` | removed, so every screen and the payment page count in credits |
| `nav.hide` | without `pricing` |
| `brand.legalLinks` | the deployment's terms, privacy and refund pages |
| `brand.contactEmail` | the address the pricing page tells people to write to |

See [Deployment](./deployment.md) for each one.

Then, right after the restart, **clear the old Stripe customers**: remove the rows of `stripe_customers`, organizations' included, that came from the old account. Customer ids belong to one Stripe account, so anyone who still has an old row cannot buy ("No such customer"). A new customer is created on the next purchase. The switch, and its rehearsal, need a database no other installation uses: these rows are shared by everyone on it.

## 4. What users see

- Existing users included, each person gets the free plan's one-time credits once, on their next visit:
  - **Where the deployment's identity provider is the only way to sign in**, every account that signs in through it gets them. The provider is what tells one person from another there, so the usual sign-up checks do not apply to those accounts, and colleagues in one office each get their own.
  - **Where people can also sign in another way**, an account linked to the identity provider is treated like one that signed in with a known provider, and the usual sign-up checks apply to it as to anyone. An account that fails one gets the credits with its first purchase.
  - An account with a password only (an operator's, for instance) gets them with its first purchase.
  - If the welcome offer asks for consent to marketing email, the credits arrive when the person gives it.
  - An account whose credits were held back before it was linked to the identity provider, or by a version older than this rule, gets them on its next visit.
- The free plan's storage limit applies. A user above it cannot generate until they free space or take a plan.
- The usage page starts from the switch. Earlier use was charged to the payer and stays on the payer's account.
- The payer account keeps the credits it bought as an ordinary account (its plan's credits end with the plan), and loses the payer's protection: an administrator may block or delete it like any other.

- In another currency, payments, receipts and the monthly statement are in it. The admin's profit and revenue reports read amounts as dollars, and the weekly numbers count dollar payments only, so do not rely on them there.
- One deployment keeps one currency: past payments are shown in the one it sells in now. Do not change it after the first sale.

## 5. Check

1. `GET /v1/billing/plans` lists the prices and, if set, `tax`.
2. Buy a plan and a credit pack: the amount charged is the price plus tax, the credits arrive, and both payments show on the billing page.
3. Change the plan, then cancel it in the portal.
4. Refund the pack: its credits are taken back. (A refund of an earlier payment, made at the old Stripe account, no longer takes credits back here.)
