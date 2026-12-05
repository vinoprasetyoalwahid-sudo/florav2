const STORAGE_KEY = 'flora-ai-vision-history-v1'
const MAX_RECORDS = 50

export function getVisionHistory() {
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY)
    const records = saved ? JSON.parse(saved) : []
    return Array.isArray(records) ? records : []
  } catch {
    return []
  }
}

export function saveVisionHistory(record) {
  const current = getVisionHistory()
  const id = globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(16).slice(2)}`
  const next = [{ ...record, id, createdAt: new Date().toISOString() }, ...current].slice(0, MAX_RECORDS)
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
  return next
}

export function clearVisionHistory() {
  window.localStorage.removeItem(STORAGE_KEY)
}
