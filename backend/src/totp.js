import crypto from 'node:crypto'

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'

export function generateBase32Secret(byteLength = 20) {
  const buf = crypto.randomBytes(byteLength)
  let bits = 0
  let value = 0
  let out = ''
  for (let i = 0; i < buf.length; i++) {
    value = (value << 8) | buf[i]
    bits += 8
    while (bits >= 5) {
      out += BASE32_ALPHABET[(value >>> (bits - 5)) & 31]
      bits -= 5
    }
  }
  if (bits > 0) {
    out += BASE32_ALPHABET[(value << (5 - bits)) & 31]
  }
  return out
}

export function decodeBase32(str) {
  const clean = String(str || '').toUpperCase().replace(/[^A-Z2-7]/g, '')
  let bits = 0
  let value = 0
  const bytes = []
  for (let i = 0; i < clean.length; i++) {
    const idx = BASE32_ALPHABET.indexOf(clean[i])
    if (idx === -1) continue
    value = (value << 5) | idx
    bits += 5
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff)
      bits -= 8
    }
  }
  return Buffer.from(bytes)
}

export function computeTotpCode(secretBase32, counter) {
  const key = decodeBase32(secretBase32)
  const buf = Buffer.alloc(8)
  let c = BigInt(counter)
  for (let i = 7; i >= 0; i--) {
    buf[i] = Number(c & 0xffn)
    c >>= 8n
  }
  const hmac = crypto.createHmac('sha1', key).update(buf).digest()
  const offset = hmac[hmac.length - 1] & 0x0f
  const binary =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff)
  return String(binary % 1_000_000).padStart(6, '0')
}

export function verifyTotp(secretBase32, inputCode, windowSteps = 1) {
  const clean = String(inputCode || '').replace(/\s+/g, '')
  if (!/^\d{6}$/.test(clean) || !secretBase32) return false
  const step = Math.floor(Date.now() / 1000 / 30)
  const inputBuf = Buffer.from(clean, 'utf8')
  let matched = false
  for (let delta = -windowSteps; delta <= windowSteps; delta++) {
    const candidate = computeTotpCode(secretBase32, step + delta)
    const candBuf = Buffer.from(candidate, 'utf8')
    if (candBuf.length === inputBuf.length && crypto.timingSafeEqual(candBuf, inputBuf)) {
      matched = true
    }
  }
  return matched
}

export function buildOtpAuthUri({ issuer = 'School ERP', account, secret }) {
  const label = `${encodeURIComponent(issuer)}:${encodeURIComponent(String(account || 'user'))}`
  return `otpauth://totp/${label}?secret=${encodeURIComponent(secret)}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30`
}

export function generateRecoveryCodes(count = 8) {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789' // unambiguous characters
  const codes = []
  for (let i = 0; i < count; i++) {
    let part1 = ''
    let part2 = ''
    for (let j = 0; j < 4; j++) {
      part1 += chars[crypto.randomInt(0, chars.length)]
      part2 += chars[crypto.randomInt(0, chars.length)]
    }
    codes.push(`${part1}-${part2}`)
  }
  return codes
}
