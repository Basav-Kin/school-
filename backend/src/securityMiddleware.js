import rateLimit from 'express-rate-limit'

const MAX_TRACKED_IPS = 10_000
const MAX_CONCURRENT_PER_IP = 25
const BURST_WINDOW_MS = 10_000
const BURST_MAX_REQUESTS = 120
const TEMP_BAN_MS = 60_000
const MAX_JSON_DEPTH = 12
const MAX_URL_LENGTH = 2048
const MAX_QUERY_PARAMS = 40
const MAX_QUERY_VALUE_LEN = 512

const DANGEROUS_KEYS = new Set(['__proto__', 'constructor', 'prototype'])

const ipState = new Map()

function pruneIpState(now) {
  if (ipState.size <= MAX_TRACKED_IPS) return
  for (const [ip, entry] of ipState) {
    if (entry.active === 0 && entry.blockedUntil < now && now - entry.windowStart > BURST_WINDOW_MS * 2) {
      ipState.delete(ip)
    }
    if (ipState.size <= MAX_TRACKED_IPS * 0.75) break
  }
  // Last-resort cap so spoofed-IP floods cannot exhaust RAM
  while (ipState.size > MAX_TRACKED_IPS) {
    const oldestKey = ipState.keys().next().value
    if (oldestKey === undefined) break
    ipState.delete(oldestKey)
  }
}

function getClientIp(req) {
  return String(req.ip || req.socket?.remoteAddress || 'unknown').slice(0, 64)
}

/**
 * Validates user-supplied URLs to block javascript:, data:, vbscript:,
 * protocol-relative redirects, and control-character obfuscation.
 */
export function sanitizeSafeUrl(raw, { allowEmpty = true, maxLength = 400 } = {}) {
  const value = String(raw ?? '').trim()
  if (!value) return allowEmpty ? '' : null
  if (value.length > maxLength) return null
  if (/[\u0000-\u001f\u007f]/.test(value)) return null

  // Allow safe relative paths inside the same origin (never protocol-relative "//")
  if (value.startsWith('/') && !value.startsWith('//')) {
    return value
  }
  try {
    const parsed = new URL(value)
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null
    return parsed.href
  } catch {
    return null
  }
}

/**
 * Recursively strips prototype-pollution keys and limits JSON nesting depth.
 */
export function stripDangerousKeys(value, depth = 0) {
  if (depth > MAX_JSON_DEPTH) {
    throw Object.assign(new Error('Payload nesting depth exceeded.'), { statusCode: 400 })
  }
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      value[i] = stripDangerousKeys(value[i], depth + 1)
    }
    return value
  }
  if (value && typeof value === 'object') {
    const clean = {}
    for (const key of Object.keys(value)) {
      if (DANGEROUS_KEYS.has(key)) continue
      clean[key] = stripDangerousKeys(value[key], depth + 1)
    }
    return clean
  }
  return value
}

/**
 * Guards against oversized URLs, query-parameter floods, and prototype pollution.
 */
export function requestSanitizerMiddleware(req, res, next) {
  if (req.originalUrl && req.originalUrl.length > MAX_URL_LENGTH) {
    return res.status(414).json({ error: 'Request URL is too long.' })
  }
  const queryKeys = Object.keys(req.query || {})
  if (queryKeys.length > MAX_QUERY_PARAMS) {
    return res.status(400).json({ error: 'Too many query parameters.' })
  }
  for (const key of queryKeys) {
    if (DANGEROUS_KEYS.has(key)) {
      return res.status(400).json({ error: 'Invalid query parameter.' })
    }
    const rawVal = req.query[key]
    if (Array.isArray(rawVal)) {
      // Collapse HTTP Parameter Pollution arrays to a single scalar string
      req.query[key] = String(rawVal[0] ?? '').slice(0, MAX_QUERY_VALUE_LEN)
    } else if (typeof rawVal === 'string' && rawVal.length > MAX_QUERY_VALUE_LEN) {
      return res.status(400).json({ error: 'Query parameter value is too long.' })
    }
  }
  try {
    if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) {
      req.body = stripDangerousKeys(req.body)
    }
  } catch (err) {
    return res.status(err.statusCode || 400).json({ error: err.message || 'Malformed request payload.' })
  }
  return next()
}

/**
 * Defense-in-depth HTTP security headers (in addition to Helmet).
 */
export function securityHeadersMiddleware(req, res, next) {
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin')
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(self), geolocation=(), payment=(), usb=()')
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups')
  res.setHeader('Cross-Origin-Resource-Policy', 'same-site')
  if (req.path.startsWith('/api/') && !(req.method === 'GET' && /^\/api\/website\/media\/\d+$/.test(req.path))) {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private')
    res.setHeader('Pragma', 'no-cache')
  }
  return next()
}

/**
 * Lightweight application-layer DDoS / burst & concurrency shield.
 * Limits simultaneous in-flight requests per IP and temporarily cools down abusive bursts.
 */
export function adaptiveBurstGuard(req, res, next) {
  // Never block static frontend assets inside the same burst counter as API abuse
  if (!req.path.startsWith('/api/')) return next()

  const now = Date.now()
  pruneIpState(now)
  const ip = getClientIp(req)
  let entry = ipState.get(ip)
  if (!entry) {
    entry = { active: 0, count: 0, windowStart: now, blockedUntil: 0 }
    ipState.set(ip, entry)
  }

  if (entry.blockedUntil > now) {
    const retryAfter = Math.max(1, Math.ceil((entry.blockedUntil - now) / 1000))
    res.setHeader('Retry-After', String(retryAfter))
    return res.status(429).json({ error: 'Too many requests detected. Please wait briefly before retrying.' })
  }

  if (now - entry.windowStart > BURST_WINDOW_MS) {
    entry.windowStart = now
    entry.count = 0
  }
  entry.count += 1

  if (entry.count > BURST_MAX_REQUESTS) {
    entry.blockedUntil = now + TEMP_BAN_MS
    res.setHeader('Retry-After', String(Math.ceil(TEMP_BAN_MS / 1000)))
    return res.status(429).json({ error: 'Request flood detected. Access temporarily paused for 60 seconds.' })
  }

  if (entry.active >= MAX_CONCURRENT_PER_IP) {
    res.setHeader('Retry-After', '2')
    return res.status(429).json({ error: 'Too many simultaneous requests. Please slow down.' })
  }

  entry.active += 1
  let released = false
  const release = () => {
    if (released) return
    released = true
    entry.active = Math.max(0, entry.active - 1)
  }
  res.on('finish', release)
  res.on('close', release)
  return next()
}

/**
 * Verifies Origin / Referer on cookie-authenticated state-changing API requests (CSRF defense).
 */
export function createCsrfOriginGuard(allowedOrigins, cookieName) {
  const allowedSet = new Set(allowedOrigins.map((o) => String(o || '').trim().replace(/\/+$/, '')).filter(Boolean))
  const safeMethods = new Set(['GET', 'HEAD', 'OPTIONS'])

  return function csrfOriginGuard(req, res, next) {
    if (safeMethods.has(req.method)) return next()
    if (!req.path.startsWith('/api/')) return next()

    // Only enforce strict browser-origin matching when a session cookie is attached
    // (or when a browser explicitly sends an Origin header).
    const hasSessionCookie = Boolean(req.cookies?.[cookieName])
    const originHeader = req.header('Origin')
    const refererHeader = req.header('Referer')

    if (!hasSessionCookie && !originHeader) return next()

    let sourceOrigin = ''
    if (originHeader) {
      try { sourceOrigin = new URL(originHeader).origin } catch { sourceOrigin = '' }
    } else if (refererHeader) {
      try { sourceOrigin = new URL(refererHeader).origin } catch { sourceOrigin = '' }
    }

    if (!sourceOrigin) {
      // Allow explicit non-browser API clients only if custom header is present and no Origin was forged
      if (!originHeader && req.header('X-Requested-With')) return next()
      return res.status(403).json({ error: 'Request blocked by cross-site protection (missing Origin).' })
    }

    const requestHost = String(req.header('X-Forwarded-Host') || req.header('Host') || '').split(',')[0].trim().toLowerCase()
    const rawHost = String(req.header('Host') || '').split(',')[0].trim().toLowerCase()
    let sourceHost = ''
    try { sourceHost = new URL(sourceOrigin).host.toLowerCase() } catch { sourceHost = '' }

    if (
      allowedSet.has(sourceOrigin) ||
      (requestHost && sourceHost === requestHost) ||
      (rawHost && sourceHost === rawHost)
    ) {
      return next()
    }
    return res.status(403).json({ error: 'Request blocked by cross-site protection (origin mismatch).' })
  }
}

export function buildLimiter({ windowMs, max, message, keyGenerator }) {
  return rateLimit({
    windowMs,
    max,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator,
    message: { error: message || 'Too many requests. Please try again shortly.' },
  })
}

export const globalIpLimiter = buildLimiter({
  windowMs: 60 * 1000,
  max: 300,
  message: 'Global rate limit exceeded. Please slow down.',
})

export const authBurstLimiter = buildLimiter({
  windowMs: 15 * 60 * 1000,
  max: Number(process.env.AUTH_RATE_LIMIT_MAX || 120),
  message: 'Too many authentication attempts. Please try again in 15 minutes.',
})

export const publicWriteLimiter = buildLimiter({
  windowMs: 15 * 60 * 1000,
  max: 8,
  message: 'Too many submissions from this network. Please wait before trying again.',
})

export const publicLookupLimiter = buildLimiter({
  windowMs: 15 * 60 * 1000,
  max: 30,
  message: 'Too many status lookup attempts. Please try again shortly.',
})

export const uploadLimiter = buildLimiter({
  windowMs: 15 * 60 * 1000,
  max: 30,
  message: 'Upload limit reached. Please wait before uploading more files.',
})

export const aiLimiter = buildLimiter({
  windowMs: 10 * 60 * 1000,
  max: 25,
  message: 'AI request limit reached. Please try again in a few minutes.',
})

export const healthLimiter = buildLimiter({
  windowMs: 60 * 1000,
  max: 60,
  message: 'Health check rate limit exceeded.',
})

export const pinVerifyLimiter = buildLimiter({
  windowMs: 10 * 60 * 1000,
  max: 8,
  keyGenerator: (req) => `${req.user?.id || 'anon'}:${getClientIp(req)}`,
  message: 'Too many PIN attempts. Please wait 10 minutes before trying again.',
})
