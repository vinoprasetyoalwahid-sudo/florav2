const STORAGE_KEY = 'flora-api-url'

export function normalizeApiUrl(value) {
  return value.trim().replace(/\/+$/, '')
}

export function getSavedApiUrl() {
  const saved = window.localStorage.getItem(STORAGE_KEY)
  const configured = import.meta.env.VITE_FLORA_API_URL || 'https://web-production-681f8f4e.up.railway.app'
  return normalizeApiUrl(saved || configured)
}

export function saveApiUrl(value) {
  const normalized = normalizeApiUrl(value)
  window.localStorage.setItem(STORAGE_KEY, normalized)
  return normalized
}

async function request(path, options = {}, baseUrl = getSavedApiUrl()) {
  const controller = new AbortController()
  const timeout = window.setTimeout(() => controller.abort(), 12000)

  try {
    const response = await fetch(`${normalizeApiUrl(baseUrl)}${path}`, {
      ...options,
      signal: controller.signal,
    })
    const body = await response.json().catch(() => ({}))

    if (!response.ok) {
      const detail = typeof body.detail === 'string' ? body.detail : `HTTP ${response.status}`
      throw new Error(detail)
    }

    return body
  } catch (error) {
    if (error.name === 'AbortError') {
      throw new Error('Permintaan melewati batas waktu 12 detik.')
    }
    if (error instanceof TypeError) {
      throw new Error('API tidak dapat dijangkau. Periksa alamat API dan koneksi backend.')
    }
    throw error
  } finally {
    window.clearTimeout(timeout)
  }
}

export function checkFloraApi(baseUrl) {
  return request('/health', {}, baseUrl)
}

export function classifyPlantImage(file, baseUrl) {
  const data = new FormData()
  data.append('file', file)
  return request('/predict', { method: 'POST', body: data }, baseUrl)
}
