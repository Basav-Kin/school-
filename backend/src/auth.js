import crypto from 'node:crypto'
import jwt from 'jsonwebtoken'
import { db } from './db.js'
import { isPgConfigured, pgGet, pgQuery } from './pgDb.js'

if (process.env.NODE_ENV === 'production' && !process.env.JWT_SECRET) {
  throw new Error('FATAL: JWT_SECRET environment variable must be set in production.')
}
const JWT_SECRET = process.env.JWT_SECRET || crypto.randomBytes(48).toString('hex')
export const COOKIE_NAME = 'smart_school_session'
const TOKEN_TTL_SECONDS = 60 * 60 * 8

const SCRYPT_N = 16384
const SCRYPT_R = 8
const SCRYPT_P = 1
const SCRYPT_KEYLEN = 64

export function hashPassword(password) {
  const salt = crypto.randomBytes(32).toString('hex')
  const derived = crypto.scryptSync(password, salt, SCRYPT_KEYLEN, { N: SCRYPT_N, r: SCRYPT_R, p: SCRYPT_P }).toString('hex')
  return `scrypt$${SCRYPT_N}$${SCRYPT_R}$${SCRYPT_P}$${salt}$${derived}`
}

export function needsRehash(storedHash) {
  if (typeof storedHash !== 'string') return false
  return !storedHash.startsWith(`scrypt$${SCRYPT_N}$${SCRYPT_R}$${SCRYPT_P}$`)
}

export function verifyPassword(password, storedHash) {
  if (typeof password !== 'string' || typeof storedHash !== 'string') return false
  if (storedHash.startsWith('scrypt$')) {
    const parts = storedHash.split('$')
    if (parts.length !== 6) return false
    const N = Number(parts[1])
    const r = Number(parts[2])
    const p = Number(parts[3])
    const salt = parts[4]
    const keyHex = parts[5]
    if (!Number.isFinite(N) || !Number.isFinite(r) || !Number.isFinite(p) || !salt || !keyHex) return false
    try {
      const expected = Buffer.from(keyHex, 'hex')
      const derived = crypto.scryptSync(password, salt, expected.length, { N, r, p })
      if (derived.length !== expected.length) return false
      return crypto.timingSafeEqual(derived, expected)
    } catch {
      return false
    }
  }
  const parts = storedHash.split(':')
  if (parts.length !== 2) return false
  const [salt, keyHex] = parts
  const expected = Buffer.from(keyHex, 'hex')
  const derived = crypto.scryptSync(password, salt, expected.length)
  if (derived.length !== expected.length) return false
  return crypto.timingSafeEqual(derived, expected)
}

function getSessionTtlSeconds() {
  if (isPgConfigured()) {
    const hrs = Number(process.env.SESSION_TIMEOUT_HOURS)
    if (Number.isFinite(hrs) && hrs >= 1 && hrs <= 72) return Math.round(hrs * 3600)
    return TOKEN_TTL_SECONDS
  }
  try {
    const row = db.prepare("SELECT value FROM system_settings WHERE key = 'session_timeout_hours'").get()
    const hrs = Number(row?.value)
    if (Number.isFinite(hrs) && hrs >= 1 && hrs <= 72) return Math.round(hrs * 3600)
  } catch {}
  return TOKEN_TTL_SECONDS
}

export function signSessionToken(user) {
  const jti = crypto.randomBytes(16).toString('hex')
  const ttl = getSessionTtlSeconds()
  const token = jwt.sign(
    {
      sub: user.id,
      email: user.email,
      role: user.role_name,
      name: user.full_name,
      tv: user.token_version || 1,
      jti,
    },
    JWT_SECRET,
    { expiresIn: ttl }
  )
  return { token, jti, ttl }
}

export async function recordUserSession(userId, jti, req, deviceLabel = 'Web Browser') {
  const ua = String(req?.headers?.['user-agent'] || '').slice(0, 240)
  const ip = String(req?.ip || req?.socket?.remoteAddress || '').slice(0, 64)
  if (isPgConfigured()) {
    await pgQuery(
      `INSERT INTO user_sessions (user_id, jti, device_label, user_agent, ip_address)
       VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING`,
      [Number(userId), jti, String(deviceLabel).slice(0, 80), ua, ip]
    )
    return
  }
  db.prepare(`
    INSERT INTO user_sessions (user_id, jti, device_label, user_agent, ip_address)
    VALUES (?, ?, ?, ?, ?)
  `).run(Number(userId), jti, String(deviceLabel).slice(0, 80), ua, ip)
}

function isHttpsResponse(res) {
  const req = res?.req
  const proto = String(req?.headers?.['x-forwarded-proto'] || '').split(',')[0].trim()
  return Boolean(process.env.NODE_ENV === 'production' || req?.secure || proto === 'https')
}

export function setSessionCookie(res, token, ttlSeconds = null) {
  const ttl = ttlSeconds || getSessionTtlSeconds()
  const secure = isHttpsResponse(res)
  res.cookie(COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: secure ? 'none' : 'lax',
    secure,
    partitioned: secure,
    maxAge: ttl * 1000,
    path: '/',
  })
}

export function clearSessionCookie(res) {
  const secure = isHttpsResponse(res)
  res.clearCookie(COOKIE_NAME, {
    httpOnly: true,
    sameSite: secure ? 'none' : 'lax',
    secure,
    partitioned: secure,
    path: '/',
  })
}

export async function requireAuth(req, res, next) {
  const token = req.cookies?.[COOKIE_NAME]
  if (!token) return res.status(401).json({ error: 'Authentication required' })
  let payload
  try {
    payload = jwt.verify(token, JWT_SECRET, { algorithms: ['HS256'] })
  } catch {
    clearSessionCookie(res)
    return res.status(401).json({ error: 'Invalid or expired session' })
  }
  if (!payload.jti) {
    clearSessionCookie(res)
    return res.status(401).json({ error: 'Session could not be verified. Please sign in again.' })
  }

  try {
    if (isPgConfigured()) {
      const row = await pgGet(
        `SELECT u.is_active, u.token_version, u.is_root_admin, r.name AS role_name
         FROM users u JOIN roles r ON r.id = u.role_id
         WHERE u.id = $1`,
        [Number(payload.sub)]
      )
      const isActive = row && (row.is_active === true || row.is_active === 1)
      if (!row || !isActive || (payload.tv && Number(row.token_version) !== Number(payload.tv))) {
        clearSessionCookie(res)
        return res.status(401).json({ error: 'Session revoked or account disabled' })
      }
      const sess = await pgGet(
        'SELECT id, revoked_at, session_mode, locked_child_id FROM user_sessions WHERE jti = $1 AND user_id = $2',
        [payload.jti, Number(payload.sub)]
      )
      if (sess?.revoked_at) {
        clearSessionCookie(res)
        return res.status(401).json({ error: 'This device session was revoked' })
      }
      if (!sess && row.role_name === 'Parent') {
        clearSessionCookie(res)
        return res.status(401).json({ error: 'Parent session could not be verified. Please sign in again.' })
      }
      const sessionMode = sess ? sess.session_mode : 'parent'
      const lockedChildId = sessionMode === 'child' ? Number(sess?.locked_child_id) : null
      if (sess && (!['parent', 'child'].includes(sessionMode) || (sessionMode === 'child' && (!Number.isInteger(lockedChildId) || lockedChildId <= 0)))) {
        clearSessionCookie(res)
        return res.status(401).json({ error: 'Session state is invalid. Please sign in again.' })
      }
      if (sess) pgQuery('UPDATE user_sessions SET last_seen_at = NOW()::TEXT WHERE id = $1', [sess.id]).catch(() => {})
      req.user = {
        id: Number(payload.sub),
        email: payload.email,
        role: row.role_name,
        name: payload.name,
        is_root_admin: row.is_root_admin === true || row.is_root_admin === 1,
        jti: payload.jti || null,
        session_mode: sessionMode,
        locked_child_id: lockedChildId,
      }
      return next()
    }

    const row = db.prepare(`
      SELECT u.is_active, u.token_version, u.is_root_admin, r.name AS role_name
      FROM users u JOIN roles r ON r.id = u.role_id
      WHERE u.id = ?
    `).get(payload.sub)
    if (!row || row.is_active !== 1 || (payload.tv && row.token_version !== payload.tv)) {
      clearSessionCookie(res)
      return res.status(401).json({ error: 'Session revoked or account disabled' })
    }
    if (payload.jti) {
      let sess = null
      sess = db.prepare(`
        SELECT id, revoked_at, session_mode, locked_child_id
        FROM user_sessions WHERE jti = ? AND user_id = ?
      `).get(payload.jti, payload.sub)
      if (sess && sess.revoked_at) {
        clearSessionCookie(res)
        return res.status(401).json({ error: 'This device session was revoked' })
      }
      if (!sess && row.role_name === 'Parent') {
        clearSessionCookie(res)
        return res.status(401).json({ error: 'Parent session could not be verified. Please sign in again.' })
      }
      const sessionMode = sess ? sess.session_mode : 'parent'
      const lockedChildId = sessionMode === 'child' ? Number(sess?.locked_child_id) : null
      if (sess && (!['parent', 'child'].includes(sessionMode) || (sessionMode === 'child' && (!Number.isInteger(lockedChildId) || lockedChildId <= 0)))) {
        clearSessionCookie(res)
        return res.status(401).json({ error: 'Session state is invalid. Please sign in again.' })
      }
      if (sess) {
        db.prepare("UPDATE user_sessions SET last_seen_at = datetime('now') WHERE id = ?").run(sess.id)
      }
      req.user = {
        id: payload.sub,
        email: payload.email,
        role: row.role_name,
        name: payload.name,
        is_root_admin: row.is_root_admin === 1,
        jti: payload.jti || null,
        session_mode: sessionMode,
        locked_child_id: lockedChildId,
      }
      return next()
    }
    req.user = {
      id: payload.sub,
      email: payload.email,
      role: row.role_name,
      name: payload.name,
      is_root_admin: row.is_root_admin === 1,
      jti: payload.jti || null,
      session_mode: 'parent',
      locked_child_id: null,
    }
    return next()
  } catch (err) {
    return next(err)
  }
}

export function requireRole(...allowedRoles) {
  return (req, res, next) => {
    if (!req.user) return res.status(401).json({ error: 'Authentication required' })
    if (!allowedRoles.includes(req.user.role)) {
      return res.status(403).json({ error: 'Forbidden: insufficient permissions' })
    }
    next()
  }
}

export function requireParentMode(req, res, next) {
  if (!req.user) return res.status(401).json({ error: 'Authentication required' })
  if (req.user.role === 'Parent' && req.user.session_mode === 'child') {
    return res.status(403).json({
      error: 'Exit Child Learning Space with your Parent PIN to access this section.',
      code: 'PARENT_MODE_REQUIRED',
    })
  }
  return next()
}

// Enforce Root Admin OR Sub Admin module×action permission from DB matrix
export function hasModulePermission(user, moduleName, action = 'view') {
  if (!user) return false
  if (user.is_root_admin) return true
  if (user.role !== 'Admin') return false
  const colMap = {
    view: 'can_view',
    add: 'can_add',
    edit: 'can_edit',
    delete: 'can_delete',
    approve: 'can_approve',
  }
  const col = colMap[action]
  if (!col) return false
  try {
    const row = db
      .prepare(`SELECT ${col} AS allowed FROM sub_admin_module_permissions WHERE user_id = ? AND lower(module_name) = lower(?) LIMIT 1`)
      .get(user.id, moduleName)
    return Boolean(row && row.allowed === 1)
  } catch {
    return false
  }
}

export function requireModulePermission(moduleName, action = 'view') {
  return async (req, res, next) => {
    if (!req.user) return res.status(401).json({ error: 'Authentication required' })
    const allowed = isPgConfigured()
      ? await hasModulePermissionPg(req.user, moduleName, action)
      : hasModulePermission(req.user, moduleName, action)
    if (allowed) return next()
    logAudit(req.user.id, 'RBAC_DENIED', moduleName, null, `action=${action} role=${req.user.role}`)
    return res.status(403).json({ error: `Forbidden: missing ${moduleName} (${action}) permission.` })
  }
}

// Strict ownership helpers: zero cross-family or cross-class data leaks
export function getParentStudentIds(parentUserId) {
  return db
    .prepare('SELECT student_id FROM parent_students WHERE parent_user_id = ?')
    .all(parentUserId)
    .map((r) => r.student_id)
}

export function getTeacherDivisionIds(teacherUserId) {
  return db
    .prepare('SELECT DISTINCT division_id FROM teacher_assignments WHERE teacher_user_id = ?')
    .all(teacherUserId)
    .map((r) => r.division_id)
}

export function canAccessStudent(user, studentId) {
  if (user.role === 'Admin') return true
  if (user.role === 'Parent') {
    if (user.session_mode === 'child' && user.locked_child_id && Number(user.locked_child_id) !== Number(studentId)) {
      return false
    }
    const row = db
      .prepare('SELECT 1 FROM parent_students WHERE parent_user_id = ? AND student_id = ?')
      .get(user.id, studentId)
    return Boolean(row)
  }
  if (user.role === 'Teacher') {
    const row = db
      .prepare(`
        SELECT 1
        FROM student_enrollments se
        JOIN teacher_assignments ta ON ta.division_id = se.division_id
        WHERE se.student_id = ? AND se.status = 'Active' AND ta.teacher_user_id = ?
        LIMIT 1
      `)
      .get(studentId, user.id)
    return Boolean(row)
  }
  return false
}

export function logAudit(userId, action, entityType, entityId = null, details = '') {
  if (isPgConfigured()) {
    pgQuery(
      `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details)
       VALUES ($1, $2, $3, $4, $5)`,
      [userId ? Number(userId) : null, action, entityType, entityId ? Number(entityId) : null, String(details).slice(0, 500)]
    ).catch(() => {})
    return
  }
  try {
    db.prepare(`
      INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details)
      VALUES (?, ?, ?, ?, ?)
    `).run(userId || null, action, entityType, entityId, String(details).slice(0, 500))
  } catch {
    // Audit logging must not crash user requests
  }
}

// Async PostgreSQL ownership & permission helpers (used by migrated PG routes)
export async function getParentStudentIdsPg(parentUserId) {
  const rows = await pgQuery(
    'SELECT student_id FROM parent_students WHERE parent_user_id = $1',
    [Number(parentUserId)]
  )
  return rows.rows.map((r) => Number(r.student_id))
}

export async function getTeacherDivisionIdsPg(teacherUserId) {
  const rows = await pgQuery(
    'SELECT DISTINCT division_id FROM teacher_assignments WHERE teacher_user_id = $1 AND COALESCE(is_active, TRUE) = TRUE',
    [Number(teacherUserId)]
  )
  return rows.rows.map((r) => Number(r.division_id))
}

export async function canAccessStudentPg(user, studentId) {
  if (!user) return false
  if (user.role === 'Admin') return true
  if (user.role === 'Parent') {
    if (user.session_mode === 'child' && user.locked_child_id && Number(user.locked_child_id) !== Number(studentId)) {
      return false
    }
    const row = await pgGet(
      'SELECT 1 FROM parent_students WHERE parent_user_id = $1 AND student_id = $2',
      [Number(user.id), Number(studentId)]
    )
    return Boolean(row)
  }
  if (user.role === 'Teacher') {
    const row = await pgGet(
      `SELECT 1
       FROM student_enrollments se
       JOIN teacher_assignments ta ON ta.division_id = se.division_id
       WHERE se.student_id = $1 AND se.status = 'Active'
         AND ta.teacher_user_id = $2 AND COALESCE(ta.is_active, TRUE) = TRUE
       LIMIT 1`,
      [Number(studentId), Number(user.id)]
    )
    return Boolean(row)
  }
  return false
}

export async function hasModulePermissionPg(user, moduleName, action = 'view') {
  if (!user) return false
  if (user.is_root_admin === true) return true
  if (user.role !== 'Admin') return false
  const colMap = {
    view: 'can_view',
    add: 'can_add',
    edit: 'can_edit',
    delete: 'can_delete',
    approve: 'can_approve',
  }
  const col = colMap[action]
  if (!col) return false
  try {
    const row = await pgGet(
      `SELECT ${col} AS allowed FROM sub_admin_module_permissions WHERE user_id = $1 AND LOWER(module_name) = LOWER($2) LIMIT 1`,
      [Number(user.id), moduleName]
    )
    return Boolean(row && (row.allowed === true || row.allowed === 1))
  } catch {
    return false
  }
}
