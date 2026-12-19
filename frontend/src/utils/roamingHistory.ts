const storageKey = 'lanstream-roaming-history'
const limit = 100
let sessionHistory: string[] | undefined

export function readRoamingHistory(): string[] {
  if (sessionHistory) return sessionHistory
  try {
    const ids: unknown = JSON.parse(localStorage.getItem(storageKey) ?? '[]')
    if (!Array.isArray(ids)) return []
    const valid = ids.filter((id): id is string => typeof id === 'string' && id.length > 0)
    return [...new Set(valid)].slice(0, limit)
  } catch {
    return []
  }
}

export function recordRoamingItem(id: string) {
  const history = readRoamingHistory()
  const recent = [id, ...history.filter(previous => previous !== id)].slice(0, limit)
  try {
    localStorage.setItem(storageKey, JSON.stringify(recent))
    sessionHistory = undefined
  } catch {
    sessionHistory = recent
  }
}
