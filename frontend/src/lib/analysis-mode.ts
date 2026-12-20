export function preferredAnalysisMode(userId: string | undefined, allowed: boolean) {
  if (!allowed || !userId) return "lite"
  try {
    if (localStorage.getItem("nodaro:analysis-mode:" + userId) === "lite") return "lite"
  } catch { /* Browser storage may be disabled. */ }
  return "smart"
}

export function rememberAnalysisMode(userId: string | undefined, mode: string) {
  if (!userId || (mode !== "smart" && mode !== "lite")) return
  try { localStorage.setItem("nodaro:analysis-mode:" + userId, mode) } catch { /* Session only. */ }
}
