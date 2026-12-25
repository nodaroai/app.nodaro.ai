/**
 * The most a price may be: `model_pricing.credit_cost`, a creator's flat fee
 * and the listed-price columns of a published app, component or template
 * (`estimated_credits` and the rest) are Postgres integers. Not a pricing
 * rule: the columns' own limit. A leaf module, so the price list's save, the
 * listing estimate and the publish routes read the one figure.
 */
export const MAX_CREDIT_COST = 2_147_483_647
