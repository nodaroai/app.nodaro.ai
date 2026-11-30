import type { ReactNode } from "react"
import { useNumbersLanguage } from "@/ee/components/admin/numbers/language"
import { Loaded, NumbersPage } from "@/ee/components/admin/numbers/parts"
import { useDeploymentPayerMode } from "../users/user-admin-helpers"

/**
 * The customer numbers say what people pay and what they cost. Where one account
 * pays for everybody that is the account's business and no admin's: the server
 * answers none of them there, and the pages say so instead of asking.
 */
export function WhereOffered({ title, children }: { readonly title: string; readonly children: ReactNode }) {
  const { payerMode, ready } = useDeploymentPayerMode()
  const { say } = useNumbersLanguage()
  if (ready && !payerMode) return <>{children}</>
  return (
    <NumbersPage title={title}>
      <Loaded isLoading={!ready} error={null} ready={ready}>
        <p className="text-sm">{say({ en: "The numbers are not offered here: one account pays for everybody.", he: "המספרים לא מוצעים כאן: חשבון אחד משלם על כולם." })}</p>
      </Loaded>
    </NumbersPage>
  )
}
