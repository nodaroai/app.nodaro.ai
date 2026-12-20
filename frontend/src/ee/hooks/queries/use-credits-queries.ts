export { useUserCredits } from "@/hooks/use-user-credits"

// The price cache itself is core (hooks/use-model-credit-cost.ts) so a core
// estimate can read it; these names stay for the existing ee callers.
export {
  useModelCreditCost,
  getCachedModelCredits as getCachedCredits,
  prefetchModelCreditCosts as prefetchModelCredits,
  isModelUnpriced,
} from "@/hooks/use-model-credit-cost"
