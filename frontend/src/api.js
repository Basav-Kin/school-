function resolveApiBase() {
  const envBase = (import.meta.env?.VITE_API_BASE || '').replace(/\/+$/, '')
  if (!envBase) return ''
  try {
    const host = typeof window !== 'undefined' ? window.location.hostname.toLowerCase() : ''
    // In local and hosted full-stack preview environments, UI and /api share the same origin
    if (host === 'localhost' || host === '127.0.0.1' || host.endsWith('.run.app')) {
      return ''
    }
    const envHost = new URL(envBase).hostname.toLowerCase()
    if (envHost.endsWith('.onrender.com')) {
      return ''
    }
  } catch {
    return ''
  }
  return envBase
}

const API_BASE = resolveApiBase()

export async function api(url, options = {}) {
  const fullUrl = /^https?:\/\//i.test(url) ? url : `${API_BASE}${url}`
  const isRawBody =
    (typeof FormData !== 'undefined' && options.body instanceof FormData) ||
    options.body instanceof Blob ||
    options.body instanceof ArrayBuffer ||
    ArrayBuffer.isView(options.body)

  const headers = {
    'X-Requested-With': 'SchoolERP',
    ...(isRawBody ? {} : { 'Content-Type': 'application/json' }),
    ...(options.headers || {}),
  }

  let res
  try {
    res = await fetch(fullUrl, {
      cache: 'no-store',
      ...options,
      credentials: 'include',
      headers,
    })
  } catch {
    throw new Error('Unable to reach the server. Please check your connection and try again.')
  }

  const data = await res.json().catch(() => ({}))
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`)
  }
  return data
}

export async function uploadWebsiteMedia(file) {
  const fullUrl = `${API_BASE}/api/website/media/upload`
  let res
  try {
    res = await fetch(fullUrl, {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': file.type || 'application/octet-stream',
        'X-File-Name': encodeURIComponent(file.name || 'media'),
        'X-Requested-With': 'SchoolERP',
      },
      body: file,
    })
  } catch {
    throw new Error('Upload failed due to a network error. Please try again.')
  }
  const data = await res.json().catch(() => ({}))
  if (!res.ok) {
    throw new Error(data.error || `Upload failed (${res.status})`)
  }
  return data
}
