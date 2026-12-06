---
"@nodaro/shared": minor
---

New entry `@nodaro/shared/pricing-page`: the types of `GET /v1/billing/pricing-page` (`PricingPage` and its parts: the plans with their struck prices and what each includes, the credit packs, the custom amount, the models on the cards and in the full table with what each plan and pack makes of them, the starting values and the facts the page states), a wording type that carries one text for every page language and only the languages worded otherwise (`pricingPageTextIn` reads a language's wording), plus `pricingPageResults` (how many of a price some credits make, rounded down), `pricingPageCustomCredits` (the credits a custom amount buys at the packs' rate) and `pricingPageCharacterThousands` (a count of a characters rate in thousands of characters).
