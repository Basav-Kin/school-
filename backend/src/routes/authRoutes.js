import crypto from 'node:crypto'
import { Router } from 'express'
import { db } from '../db.js'
import { isPgConfigured, pgAll, pgGet, pgQuery } from '../pgDb.js'
import {
  clearSessionCookie,
  hashPassword,
  logAudit,
  needsRehash,
  recordUserSession,
  requireAuth,
  setSessionCookie,
  signSessionToken,
  verifyPassword,
} from '../auth.js'
import {
  getModulePermissionsAndScopes,
  getSubAdminAccess,
  getSystemSetting,
  hashInviteToken,
  parseDeviceLabel,
  validatePasswordPolicy,
} from '../rootAdmin.js'

import { getParentSecurityState } from './parentRoutes.js'
import { isUserTotpEnabled, verifyUserMfaOrRecoveryCode } from './securityRoutes.js'
import { verifyTotp } from '../totp.js'

const router = Router()

function getUserWithContext(userId, jti = null) {
  const row = db
    .prepare(`
      SELECT u.id, u.email, u.full_name, u.phone, u.is_active, u.is_root_admin, r.name AS role_name
      FROM users u JOIN roles r ON r.id = u.role_id
      WHERE u.id = ?
    `)
    .get(userId)
  if (!row) return null

  const user = {
    id: row.id,
    email: row.email,
    full_name: row.full_name,
    phone: row.phone,
    role: row.role_name,
    is_root_admin: row.is_root_admin === 1,
    permissions: [],
    allowed_sections: [],
    children: [],
    assigned_divisions: [],
  }

  if (row.role_name === 'Admin') {
    const access = getSubAdminAccess(row.id)
    const detailed = getModulePermissionsAndScopes(row.id)
    user.permissions = access.permissions
    user.allowed_sections = access.allowed_sections
    user.module_permissions = detailed.matrix
    user.scopes = detailed.scopes
  }

  if (row.role_name === 'Parent') {
    user.children = db
      .prepare(`
        SELECT s.id, s.reg_no, s.full_name, s.dob, s.status,
               l.code AS preferred_lang_code, l.name AS preferred_language,
               m.name AS medium, st.std_number, st.label AS standard_label,
               d.id AS division_id, d.name AS division_name,
               ps.relationship
        FROM parent_students ps
        JOIN students s ON s.id = ps.student_id
        JOIN languages l ON l.id = s.preferred_language_id
        JOIN mediums m ON m.id = s.medium_id
        LEFT JOIN student_enrollments se ON se.student_id = s.id AND se.status = 'Active'
        LEFT JOIN divisions d ON d.id = se.division_id
        LEFT JOIN standards st ON st.id = d.standard_id
        WHERE ps.parent_user_id = ?
        ORDER BY st.std_number DESC, s.full_name
      `)
      .all(row.id)
    Object.assign(user, getParentSecurityState(row.id, jti))
  }

  if (row.role_name === 'Teacher') {
    user.assigned_divisions = db
      .prepare(`
        SELECT DISTINCT d.id AS division_id, d.name AS division_name,
               st.std_number, st.label AS standard_label,
               sub.id AS subject_id, sub.name AS subject_name
        FROM teacher_assignments ta
        JOIN divisions d ON d.id = ta.division_id
        JOIN standards st ON st.id = d.standard_id
        JOIN subjects sub ON sub.id = ta.subject_id
        WHERE ta.teacher_user_id = ? AND COALESCE(ta.is_active, 1) = 1
        ORDER BY st.std_number, d.name, sub.name
      `)
      .all(row.id)
    try {
      user.class_teacher_of = db
        .prepare(`
          SELECT cta.division_id, d.name AS division_name,
                 st.std_number, st.label AS standard_label,
                 st.label || '-' || d.name AS class_label
          FROM class_teacher_assignments cta
          JOIN divisions d ON d.id = cta.division_id
          JOIN standards st ON st.id = d.standard_id
          WHERE cta.teacher_user_id = ? AND cta.is_active = 1
          ORDER BY st.std_number, d.name
        `)
        .all(row.id)
    } catch {
      user.class_teacher_of = []
    }
  }

  return user
}

async function getUserWithContextPg(userId) {
  const row = await pgGet(`
    SELECT u.id, u.email, u.full_name, u.phone, u.is_active, u.is_root_admin, r.name AS role_name
    FROM users u JOIN roles r ON r.id = u.role_id
    WHERE u.id = $1
  `, [Number(userId)])
  if (!row) return null

  const user = {
    id: Number(row.id),
    email: row.email,
    full_name: row.full_name,
    phone: row.phone,
    role: row.role_name,
    is_root_admin: row.is_root_admin === true || row.is_root_admin === 1,
    permissions: [],
    allowed_sections: [],
    children: [],
    assigned_divisions: [],
    class_teacher_of: [],
  }

  if (row.role_name === 'Admin') {
    if (user.is_root_admin) {
      // System-protected Root Admin always holds full permissions & sections
      const fullAccess = getSubAdminAccess(row.id)
      user.permissions = [
        'manage_students', 'manage_staff', 'manage_academics', 'manage_fees',
        'manage_comms', 'manage_content', 'manage_operations', 'view_reports', 'view_audit_logs',
      ]
      user.allowed_sections = fullAccess?.allowed_sections?.length
        ? fullAccess.allowed_sections
        : ['dashboard', 'today', 'students', 'timetable', 'attendance', 'homework', 'marks', 'fees', 'comms', 'transport', 'library', 'ai-teacher', 'abacus', 'vedic', 'brain-gym', 'daily-news', 'writing', 'academy', 'championship', 'ai-suite', 'reports', 'content-hub', 'manage-learning', 'staff', 'audit']
      user.module_permissions = {}
      user.scopes = { all_standards: true, all_divisions: true, all_subjects: true }
    } else {
      const modRows = await pgAll('SELECT * FROM sub_admin_module_permissions WHERE user_id = $1', [Number(row.id)]).catch(() => [])
      const matrix = {}
      for (const m of modRows) {
        matrix[m.module_name] = {
          view: Boolean(m.can_view),
          add: Boolean(m.can_add),
          edit: Boolean(m.can_edit),
          delete: Boolean(m.can_delete),
          approve: Boolean(m.can_approve),
        }
      }
      user.module_permissions = matrix
      user.scopes = { all_standards: true, all_divisions: true, all_subjects: true }
    }
  }

  if (row.role_name === 'Parent') {
    user.children = await pgAll(`
      SELECT s.id, s.reg_no, s.full_name, s.dob, s.status,
             l.code AS preferred_lang_code, l.name AS preferred_language,
             m.name AS medium, st.std_number, st.label AS standard_label,
             d.id AS division_id, d.name AS division_name,
             ps.relationship
      FROM parent_students ps
      JOIN students s ON s.id = ps.student_id
      LEFT JOIN languages l ON l.id = s.preferred_language_id
      LEFT JOIN mediums m ON m.id = s.medium_id
      LEFT JOIN student_enrollments se ON se.student_id = s.id AND se.status = 'Active'
      LEFT JOIN divisions d ON d.id = se.division_id
      LEFT JOIN standards st ON st.id = d.standard_id
      WHERE ps.parent_user_id = $1
      ORDER BY st.std_number DESC NULLS LAST, s.full_name
    `, [Number(row.id)]).catch(() => [])
  }

  if (row.role_name === 'Teacher') {
    user.assigned_divisions = await pgAll(`
      SELECT DISTINCT d.id AS division_id, d.name AS division_name,
             st.std_number, st.label AS standard_label,
             sub.id AS subject_id, sub.name AS subject_name
      FROM teacher_assignments ta
      JOIN divisions d ON d.id = ta.division_id
      JOIN standards st ON st.id = d.standard_id
      JOIN subjects sub ON sub.id = ta.subject_id
      WHERE ta.teacher_user_id = $1 AND COALESCE(ta.is_active, TRUE) = TRUE
      ORDER BY st.std_number, d.name, sub.name
    `, [Number(row.id)]).catch(() => [])
    user.class_teacher_of = await pgAll(`
      SELECT cta.division_id, d.name AS division_name,
             st.std_number, st.label AS standard_label,
             st.label || '-' || d.name AS class_label
      FROM class_teacher_assignments cta
      JOIN divisions d ON d.id = cta.division_id
      JOIN standards st ON st.id = d.standard_id
      WHERE cta.teacher_user_id = $1 AND cta.is_active = TRUE
      ORDER BY st.std_number, d.name
    `, [Number(row.id)]).catch(() => [])
  }

  return user
}

router.post('/login', async (req, res) => {
  const identifier = String(req.body?.email || req.body?.username || '').trim().toLowerCase()
  const password = String(req.body?.password || '')
  if (!identifier || !password) {
    return res.status(400).json({ error: 'Email/username and password are required.' })
  }

  if (isPgConfigured()) {
    try {
      const raw = await pgGet(`
        SELECT u.*, r.name AS role_name
        FROM users u JOIN roles r ON r.id = u.role_id
        WHERE (LOWER(u.email) = $1 OR LOWER(COALESCE(u.username, '')) = $1)
          AND u.is_active = TRUE
      `, [identifier])
      if (!raw || !verifyPassword(password, raw.password_hash)) {
        logAudit(null, 'LOGIN_FAILED_PG', 'auth', null, `identifier=${identifier}`)
        return res.status(401).json({ error: 'Invalid credentials or account not yet activated.' })
      }
      // Upgrade legacy password hashes on login
      if (needsRehash(raw.password_hash)) {
        pgQuery('UPDATE users SET password_hash = $1 WHERE id = $2', [hashPassword(password), raw.id]).catch(() => {})
      }
      // Enforce TOTP 2FA in PostgreSQL mode if enabled for this user
      const mfaRow = await pgGet(
        'SELECT is_enabled, totp_secret FROM user_mfa WHERE user_id = $1',
        [Number(raw.id)]
      ).catch(() => null)
      if (mfaRow && (mfaRow.is_enabled === true || mfaRow.is_enabled === 1) && mfaRow.totp_secret) {
        const challengeToken = crypto.randomBytes(24).toString('base64url')
        const expiresAt = new Date(Date.now() + 5 * 60 * 1000).toISOString()
        await pgQuery(
          `INSERT INTO login_2fa_challenges (user_id, challenge_token_hash, otp_hash, expires_at)
           VALUES ($1, $2, 'TOTP_REQUIRED', $3)`,
          [Number(raw.id), hashInviteToken(challengeToken), expiresAt]
        )
        logAudit(raw.id, 'LOGIN_2FA_TOTP_CHALLENGE_PG', 'auth', raw.id, `role=${raw.role_name}`)
        return res.json({
          requires_2fa: true,
          method: 'totp',
          challenge_token: challengeToken,
          expires_at: expiresAt,
          message: 'Enter the 6-digit code from your Authenticator app (or an 8-character backup recovery code).',
        })
      }
      const { token, jti, ttl } = signSessionToken(raw)
      recordUserSession(raw.id, jti, req, parseDeviceLabel(req.headers['user-agent']))
      setSessionCookie(res, token, ttl)
      logAudit(raw.id, 'LOGIN_OK_PG', 'auth', raw.id, `role=${raw.role_name}`)
      const user = await getUserWithContextPg(raw.id)
      return res.json({ data_source: 'supabase', user })
    } catch (err) {
      console.error('[PG /auth/login error]', err.message)
      return res.status(500).json({ error: 'Database login error. Please try again.' })
    }
  }

  const raw = db
    .prepare(`
      SELECT u.*, r.name AS role_name
      FROM users u JOIN roles r ON r.id = u.role_id
      WHERE (LOWER(u.email) = ? OR LOWER(COALESCE(u.username, '')) = ?) AND u.is_active = 1
    `)
    .get(identifier, identifier)

  if (!raw || !verifyPassword(password, raw.password_hash)) {
    logAudit(null, 'LOGIN_FAILED', 'auth', null, `identifier=${identifier}`)
    return res.status(401).json({ error: 'Invalid credentials or account not yet activated.' })
  }

  // Transparently upgrade legacy password hashes to stronger versioned salted scrypt
  if (needsRehash(raw.password_hash)) {
    try {
      db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hashPassword(password), raw.id)
    } catch {}
  }

  // 1) Free Authenticator App (TOTP) 2FA — zero SMS/email cost
  if (isUserTotpEnabled(raw.id)) {
    const challengeToken = crypto.randomBytes(24).toString('base64url')
    const expiresAt = new Date(Date.now() + 5 * 60 * 1000).toISOString().replace('T', ' ').slice(0, 19)
    db.prepare(`
      INSERT INTO login_2fa_challenges (user_id, challenge_token_hash, otp_hash, expires_at)
      VALUES (?, ?, ?, ?)
    `).run(raw.id, hashInviteToken(challengeToken), 'TOTP_REQUIRED', expiresAt)
    logAudit(raw.id, 'LOGIN_2FA_TOTP_CHALLENGE', 'auth', raw.id, `role=${raw.role_name}`)
    return res.json({
      requires_2fa: true,
      method: 'totp',
      challenge_token: challengeToken,
      expires_at: expiresAt,
      message: 'Enter the 6-digit code from your Authenticator app (or an 8-character backup recovery code).',
    })
  }

  // 2) Fallback global Admin 2FA OTP challenge if enabled by Root Admin
  const requireGlobal2fa = raw.role_name === 'Admin' && getSystemSetting('require_admin_2fa', 'false') === 'true'
  if (raw.two_factor_enabled === 1 || requireGlobal2fa) {
    const challengeToken = crypto.randomBytes(24).toString('base64url')
    const otpCode = String(crypto.randomInt(100000, 999999))
    const expiresAt = new Date(Date.now() + 5 * 60 * 1000).toISOString().replace('T', ' ').slice(0, 19)
    db.prepare(`
      INSERT INTO login_2fa_challenges (user_id, challenge_token_hash, otp_hash, expires_at)
      VALUES (?, ?, ?, ?)
    `).run(raw.id, hashInviteToken(challengeToken), hashInviteToken(otpCode), expiresAt)
    logAudit(raw.id, 'LOGIN_2FA_CHALLENGE', 'auth', raw.id, `role=${raw.role_name}`)
    return res.json({
      requires_2fa: true,
      method: 'otp',
      challenge_token: challengeToken,
      expires_at: expiresAt,
      // Local simulation preview only outside production
      dev_otp_preview: process.env.NODE_ENV !== 'production' && !process.env.SMTP_HOST ? otpCode : undefined,
      message: 'Enter the 6-digit verification code to complete sign in.',
    })
  }

  const { token, jti, ttl } = signSessionToken(raw)
  recordUserSession(raw.id, jti, req, parseDeviceLabel(req.headers['user-agent']))
  setSessionCookie(res, token, ttl)
  logAudit(raw.id, 'LOGIN_OK', 'auth', raw.id, `role=${raw.role_name} device=${parseDeviceLabel(req.headers['user-agent'])}`)
  return res.json({ user: getUserWithContext(raw.id, jti) })
})

// Complete 2FA sign-in verification (TOTP Authenticator App, Backup Recovery Code, or fallback OTP)
router.post('/login/verify-2fa', async (req, res) => {
  const challengeToken = String(req.body?.challenge_token || '').trim()
  const code = String(req.body?.code || '').trim()
  if (!challengeToken || code.length < 6) {
    return res.status(400).json({ error: 'Valid challenge token and verification code are required.' })
  }

  if (isPgConfigured()) {
    const ch = await pgGet(
      `SELECT * FROM login_2fa_challenges
       WHERE challenge_token_hash = $1 AND used_at IS NULL`,
      [hashInviteToken(challengeToken)]
    )
    if (!ch) return res.status(401).json({ error: 'Invalid or already used 2FA challenge.' })
    if (new Date(ch.expires_at).getTime() < Date.now()) {
      return res.status(401).json({ error: 'Verification challenge expired. Please sign in again.' })
    }
    let method = 'otp'
    if (ch.otp_hash === 'TOTP_REQUIRED') {
      const mfa = await pgGet(
        'SELECT totp_secret, is_enabled, recovery_codes_json FROM user_mfa WHERE user_id = $1',
        [Number(ch.user_id)]
      )
      if (!mfa || !mfa.is_enabled || !mfa.totp_secret) {
        return res.status(401).json({ error: '2FA is not active for this account.' })
      }
      if (verifyTotp(mfa.totp_secret, code)) {
        method = 'totp'
      } else {
        const cleanCode = code.replace(/[^A-Za-z0-9]/g, '').toUpperCase()
        const codeHash = hashInviteToken(cleanCode)
        let list = []
        try { list = JSON.parse(mfa.recovery_codes_json || '[]') } catch { list = [] }
        const idx = list.indexOf(codeHash)
        if (idx === -1) {
          logAudit(ch.user_id, 'LOGIN_2FA_FAILED_PG', 'auth', ch.user_id, 'Invalid TOTP or backup code')
          return res.status(401).json({ error: 'Incorrect Authenticator code or backup recovery code.' })
        }
        list.splice(idx, 1)
        await pgQuery(
          'UPDATE user_mfa SET recovery_codes_json = $1, updated_at = NOW() WHERE user_id = $2',
          [JSON.stringify(list), Number(ch.user_id)]
        )
        method = 'recovery_code'
      }
    } else if (ch.otp_hash !== hashInviteToken(code)) {
      logAudit(ch.user_id, 'LOGIN_2FA_FAILED_PG', 'auth', ch.user_id, 'Invalid OTP')
      return res.status(401).json({ error: 'Incorrect 6-digit verification code.' })
    }
    await pgQuery('UPDATE login_2fa_challenges SET used_at = NOW() WHERE id = $1', [ch.id])
    const raw = await pgGet(
      'SELECT u.*, r.name AS role_name FROM users u JOIN roles r ON r.id = u.role_id WHERE u.id = $1 AND u.is_active = TRUE',
      [Number(ch.user_id)]
    )
    if (!raw) return res.status(401).json({ error: 'Account disabled.' })
    const { token, jti, ttl } = signSessionToken(raw)
    recordUserSession(raw.id, jti, req, parseDeviceLabel(req.headers['user-agent']))
    setSessionCookie(res, token, ttl)
    logAudit(raw.id, 'LOGIN_OK_PG', 'auth', raw.id, `role=${raw.role_name} 2fa=${method}`)
    const user = await getUserWithContextPg(raw.id)
    return res.json({ data_source: 'supabase', user })
  }

  const ch = db.prepare(`
    SELECT * FROM login_2fa_challenges
    WHERE challenge_token_hash = ? AND used_at IS NULL
  `).get(hashInviteToken(challengeToken))
  if (!ch) return res.status(401).json({ error: 'Invalid or already used 2FA challenge.' })
  const nowStr = new Date().toISOString().replace('T', ' ').slice(0, 19)
  if (ch.expires_at < nowStr) return res.status(401).json({ error: 'Verification challenge expired. Please sign in again.' })

  let method = 'otp'
  if (ch.otp_hash === 'TOTP_REQUIRED') {
    const check = verifyUserMfaOrRecoveryCode(ch.user_id, code)
    if (!check.ok) {
      logAudit(ch.user_id, 'LOGIN_2FA_FAILED', 'auth', ch.user_id, 'Invalid TOTP or backup code')
      return res.status(401).json({ error: 'Incorrect Authenticator code or backup recovery code.' })
    }
    method = check.method
  } else if (ch.otp_hash !== hashInviteToken(code)) {
    logAudit(ch.user_id, 'LOGIN_2FA_FAILED', 'auth', ch.user_id, 'Invalid OTP')
    return res.status(401).json({ error: 'Incorrect 6-digit verification code.' })
  }

  db.prepare("UPDATE login_2fa_challenges SET used_at = datetime('now') WHERE id = ?").run(ch.id)
  const raw = db.prepare('SELECT u.*, r.name AS role_name FROM users u JOIN roles r ON r.id = u.role_id WHERE u.id = ? AND u.is_active = 1').get(ch.user_id)
  if (!raw) return res.status(401).json({ error: 'Account disabled.' })

  const { token, jti, ttl } = signSessionToken(raw)
  recordUserSession(raw.id, jti, req, parseDeviceLabel(req.headers['user-agent']))
  setSessionCookie(res, token, ttl)
  logAudit(raw.id, 'LOGIN_OK', 'auth', raw.id, `role=${raw.role_name} 2fa=${method}`)
  return res.json({ user: getUserWithContext(raw.id, jti) })
})

// Public: validate one-time invitation link so Sub Admin can set their own password
router.get('/invite/:token', (req, res) => {
  const rawToken = String(req.params.token || '').trim()
  if (rawToken.length < 20) return res.status(400).json({ error: 'Invalid invitation link.' })
  const tokenHash = hashInviteToken(rawToken)
  const row = db.prepare(`
    SELECT i.id, i.expires_at, i.used_at,
           u.full_name, u.email, u.username, u.department, u.designation, u.employee_id
    FROM account_invitations i
    JOIN users u ON u.id = i.user_id
    WHERE i.token_hash = ?
  `).get(tokenHash)
  if (!row) return res.status(404).json({ error: 'Invitation link not found or replaced.' })
  if (row.used_at) return res.status(410).json({ error: 'This invitation link has already been used.' })
  const nowStr = new Date().toISOString().replace('T', ' ').slice(0, 19)
  if (row.expires_at < nowStr) return res.status(410).json({ error: 'This invitation link has expired. Ask the Root Admin to resend it.' })
  return res.json({
    invitation: {
      full_name: row.full_name,
      email: row.email,
      username: row.username || row.email,
      department: row.department || '',
      designation: row.designation || '',
      employee_id: row.employee_id || '',
      expires_at: row.expires_at,
    },
  })
})

// Public: Sub Admin sets their own password (Root Admin never sees or stores it in plaintext)
router.post('/invite/accept', (req, res) => {
  const rawToken = String(req.body?.token || '').trim()
  const password = String(req.body?.password || '')
  if (rawToken.length < 20) return res.status(400).json({ error: 'Invalid invitation link.' })
  const policyError = validatePasswordPolicy(password)
  if (policyError) return res.status(400).json({ error: policyError })

  const tokenHash = hashInviteToken(rawToken)
  const row = db.prepare(`
    SELECT i.id, i.user_id, i.expires_at, i.used_at, u.email
    FROM account_invitations i
    JOIN users u ON u.id = i.user_id
    WHERE i.token_hash = ?
  `).get(tokenHash)
  if (!row) return res.status(404).json({ error: 'Invitation link not found or replaced.' })
  if (row.used_at) return res.status(410).json({ error: 'This invitation link has already been used.' })
  const nowStr = new Date().toISOString().replace('T', ' ').slice(0, 19)
  if (row.expires_at < nowStr) return res.status(410).json({ error: 'This invitation link has expired.' })

  db.prepare(`
    UPDATE users
    SET password_hash = ?, is_active = 1, account_status = 'Active', token_version = token_version + 1
    WHERE id = ?
  `).run(hashPassword(password), row.user_id)
  db.prepare("UPDATE account_invitations SET used_at = datetime('now') WHERE id = ?").run(row.id)
  logAudit(row.user_id, 'INVITATION_ACCEPTED', 'users', row.user_id, `Sub Admin activated account (${row.email})`)

  return res.json({ ok: true, email: row.email, message: 'Password set successfully. You can now sign in.' })
})

// Self-signup creates Parent account only (Admin creates Teacher accounts)
router.post('/register', async (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase()
  const fullName = String(req.body?.full_name || '').trim()
  const phone = String(req.body?.phone || '').trim().slice(0, 20)
  const password = String(req.body?.password || '')
  if (!email.includes('@') || fullName.length < 2 || password.length < 8) {
    return res.status(400).json({ error: 'Valid email, name (2+ chars), and password (8+ chars) required.' })
  }
  if (isPgConfigured()) {
    try {
      const existing = await pgGet('SELECT id FROM users WHERE LOWER(email) = $1', [email])
      if (existing) return res.status(409).json({ error: 'An account with this email already exists.' })
      const parentRole = await pgGet("SELECT id FROM roles WHERE name = 'Parent'")
      const ins = await pgQuery(
        `INSERT INTO users (email, full_name, role_id, password_hash, phone, is_active, account_status)
         VALUES ($1, $2, $3, $4, $5, TRUE, 'Active') RETURNING id`,
        [email, fullName, parentRole.id, hashPassword(password), phone]
      )
      const raw = await pgGet('SELECT u.*, r.name AS role_name FROM users u JOIN roles r ON r.id = u.role_id WHERE u.id = $1', [ins.rows[0].id])
      const { token, jti, ttl } = signSessionToken(raw)
      recordUserSession(raw.id, jti, req, parseDeviceLabel(req.headers['user-agent']))
      setSessionCookie(res, token, ttl)
      logAudit(raw.id, 'REGISTER_PARENT_PG', 'users', raw.id, email)
      const user = await getUserWithContextPg(raw.id)
      return res.status(201).json({ data_source: 'supabase', user })
    } catch (err) {
      return res.status(500).json({ error: `Could not create account: ${err.message}` })
    }
  }
  if (db.prepare('SELECT id FROM users WHERE email = ?').get(email)) {
    return res.status(409).json({ error: 'An account with this email already exists.' })
  }

  const parentRoleId = db.prepare("SELECT id FROM roles WHERE name = 'Parent'").get().id
  const r = db
    .prepare('INSERT INTO users (email, full_name, role_id, password_hash, phone) VALUES (?, ?, ?, ?, ?)')
    .run(email, fullName, parentRoleId, hashPassword(password), phone)

  const raw = db
    .prepare('SELECT u.*, r.name AS role_name FROM users u JOIN roles r ON r.id = u.role_id WHERE u.id = ?')
    .get(r.lastInsertRowid)
  const { token, jti, ttl } = signSessionToken(raw)
  recordUserSession(raw.id, jti, req, parseDeviceLabel(req.headers['user-agent']))
  setSessionCookie(res, token, ttl)
  logAudit(raw.id, 'REGISTER_PARENT', 'users', raw.id, email)
  return res.status(201).json({ user: getUserWithContext(raw.id, jti) })
})

router.post('/logout', (req, res) => {
  try {
    const token = req.cookies?.smart_school_session
    if (token) {
      const decoded = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString())
      if (decoded?.jti) {
        if (isPgConfigured()) {
          pgQuery('UPDATE user_sessions SET revoked_at = NOW() WHERE jti = $1', [decoded.jti]).catch(() => {})
        } else {
          db.prepare("UPDATE user_sessions SET revoked_at = datetime('now') WHERE jti = ?").run(decoded.jti)
        }
      }
    }
  } catch {}
  clearSessionCookie(res)
  return res.json({ ok: true })
})

router.get('/me', requireAuth, async (req, res) => {
  const user = isPgConfigured()
    ? await getUserWithContextPg(req.user.id)
    : getUserWithContext(req.user.id, req.user.jti)
  if (!user) {
    clearSessionCookie(res)
    return res.status(401).json({ error: 'User not found' })
  }
  return res.json({ user })
})

export default router
