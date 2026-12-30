import crypto from 'node:crypto'
import QRCode from 'qrcode'
import { Router } from 'express'
import rateLimit from 'express-rate-limit'
import { db } from '../db.js'
import {
  hashPassword,
  logAudit,
  requireAuth,
  requireParentMode,
  requireRole,
  verifyPassword,
} from '../auth.js'
import { hashInviteToken, isRootAdminUser, validatePasswordPolicy } from '../rootAdmin.js'
import { isPgConfigured, pgAll, pgGet, pgQuery } from '../pgDb.js'
import {
  buildOtpAuthUri,
  generateBase32Secret,
  generateRecoveryCodes,
  verifyTotp,
} from '../totp.js'

const router = Router()

const securityLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many security attempts. Please wait 15 minutes and try again.' },
})

export function initSecurityModule() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS user_mfa (
      user_id INTEGER PRIMARY KEY,
      totp_secret TEXT,
      is_enabled INTEGER NOT NULL DEFAULT 0,
      recovery_codes_json TEXT NOT NULL DEFAULT '[]',
      enabled_at TEXT,
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS password_reset_requests (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER,
      identifier TEXT NOT NULL,
      note TEXT DEFAULT '',
      status TEXT NOT NULL DEFAULT 'Pending',
      token_hash TEXT,
      expires_at TEXT,
      used_at TEXT,
      issued_by INTEGER,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL,
      FOREIGN KEY (issued_by) REFERENCES users(id) ON DELETE SET NULL
    );
  `)
}

export function isUserTotpEnabled(userId) {
  try {
    const row = db.prepare('SELECT is_enabled, totp_secret FROM user_mfa WHERE user_id = ?').get(userId)
    return Boolean(row && row.is_enabled === 1 && row.totp_secret)
  } catch {
    return false
  }
}

export async function isUserTotpEnabledPg(userId) {
  try {
    const row = await pgGet('SELECT is_enabled, totp_secret FROM user_mfa WHERE user_id = $1', [Number(userId)])
    return Boolean(row && (row.is_enabled === true || row.is_enabled === 1) && row.totp_secret)
  } catch {
    return false
  }
}

export function verifyUserMfaOrRecoveryCode(userId, rawCode) {
  const row = db.prepare('SELECT totp_secret, is_enabled, recovery_codes_json FROM user_mfa WHERE user_id = ?').get(userId)
  if (!row || row.is_enabled !== 1 || !row.totp_secret) return { ok: false, method: null }

  const clean = String(rawCode || '').trim().toUpperCase().replace(/\s+/g, '')
  if (/^\d{6}$/.test(clean) && verifyTotp(row.totp_secret, clean)) {
    return { ok: true, method: 'totp' }
  }

  let hashedCodes = []
  try { hashedCodes = JSON.parse(row.recovery_codes_json || '[]') } catch {}
  if (Array.isArray(hashedCodes) && clean.length >= 8) {
    const normalized = clean.replace(/[^A-Z0-9]/g, '')
    const formatted = normalized.length === 8 ? `${normalized.slice(0, 4)}-${normalized.slice(4)}` : clean
    const idx = hashedCodes.findIndex((h) => verifyPassword(formatted, h))
    if (idx !== -1) {
      hashedCodes.splice(idx, 1)
      db.prepare("UPDATE user_mfa SET recovery_codes_json = ?, updated_at = datetime('now') WHERE user_id = ?")
        .run(JSON.stringify(hashedCodes), userId)
      return { ok: true, method: 'recovery_code', remaining: hashedCodes.length }
    }
  }
  return { ok: false, method: null }
}

export async function verifyUserMfaOrRecoveryCodePg(userId, rawCode) {
  const row = await pgGet(
    'SELECT totp_secret, is_enabled, recovery_codes_json FROM user_mfa WHERE user_id = $1',
    [Number(userId)]
  )
  if (!row || !(row.is_enabled === true || row.is_enabled === 1) || !row.totp_secret) {
    return { ok: false, method: null }
  }

  const clean = String(rawCode || '').trim().toUpperCase().replace(/\s+/g, '')
  if (/^\d{6}$/.test(clean) && verifyTotp(row.totp_secret, clean)) {
    return { ok: true, method: 'totp' }
  }

  let hashedCodes = []
  try { hashedCodes = JSON.parse(row.recovery_codes_json || '[]') } catch {}
  if (Array.isArray(hashedCodes) && clean.length >= 8) {
    const normalized = clean.replace(/[^A-Z0-9]/g, '')
    const formatted = normalized.length === 8 ? `${normalized.slice(0, 4)}-${normalized.slice(4)}` : clean
    const idx = hashedCodes.findIndex((h) => h === hashInviteToken(normalized) || verifyPassword(formatted, h))
    if (idx !== -1) {
      hashedCodes.splice(idx, 1)
      await pgQuery(
        'UPDATE user_mfa SET recovery_codes_json = $1, updated_at = NOW() WHERE user_id = $2',
        [JSON.stringify(hashedCodes), Number(userId)]
      )
      return { ok: true, method: 'recovery_code', remaining: hashedCodes.length }
    }
  }
  return { ok: false, method: null }
}

function maskEmail(email = '') {
  const [local, domain] = String(email).split('@')
  if (!domain) return '***'
  const head = local.slice(0, 2)
  return `${head}${'*'.repeat(Math.max(2, local.length - 2))}@${domain}`
}

function isRootRequestUser(user) {
  return Boolean(user?.is_root_admin === true || (!isPgConfigured() && isRootAdminUser(user?.id)))
}

async function revokeAllUserSessionsAsync(userId) {
  if (isPgConfigured()) {
    await pgQuery('UPDATE users SET token_version = COALESCE(token_version, 1) + 1 WHERE id = $1', [Number(userId)])
    await pgQuery('UPDATE user_sessions SET revoked_at = NOW() WHERE user_id = $1 AND revoked_at IS NULL', [Number(userId)]).catch(() => {})
    return
  }
  db.prepare('UPDATE users SET token_version = token_version + 1 WHERE id = ?').run(userId)
  try {
    db.prepare("UPDATE user_sessions SET revoked_at = datetime('now') WHERE user_id = ? AND revoked_at IS NULL").run(userId)
  } catch {}
}

// ---------- PUBLIC: FORGOT / RESET PASSWORD ----------

router.post('/forgot-password', securityLimiter, async (req, res) => {
  const identifier = String(req.body?.email || req.body?.identifier || '').trim().toLowerCase().slice(0, 160)
  const note = String(req.body?.note || '').trim().slice(0, 200)
  if (!identifier || identifier.length < 3) {
    return res.status(400).json({ error: 'Enter your registered email address or username.' })
  }

  if (isPgConfigured()) {
    const user = await pgGet(
      `SELECT id, email, is_active FROM users
       WHERE (LOWER(email) = $1 OR LOWER(COALESCE(username, '')) = $1) AND is_active = TRUE`,
      [identifier]
    )
    if (user) {
      const existingPending = await pgGet(
        `SELECT id FROM password_reset_requests
         WHERE user_id = $1 AND status = 'Pending' AND created_at >= NOW() - INTERVAL '30 minutes'`,
        [Number(user.id)]
      )
      if (!existingPending) {
        await pgQuery(
          `INSERT INTO password_reset_requests (user_id, identifier, note, status)
           VALUES ($1, $2, $3, 'Pending')`,
          [Number(user.id), identifier, note]
        )
        logAudit(user.id, 'PASSWORD_RESET_REQUESTED', 'password_reset_requests', user.id, `identifier=${identifier}`)
      }
    }
    return res.json({
      ok: true,
      message: 'If an active account matches that email or username, a password reset request has been logged for the School Admin. If you have Authenticator App 2FA enabled, you can also reset your password immediately in the next tab.',
    })
  }

  const user = db.prepare(`
    SELECT id, email, is_active FROM users
    WHERE (LOWER(email) = ? OR LOWER(COALESCE(username, '')) = ?) AND is_active = 1
  `).get(identifier, identifier)

  if (user) {
    const existingPending = db.prepare(`
      SELECT id FROM password_reset_requests
      WHERE user_id = ? AND status = 'Pending' AND created_at >= datetime('now', '-30 minutes')
    `).get(user.id)
    if (!existingPending) {
      db.prepare(`
        INSERT INTO password_reset_requests (user_id, identifier, note, status)
        VALUES (?, ?, ?, 'Pending')
      `).run(user.id, identifier, note)
      logAudit(user.id, 'PASSWORD_RESET_REQUESTED', 'password_reset_requests', user.id, `identifier=${identifier}`)
    }
  }

  return res.json({
    ok: true,
    message: 'If an active account matches that email or username, a password reset request has been logged for the School Admin. If you have Authenticator App 2FA enabled, you can also reset your password immediately in the next tab.',
  })
})

router.get('/reset-password/:token', securityLimiter, async (req, res) => {
  const rawToken = String(req.params.token || '').trim()
  if (rawToken.length < 24) return res.status(400).json({ error: 'Invalid reset link.' })
  const tokenHash = hashInviteToken(rawToken)

  const row = isPgConfigured()
    ? await pgGet(
        `SELECT r.id, r.expires_at, r.used_at, r.status, u.email
         FROM password_reset_requests r
         JOIN users u ON u.id = r.user_id
         WHERE r.token_hash = $1`,
        [tokenHash]
      )
    : db.prepare(`
        SELECT r.id, r.expires_at, r.used_at, r.status, u.email
        FROM password_reset_requests r
        JOIN users u ON u.id = r.user_id
        WHERE r.token_hash = ?
      `).get(tokenHash)

  if (!row) return res.status(404).json({ error: 'Reset link not found or replaced.' })
  if (row.used_at || row.status === 'Completed') return res.status(410).json({ error: 'This reset link has already been used.' })
  if (row.status !== 'Issued') return res.status(410).json({ error: 'This reset link is no longer active.' })
  if (!row.expires_at || new Date(row.expires_at).getTime() < Date.now()) {
    return res.status(410).json({ error: 'This reset link has expired. Please request a new one.' })
  }
  return res.json({ valid: true, email_masked: maskEmail(row.email), expires_at: row.expires_at })
})

router.post('/reset-password', securityLimiter, async (req, res) => {
  const rawToken = String(req.body?.token || '').trim()
  const newPassword = String(req.body?.password || '')
  if (rawToken.length < 24) return res.status(400).json({ error: 'Invalid reset link.' })
  const policyErr = validatePasswordPolicy(newPassword)
  if (policyErr) return res.status(400).json({ error: policyErr })

  const tokenHash = hashInviteToken(rawToken)
  const row = isPgConfigured()
    ? await pgGet(
        'SELECT id, user_id, expires_at, used_at, status FROM password_reset_requests WHERE token_hash = $1',
        [tokenHash]
      )
    : db.prepare(
        'SELECT id, user_id, expires_at, used_at, status FROM password_reset_requests WHERE token_hash = ?'
      ).get(tokenHash)

  if (!row || !row.user_id) return res.status(404).json({ error: 'Reset link not found.' })
  if (row.used_at || row.status !== 'Issued') return res.status(410).json({ error: 'This reset link has already been used or revoked.' })
  if (!row.expires_at || new Date(row.expires_at).getTime() < Date.now()) return res.status(410).json({ error: 'This reset link has expired.' })

  if (isPgConfigured()) {
    await pgQuery('UPDATE users SET password_hash = $1 WHERE id = $2', [hashPassword(newPassword), Number(row.user_id)])
    await revokeAllUserSessionsAsync(row.user_id)
    await pgQuery("UPDATE password_reset_requests SET status = 'Completed', used_at = NOW() WHERE id = $1", [Number(row.id)])
  } else {
    db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hashPassword(newPassword), row.user_id)
    await revokeAllUserSessionsAsync(row.user_id)
    db.prepare("UPDATE password_reset_requests SET status = 'Completed', used_at = datetime('now') WHERE id = ?").run(row.id)
  }
  logAudit(row.user_id, 'PASSWORD_RESET_COMPLETED', 'users', row.user_id, 'Reset via one-time link (salted scrypt)')

  return res.json({ ok: true, message: 'Password updated securely. All older sessions were signed out. You can sign in now.' })
})

router.post('/reset-with-2fa', securityLimiter, async (req, res) => {
  const identifier = String(req.body?.email || req.body?.identifier || '').trim().toLowerCase()
  const code = String(req.body?.code || '').trim()
  const newPassword = String(req.body?.password || '')
  if (!identifier || !code || !newPassword) {
    return res.status(400).json({ error: 'Email/username, 6-digit Authenticator code (or backup code), and new password are required.' })
  }
  const policyErr = validatePasswordPolicy(newPassword)
  if (policyErr) return res.status(400).json({ error: policyErr })

  const user = isPgConfigured()
    ? await pgGet(
        `SELECT id FROM users
         WHERE (LOWER(email) = $1 OR LOWER(COALESCE(username, '')) = $1) AND is_active = TRUE`,
        [identifier]
      )
    : db.prepare(`
        SELECT id FROM users
        WHERE (LOWER(email) = ? OR LOWER(COALESCE(username, '')) = ?) AND is_active = 1
      `).get(identifier, identifier)

  if (!user) {
    return res.status(401).json({ error: 'Verification failed. Check your email/username and Authenticator or backup code.' })
  }

  const check = isPgConfigured()
    ? await verifyUserMfaOrRecoveryCodePg(user.id, code)
    : verifyUserMfaOrRecoveryCode(user.id, code)
  if (!check.ok) {
    logAudit(user.id, 'PASSWORD_RESET_2FA_FAILED', 'users', user.id, 'Invalid TOTP or recovery code')
    return res.status(401).json({ error: 'Verification failed. Check your email/username and Authenticator or backup code.' })
  }

  if (isPgConfigured()) {
    await pgQuery('UPDATE users SET password_hash = $1 WHERE id = $2', [hashPassword(newPassword), Number(user.id)])
  } else {
    db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hashPassword(newPassword), user.id)
  }
  await revokeAllUserSessionsAsync(user.id)
  logAudit(user.id, 'PASSWORD_RESET_2FA_OK', 'users', user.id, `Reset via ${check.method} (salted scrypt)`)

  return res.json({
    ok: true,
    method: check.method,
    remaining_recovery_codes: check.remaining,
    message: 'Password reset verified and updated securely. Please sign in with your new password.',
  })
})

// ---------- AUTHENTICATED: USER SECURITY, TOTP 2FA & SESSIONS ----------

router.use(requireAuth)

router.get('/me', requireParentMode, async (req, res) => {
  const mfa = isPgConfigured()
    ? await pgGet('SELECT is_enabled, recovery_codes_json, enabled_at FROM user_mfa WHERE user_id = $1', [Number(req.user.id)])
    : db.prepare('SELECT is_enabled, recovery_codes_json, enabled_at FROM user_mfa WHERE user_id = ?').get(req.user.id)

  let remaining = 0
  try { remaining = JSON.parse(mfa?.recovery_codes_json || '[]').length } catch {}

  const rawSessions = isPgConfigured()
    ? await pgAll(
        `SELECT id, jti, device_label, ip_address, created_at, last_seen_at, revoked_at
         FROM user_sessions
         WHERE user_id = $1
         ORDER BY id DESC
         LIMIT 12`,
        [Number(req.user.id)]
      )
    : db.prepare(`
        SELECT id, jti, device_label, ip_address, created_at, last_seen_at, revoked_at
        FROM user_sessions
        WHERE user_id = ?
        ORDER BY id DESC
        LIMIT 12
      `).all(req.user.id)

  const sessions = rawSessions.map((s) => ({
    ...s,
    is_current: Boolean(req.user.jti && s.jti === req.user.jti),
  }))

  return res.json({
    password_hashing: 'Salted scrypt (256-bit random salt, memory-hard)',
    mfa_enabled: Boolean(mfa && (mfa.is_enabled === true || mfa.is_enabled === 1)),
    mfa_enabled_at: mfa?.enabled_at || null,
    recovery_codes_remaining: remaining,
    sessions,
  })
})

router.post('/mfa/setup', requireParentMode, securityLimiter, async (req, res) => {
  const user = isPgConfigured()
    ? await pgGet('SELECT id, email, full_name FROM users WHERE id = $1', [Number(req.user.id)])
    : db.prepare('SELECT id, email, full_name FROM users WHERE id = ?').get(req.user.id)
  if (!user) return res.status(404).json({ error: 'Account not found.' })

  const secret = generateBase32Secret(20)
  const otpauthUri = buildOtpAuthUri({ issuer: 'School ERP', account: user.email, secret })
  const qrDataUrl = await QRCode.toDataURL(otpauthUri, { width: 220, margin: 1 })

  if (isPgConfigured()) {
    await pgQuery(
      `INSERT INTO user_mfa (user_id, totp_secret, is_enabled, updated_at)
       VALUES ($1, $2, FALSE, NOW())
       ON CONFLICT (user_id) DO UPDATE SET
         totp_secret = EXCLUDED.totp_secret,
         is_enabled = FALSE,
         updated_at = NOW()`,
      [Number(user.id), secret]
    )
  } else {
    db.prepare(`
      INSERT INTO user_mfa (user_id, totp_secret, is_enabled, updated_at)
      VALUES (?, ?, 0, datetime('now'))
      ON CONFLICT(user_id) DO UPDATE SET
        totp_secret = excluded.totp_secret,
        is_enabled = 0,
        updated_at = datetime('now')
    `).run(user.id, secret)
  }

  return res.json({ secret, otpauth_uri: otpauthUri, qr_data_url: qrDataUrl })
})

router.post('/mfa/enable', requireParentMode, securityLimiter, async (req, res) => {
  const code = String(req.body?.code || '').trim()
  const mfa = isPgConfigured()
    ? await pgGet('SELECT totp_secret FROM user_mfa WHERE user_id = $1', [Number(req.user.id)])
    : db.prepare('SELECT totp_secret FROM user_mfa WHERE user_id = ?').get(req.user.id)
  if (!mfa?.totp_secret) return res.status(400).json({ error: 'Start Authenticator setup first.' })
  if (!verifyTotp(mfa.totp_secret, code)) {
    return res.status(400).json({ error: 'Invalid 6-digit code. Make sure your phone clock is set to automatic time and try again.' })
  }

  const recoveryCodes = generateRecoveryCodes(8)
  const hashedCodes = recoveryCodes.map((c) => hashPassword(c))
  if (isPgConfigured()) {
    await pgQuery(
      `UPDATE user_mfa
       SET is_enabled = TRUE, recovery_codes_json = $1, enabled_at = NOW(), updated_at = NOW()
       WHERE user_id = $2`,
      [JSON.stringify(hashedCodes), Number(req.user.id)]
    )
    await pgQuery('UPDATE users SET two_factor_enabled = TRUE WHERE id = $1', [Number(req.user.id)])
  } else {
    db.prepare(`
      UPDATE user_mfa
      SET is_enabled = 1, recovery_codes_json = ?, enabled_at = datetime('now'), updated_at = datetime('now')
      WHERE user_id = ?
    `).run(JSON.stringify(hashedCodes), req.user.id)
    db.prepare('UPDATE users SET two_factor_enabled = 1 WHERE id = ?').run(req.user.id)
  }
  logAudit(req.user.id, 'MFA_TOTP_ENABLED', 'user_mfa', req.user.id, 'Free TOTP authenticator app 2FA enabled')

  return res.json({
    ok: true,
    mfa_enabled: true,
    recovery_codes: recoveryCodes,
    message: 'Authenticator App 2FA is now ON. Save these 8 backup codes in a safe place — they are shown only once.',
  })
})

router.post('/mfa/disable', requireParentMode, securityLimiter, async (req, res) => {
  const password = String(req.body?.password || '')
  const code = String(req.body?.code || '').trim()
  const user = isPgConfigured()
    ? await pgGet('SELECT password_hash FROM users WHERE id = $1', [Number(req.user.id)])
    : db.prepare('SELECT password_hash FROM users WHERE id = ?').get(req.user.id)
  if (!user || !verifyPassword(password, user.password_hash)) {
    return res.status(403).json({ error: 'Current account password is incorrect.' })
  }
  const check = isPgConfigured()
    ? await verifyUserMfaOrRecoveryCodePg(req.user.id, code)
    : verifyUserMfaOrRecoveryCode(req.user.id, code)
  if (!check.ok) {
    return res.status(403).json({ error: 'Enter a valid 6-digit Authenticator code or backup recovery code.' })
  }

  if (isPgConfigured()) {
    await pgQuery("UPDATE user_mfa SET is_enabled = FALSE, totp_secret = NULL, recovery_codes_json = '[]', updated_at = NOW() WHERE user_id = $1", [Number(req.user.id)])
    await pgQuery('UPDATE users SET two_factor_enabled = FALSE WHERE id = $1', [Number(req.user.id)])
  } else {
    db.prepare("UPDATE user_mfa SET is_enabled = 0, totp_secret = NULL, recovery_codes_json = '[]', updated_at = datetime('now') WHERE user_id = ?").run(req.user.id)
    db.prepare('UPDATE users SET two_factor_enabled = 0 WHERE id = ?').run(req.user.id)
  }
  logAudit(req.user.id, 'MFA_TOTP_DISABLED', 'user_mfa', req.user.id, 'TOTP 2FA disabled')
  return res.json({ ok: true, mfa_enabled: false })
})

router.post('/mfa/regenerate-codes', requireParentMode, securityLimiter, async (req, res) => {
  const password = String(req.body?.password || '')
  const user = isPgConfigured()
    ? await pgGet('SELECT password_hash FROM users WHERE id = $1', [Number(req.user.id)])
    : db.prepare('SELECT password_hash FROM users WHERE id = ?').get(req.user.id)
  if (!user || !verifyPassword(password, user.password_hash)) {
    return res.status(403).json({ error: 'Current account password is incorrect.' })
  }
  const enabled = isPgConfigured() ? await isUserTotpEnabledPg(req.user.id) : isUserTotpEnabled(req.user.id)
  if (!enabled) {
    return res.status(400).json({ error: 'Enable Authenticator App 2FA first.' })
  }
  const recoveryCodes = generateRecoveryCodes(8)
  const hashedCodes = recoveryCodes.map((c) => hashPassword(c))
  if (isPgConfigured()) {
    await pgQuery('UPDATE user_mfa SET recovery_codes_json = $1, updated_at = NOW() WHERE user_id = $2', [JSON.stringify(hashedCodes), Number(req.user.id)])
  } else {
    db.prepare("UPDATE user_mfa SET recovery_codes_json = ?, updated_at = datetime('now') WHERE user_id = ?")
      .run(JSON.stringify(hashedCodes), req.user.id)
  }
  logAudit(req.user.id, 'MFA_RECOVERY_REGENERATED', 'user_mfa', req.user.id, '8 new single-use codes issued')
  return res.json({ ok: true, recovery_codes: recoveryCodes })
})

router.post('/sessions/:id/revoke', requireParentMode, async (req, res) => {
  const sid = Number(req.params.id)
  if (!Number.isInteger(sid)) return res.status(400).json({ error: 'Invalid session ID.' })
  const changed = isPgConfigured()
    ? (await pgQuery('UPDATE user_sessions SET revoked_at = NOW() WHERE id = $1 AND user_id = $2', [sid, Number(req.user.id)])).rowCount
    : db.prepare("UPDATE user_sessions SET revoked_at = datetime('now') WHERE id = ? AND user_id = ?").run(sid, req.user.id).changes
  if (!changed) return res.status(404).json({ error: 'Session not found.' })
  logAudit(req.user.id, 'SESSION_REVOKED_SELF', 'user_sessions', sid, 'User signed out device')
  return res.json({ ok: true })
})

// ---------- ADMIN: PASSWORD RESET REQUEST QUEUE (ZERO COST) ----------

router.get('/admin/reset-requests', requireRole('Admin'), async (req, res) => {
  const isRoot = isRootRequestUser(req.user)
  const rows = isPgConfigured()
    ? await pgAll(
        `SELECT r.id, r.identifier, r.note, r.status, r.expires_at, r.used_at, r.created_at,
                u.full_name, u.email, ro.name AS role_name
         FROM password_reset_requests r
         LEFT JOIN users u ON u.id = r.user_id
         LEFT JOIN roles ro ON ro.id = u.role_id
         WHERE ($1 = TRUE OR (COALESCE(u.is_root_admin, FALSE) = FALSE AND COALESCE(ro.name, '') != 'Admin'))
         ORDER BY CASE WHEN r.status = 'Pending' THEN 0 ELSE 1 END, r.id DESC
         LIMIT 50`,
        [isRoot]
      )
    : db.prepare(`
        SELECT r.id, r.identifier, r.note, r.status, r.expires_at, r.used_at, r.created_at,
               u.full_name, u.email, ro.name AS role_name
        FROM password_reset_requests r
        LEFT JOIN users u ON u.id = r.user_id
        LEFT JOIN roles ro ON ro.id = u.role_id
        WHERE (? = 1 OR (COALESCE(u.is_root_admin, 0) = 0 AND COALESCE(ro.name, '') != 'Admin'))
        ORDER BY CASE WHEN r.status = 'Pending' THEN 0 ELSE 1 END, r.id DESC
        LIMIT 50
      `).all(isRoot ? 1 : 0)
  return res.json({ requests: rows })
})

router.post('/admin/reset-requests/:id/issue', requireRole('Admin'), async (req, res) => {
  const id = Number(req.params.id)
  const isRoot = isRootRequestUser(req.user)
  const row = isPgConfigured()
    ? await pgGet(
        `SELECT r.id, r.user_id, r.status, u.is_root_admin, ro.name AS role_name
         FROM password_reset_requests r
         LEFT JOIN users u ON u.id = r.user_id
         LEFT JOIN roles ro ON ro.id = u.role_id
         WHERE r.id = $1`,
        [id]
      )
    : db.prepare(`
        SELECT r.id, r.user_id, r.status, u.is_root_admin, ro.name AS role_name
        FROM password_reset_requests r
        LEFT JOIN users u ON u.id = r.user_id
        LEFT JOIN roles ro ON ro.id = u.role_id
        WHERE r.id = ?
      `).get(id)

  if (!row || !row.user_id) return res.status(404).json({ error: 'No active user linked to this reset request.' })
  if (row.status === 'Completed') return res.status(409).json({ error: 'Already completed.' })
  if ((row.is_root_admin === true || row.is_root_admin === 1 || row.role_name === 'Admin') && !isRoot) {
    logAudit(req.user.id, 'PASSWORD_RESET_BLOCKED', 'password_reset_requests', id, `Attempted admin/root reset target_user=${row.user_id}`)
    return res.status(403).json({ error: 'Only the Root Admin can issue password reset links for Admin accounts.' })
  }

  const rawToken = crypto.randomBytes(32).toString('base64url')
  const expiresAt = new Date(Date.now() + 30 * 60 * 1000).toISOString()
  if (isPgConfigured()) {
    await pgQuery(
      `UPDATE password_reset_requests
       SET status = 'Issued', token_hash = $1, expires_at = $2, issued_by = $3, used_at = NULL
       WHERE id = $4`,
      [hashInviteToken(rawToken), expiresAt, Number(req.user.id), id]
    )
  } else {
    db.prepare(`
      UPDATE password_reset_requests
      SET status = 'Issued', token_hash = ?, expires_at = ?, issued_by = ?, used_at = NULL
      WHERE id = ?
    `).run(hashInviteToken(rawToken), expiresAt.replace('T', ' ').slice(0, 19), req.user.id, id)
  }

  const origin = `${req.protocol}://${req.get('host')}`
  const resetUrl = `${origin}/?reset=${encodeURIComponent(rawToken)}`
  logAudit(req.user.id, 'PASSWORD_RESET_LINK_ISSUED', 'password_reset_requests', id, `target_user=${row.user_id}`)

  return res.json({
    ok: true,
    reset_url: resetUrl,
    expires_at: expiresAt,
    message: 'One-time reset link generated (expires in 30 minutes). Share it securely with the user.',
  })
})

router.patch('/admin/reset-requests/:id/reject', requireRole('Admin'), async (req, res) => {
  const id = Number(req.params.id)
  const isRoot = isRootRequestUser(req.user)
  const target = isPgConfigured()
    ? await pgGet(
        `SELECT r.id, u.is_root_admin, ro.name AS role_name
         FROM password_reset_requests r
         LEFT JOIN users u ON u.id = r.user_id
         LEFT JOIN roles ro ON ro.id = u.role_id
         WHERE r.id = $1`,
        [id]
      )
    : db.prepare(`
        SELECT r.id, u.is_root_admin, ro.name AS role_name
        FROM password_reset_requests r
        LEFT JOIN users u ON u.id = r.user_id
        LEFT JOIN roles ro ON ro.id = u.role_id
        WHERE r.id = ?
      `).get(id)

  if (!target) return res.status(404).json({ error: 'Pending request not found.' })
  if ((target.is_root_admin === true || target.is_root_admin === 1 || target.role_name === 'Admin') && !isRoot) {
    return res.status(403).json({ error: 'Only the Root Admin can reject password reset requests for Admin accounts.' })
  }

  const changed = isPgConfigured()
    ? (await pgQuery("UPDATE password_reset_requests SET status = 'Rejected' WHERE id = $1 AND status = 'Pending'", [id])).rowCount
    : db.prepare("UPDATE password_reset_requests SET status = 'Rejected' WHERE id = ? AND status = 'Pending'").run(id).changes
  if (!changed) return res.status(404).json({ error: 'Pending request not found.' })
  logAudit(req.user.id, 'PASSWORD_RESET_REJECTED', 'password_reset_requests', id, 'Rejected by Admin')
  return res.json({ ok: true })
})

export default router
