import crypto from 'node:crypto'
import pg from 'pg'

const { Pool } = pg

function sanitizeDatabaseUrl(raw) {
  const value = String(raw || '').trim()
  if (!value) return ''
  if (/\[.*\]|PROJECT-REF|YOUR[-_]?PASSWORD|YOUR[-_]?DB|placeholder/i.test(value)) {
    return ''
  }
  try {
    const parsed = new URL(value)
    if (!/^postgres(ql)?:$/i.test(parsed.protocol) || !parsed.hostname) return ''
  } catch {
    return ''
  }
  return value
}

const DATABASE_URL = sanitizeDatabaseUrl(process.env.DATABASE_URL)

export const pgPool = DATABASE_URL
  ? new Pool({
      connectionString: DATABASE_URL,
      ssl: DATABASE_URL.includes('localhost') || DATABASE_URL.includes('127.0.0.1')
        ? false
        : { rejectUnauthorized: process.env.PGSSL_REJECT_UNAUTHORIZED !== 'false' },
      max: 10,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 10000,
    })
  : null

export function isPgConfigured() {
  return Boolean(pgPool)
}

export async function pgQuery(text, params = []) {
  if (!pgPool) {
    throw new Error('DATABASE_URL is not configured.')
  }
  return pgPool.query(text, params)
}

export async function pgAll(text, params = []) {
  const res = await pgQuery(text, params)
  return res.rows
}

export async function pgGet(text, params = []) {
  const res = await pgQuery(text, params)
  return res.rows[0] || null
}

export async function pgRun(text, params = []) {
  const res = await pgQuery(text, params)
  return { rowCount: res.rowCount, rows: res.rows }
}

/**
 * Runs a callback inside a PostgreSQL transaction (BEGIN / COMMIT / ROLLBACK).
 */
export async function pgTransaction(fn) {
  if (!pgPool) throw new Error('DATABASE_URL is not configured.')
  const client = await pgPool.connect()
  try {
    await client.query('BEGIN')
    const result = await fn({
      query: (text, params = []) => client.query(text, params),
      get: async (text, params = []) => (await client.query(text, params)).rows[0] || null,
      all: async (text, params = []) => (await client.query(text, params)).rows,
    })
    await client.query('COMMIT')
    return result
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {})
    throw err
  } finally {
    client.release()
  }
}

function hashPgPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex')
  const derived = crypto.scryptSync(password, salt, 64).toString('hex')
  return `${salt}:${derived}`
}

/**
 * Ensures the protected Root Admin account exists in PostgreSQL
 * so auth migration never locks out the administrator. Safe to run on every boot.
 */
export async function ensurePgBootstrap() {
  if (!pgPool) return { ok: false, skipped: true }
  try {
    await pgQuery(`
      INSERT INTO roles (name) VALUES ('Admin'), ('Teacher'), ('Parent')
      ON CONFLICT (name) DO NOTHING
    `)
    await pgQuery(`
      CREATE TABLE IF NOT EXISTS user_sessions (
        id BIGSERIAL PRIMARY KEY,
        user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        jti TEXT NOT NULL,
        device_label TEXT NOT NULL DEFAULT 'Web Browser',
        user_agent TEXT NOT NULL DEFAULT '',
        ip_address TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL DEFAULT (NOW()::TEXT),
        last_seen_at TEXT NOT NULL DEFAULT (NOW()::TEXT),
        revoked_at TEXT,
        session_mode TEXT NOT NULL DEFAULT 'parent',
        locked_child_id INTEGER
      )
    `)
    await pgQuery(`
      ALTER TABLE user_sessions
      ADD COLUMN IF NOT EXISTS session_mode TEXT NOT NULL DEFAULT 'parent'
    `)
    await pgQuery(`
      ALTER TABLE user_sessions
      ADD COLUMN IF NOT EXISTS locked_child_id INTEGER
    `)
    await pgQuery('CREATE UNIQUE INDEX IF NOT EXISTS idx_user_sessions_jti ON user_sessions(jti)')
    await pgQuery(`
      ALTER TABLE IF EXISTS topper_records
      ADD COLUMN IF NOT EXISTS show_in_public_banner INTEGER NOT NULL DEFAULT 1
    `)
    await pgQuery(`
      ALTER TABLE IF EXISTS exams
      ADD COLUMN IF NOT EXISTS exam_type_id INTEGER
    `)
    // Ensure Communication tables exist in PostgreSQL (zero manual SQL needed)
    await pgQuery(`
      CREATE TABLE IF NOT EXISTS notices (
        id BIGSERIAL PRIMARY KEY,
        title TEXT NOT NULL,
        body TEXT NOT NULL,
        scope TEXT NOT NULL DEFAULT 'School',
        is_published BOOLEAN NOT NULL DEFAULT TRUE,
        created_by BIGINT REFERENCES users(id) ON DELETE SET NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `)
    await pgQuery(`
      CREATE TABLE IF NOT EXISTS messages (
        id BIGSERIAL PRIMARY KEY,
        sender_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        recipient_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        student_id BIGINT REFERENCES students(id) ON DELETE SET NULL,
        body TEXT NOT NULL,
        is_read BOOLEAN NOT NULL DEFAULT FALSE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `)
    await pgQuery('CREATE INDEX IF NOT EXISTS idx_pg_messages_sender ON messages(sender_id, created_at DESC)')
    await pgQuery('CREATE INDEX IF NOT EXISTS idx_pg_messages_recipient ON messages(recipient_id, created_at DESC)')
    // Ensure 2FA & password reset tables exist in PostgreSQL
    await pgQuery(`
      CREATE TABLE IF NOT EXISTS user_mfa (
        user_id BIGINT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        totp_secret TEXT,
        is_enabled BOOLEAN NOT NULL DEFAULT FALSE,
        recovery_codes_json TEXT NOT NULL DEFAULT '[]',
        enabled_at TIMESTAMPTZ,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `)
    await pgQuery(`
      CREATE TABLE IF NOT EXISTS login_2fa_challenges (
        id BIGSERIAL PRIMARY KEY,
        user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        challenge_token_hash TEXT UNIQUE NOT NULL,
        otp_hash TEXT NOT NULL,
        expires_at TIMESTAMPTZ NOT NULL,
        used_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `)
    await pgQuery(`
      CREATE TABLE IF NOT EXISTS password_reset_requests (
        id BIGSERIAL PRIMARY KEY,
        user_id BIGINT REFERENCES users(id) ON DELETE SET NULL,
        identifier TEXT NOT NULL,
        note TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'Pending',
        token_hash TEXT,
        expires_at TIMESTAMPTZ,
        issued_by BIGINT REFERENCES users(id) ON DELETE SET NULL,
        used_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `)
    const rootEmail = String(process.env.ROOT_ADMIN_EMAIL || 'root@school.local').trim().toLowerCase()
    const existing = await pgGet(
      "SELECT id FROM users WHERE LOWER(email) = $1 OR LOWER(COALESCE(username, '')) = 'rootadmin' OR is_root_admin = TRUE LIMIT 1",
      [rootEmail]
    )
    if (!existing) {
      const adminRole = await pgGet("SELECT id FROM roles WHERE name = 'Admin'")
      const rootPass = String(process.env.ROOT_ADMIN_PASSWORD || 'RootAdmin@123')
      await pgQuery(
        `
          INSERT INTO users (email, username, full_name, role_id, password_hash, phone, is_root_admin, is_active, account_status)
          VALUES ($1, $2, $3, $4, $5, $6, TRUE, TRUE, 'Active')
          ON CONFLICT DO NOTHING
        `,
        [rootEmail, 'rootadmin', 'System Root Admin', adminRole.id, hashPgPassword(rootPass), '9820000001']
      )
    }
    return { ok: true, ensured_root_admin: !existing }
  } catch (err) {
    console.warn('[PG Bootstrap] warning:', err.message)
    return { ok: false, error: err.message }
  }
}

export async function checkPgHealth() {
  if (!pgPool) {
    return { connected: false, reason: 'DATABASE_URL not set' }
  }
  const t0 = Date.now()
  try {
    const ping = await pgPool.query('SELECT NOW() AS server_time')
    const counts = await pgPool.query(`
      SELECT
        (SELECT COUNT(*)::int FROM roles) AS roles,
        (SELECT COUNT(*)::int FROM users) AS users,
        (SELECT COUNT(*)::int FROM students) AS students,
        (SELECT COUNT(*)::int FROM standards) AS standards,
        (SELECT COUNT(*)::int FROM divisions) AS divisions,
        (SELECT COUNT(*)::int FROM subjects) AS subjects,
        (SELECT COUNT(*)::int FROM academic_years) AS academic_years
    `)
    return {
      connected: true,
      latency_ms: Date.now() - t0,
      server_time: ping.rows[0]?.server_time,
      counts: counts.rows[0],
    }
  } catch (err) {
    return {
      connected: false,
      latency_ms: Date.now() - t0,
      error: err.message,
    }
  }
}
