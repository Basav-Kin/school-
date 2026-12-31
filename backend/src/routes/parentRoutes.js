import { Router } from 'express'
import rateLimit from 'express-rate-limit'
import { db } from '../db.js'
import { isPgConfigured, pgAll, pgGet, pgQuery } from '../pgDb.js'
import {
  canAccessStudent,
  canAccessStudentPg,
  getParentStudentIds,
  getParentStudentIdsPg,
  hashPassword,
  logAudit,
  requireAuth,
  requireParentMode,
  requireRole,
  verifyPassword,
} from '../auth.js'

const router = Router()

const pinLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 15,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many PIN attempts. Please wait 15 minutes and try again.' },
})

export function initParentModule() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS parent_security (
      user_id INTEGER PRIMARY KEY,
      pin_hash TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS child_link_requests (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      parent_user_id INTEGER NOT NULL,
      reg_no TEXT NOT NULL,
      dob TEXT DEFAULT '',
      relationship TEXT NOT NULL DEFAULT 'Parent',
      note TEXT DEFAULT '',
      status TEXT NOT NULL DEFAULT 'Pending',
      student_id INTEGER,
      reviewed_by INTEGER,
      reviewed_at TEXT,
      admin_note TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (parent_user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE SET NULL,
      FOREIGN KEY (reviewed_by) REFERENCES users(id) ON DELETE SET NULL
    );
  `)
  try { db.exec("ALTER TABLE user_sessions ADD COLUMN session_mode TEXT NOT NULL DEFAULT 'parent'") } catch {}
  try { db.exec('ALTER TABLE user_sessions ADD COLUMN locked_child_id INTEGER') } catch {}
}

export function getParentSecurityState(userId, jti = null) {
  let hasPin = false
  try {
    const row = db.prepare('SELECT 1 AS ok FROM parent_security WHERE user_id = ?').get(userId)
    hasPin = Boolean(row)
  } catch {}
  let sessionMode = 'parent'
  let lockedChildId = null
  if (jti) {
    try {
      const sess = db.prepare('SELECT session_mode, locked_child_id FROM user_sessions WHERE jti = ?').get(jti)
      if (sess?.session_mode === 'child' && sess?.locked_child_id) {
        sessionMode = 'child'
        lockedChildId = Number(sess.locked_child_id)
      }
    } catch {}
  }
  return { has_pin: hasPin, session_mode: sessionMode, locked_child_id: lockedChildId }
}

async function getParentSecurityStatePg(userId, jti = null) {
  let hasPin = false
  try {
    const row = await pgGet('SELECT 1 AS ok FROM parent_security WHERE user_id = $1', [Number(userId)])
    hasPin = Boolean(row)
  } catch {}
  let sessionMode = 'parent'
  let lockedChildId = null
  if (jti) {
    try {
      const sess = await pgGet('SELECT session_mode, locked_child_id FROM user_sessions WHERE jti = $1', [jti])
      if (sess?.session_mode === 'child' && sess?.locked_child_id) {
        sessionMode = 'child'
        lockedChildId = Number(sess.locked_child_id)
      }
    } catch {}
  }
  return { has_pin: hasPin, session_mode: sessionMode, locked_child_id: lockedChildId }
}

router.use(requireAuth)

// Parent: current PIN & session mode status
router.get('/status', requireRole('Parent'), async (req, res) => {
  if (isPgConfigured()) {
    return res.json(await getParentSecurityStatePg(req.user.id, req.user.jti))
  }
  return res.json(getParentSecurityState(req.user.id, req.user.jti))
})

// Parent: set first-time 4-digit PIN or change existing PIN (blocked in Child Mode)
router.post('/pin', requireRole('Parent'), requireParentMode, pinLimiter, async (req, res) => {
  const newPin = String(req.body?.pin || '').trim()
  const currentPin = String(req.body?.current_pin || '').trim()
  const accountPassword = String(req.body?.account_password || '')

  if (!/^\d{4}$/.test(newPin)) {
    return res.status(400).json({ error: 'Parent PIN must be exactly 4 digits.' })
  }

  if (isPgConfigured()) {
    const existing = await pgGet('SELECT pin_hash FROM parent_security WHERE user_id = $1', [Number(req.user.id)])
    if (existing) {
      let verified = false
      if (/^\d{4}$/.test(currentPin) && verifyPassword(currentPin, existing.pin_hash)) {
        verified = true
      } else if (accountPassword) {
        const u = await pgGet('SELECT password_hash FROM users WHERE id = $1', [Number(req.user.id)])
        if (u && verifyPassword(accountPassword, u.password_hash)) verified = true
      }
      if (!verified) {
        logAudit(req.user.id, 'PARENT_PIN_CHANGE_FAILED', 'parent_security', req.user.id, 'Invalid current PIN or password')
        return res.status(403).json({ error: 'Enter your current 4-digit PIN or account password to change the PIN.' })
      }
    }
    await pgQuery(
      `INSERT INTO parent_security (user_id, pin_hash, updated_at)
       VALUES ($1, $2, NOW()::TEXT)
       ON CONFLICT (user_id) DO UPDATE SET pin_hash = EXCLUDED.pin_hash, updated_at = NOW()::TEXT`,
      [Number(req.user.id), hashPassword(newPin)]
    )
    logAudit(req.user.id, existing ? 'PARENT_PIN_UPDATED' : 'PARENT_PIN_SET', 'parent_security', req.user.id, '4-digit PIN hashed & saved')
    return res.json({ ok: true, has_pin: true, message: existing ? 'Parent PIN updated.' : 'Parent PIN created.' })
  }

  const existing = db.prepare('SELECT pin_hash FROM parent_security WHERE user_id = ?').get(req.user.id)
  if (existing) {
    let verified = false
    if (/^\d{4}$/.test(currentPin) && verifyPassword(currentPin, existing.pin_hash)) {
      verified = true
    } else if (accountPassword) {
      const u = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(req.user.id)
      if (u && verifyPassword(accountPassword, u.password_hash)) verified = true
    }
    if (!verified) {
      logAudit(req.user.id, 'PARENT_PIN_CHANGE_FAILED', 'parent_security', req.user.id, 'Invalid current PIN or password')
      return res.status(403).json({ error: 'Enter your current 4-digit PIN or account password to change the PIN.' })
    }
  }

  db.prepare(`
    INSERT INTO parent_security (user_id, pin_hash, updated_at)
    VALUES (?, ?, datetime('now'))
    ON CONFLICT(user_id) DO UPDATE SET
      pin_hash = excluded.pin_hash,
      updated_at = datetime('now')
  `).run(req.user.id, hashPassword(newPin))

  logAudit(req.user.id, existing ? 'PARENT_PIN_UPDATED' : 'PARENT_PIN_SET', 'parent_security', req.user.id, '4-digit PIN hashed & saved')
  return res.json({ ok: true, has_pin: true, message: existing ? 'Parent PIN updated.' : 'Parent PIN created.' })
})

// Parent: lock current device session into Child Learning Space for one linked child
router.post('/mode/child', requireRole('Parent'), pinLimiter, async (req, res) => {
  const sid = Number(req.body?.student_id)
  if (!Number.isInteger(sid) || sid <= 0) {
    return res.status(400).json({ error: 'Select a valid child profile.' })
  }
  const hasPin = isPgConfigured()
    ? Boolean(await pgGet('SELECT 1 FROM parent_security WHERE user_id = $1', [Number(req.user.id)]))
    : Boolean(db.prepare('SELECT 1 FROM parent_security WHERE user_id = ?').get(req.user.id))
  if (!hasPin) {
    return res.status(400).json({
      error: 'Set your 4-digit Parent PIN first so you can safely unlock Parent Mode later.',
      code: 'PIN_NOT_SET',
    })
  }
  if (req.user.session_mode === 'child' && Number(req.user.locked_child_id) !== sid) {
    return res.status(403).json({ error: 'Exit Child Learning Space with your Parent PIN to switch profiles.' })
  }
  const canAccess = isPgConfigured()
    ? await canAccessStudentPg(req.user, sid)
    : canAccessStudent(req.user, sid)
  if (!canAccess) {
    return res.status(403).json({ error: 'You can only open a linked child profile.' })
  }
  if (!req.user.jti) {
    return res.status(400).json({ error: 'Active session not found. Please sign in again.' })
  }

  if (isPgConfigured()) {
    const session = await pgQuery(
      "UPDATE user_sessions SET session_mode = 'child', locked_child_id = $1 WHERE jti = $2 AND user_id = $3",
      [sid, req.user.jti, Number(req.user.id)]
    )
    if (session.rowCount !== 1) {
      return res.status(401).json({ error: 'Active session not found. Please sign in again.' })
    }
  } else {
    db.prepare("UPDATE user_sessions SET session_mode = 'child', locked_child_id = ? WHERE jti = ? AND user_id = ?").run(sid, req.user.jti, req.user.id)
  }

  logAudit(req.user.id, 'CHILD_MODE_ENTER', 'students', sid, 'Session locked to Child Learning Space')
  return res.json({ ok: true, session_mode: 'child', locked_child_id: sid })
})

// Parent: unlock Child Learning Space back to Parent Mode using 4-digit PIN OR account password
router.post('/mode/parent', requireRole('Parent'), pinLimiter, async (req, res) => {
  const pin = String(req.body?.pin || '').trim()
  const accountPassword = String(req.body?.account_password || '')

  let verified = false
  if (pin) {
    if (!/^\d{4}$/.test(pin)) {
      return res.status(400).json({ error: 'Enter a 4-digit Parent PIN.' })
    }
    const sec = isPgConfigured()
      ? await pgGet('SELECT pin_hash FROM parent_security WHERE user_id = $1', [Number(req.user.id)])
      : db.prepare('SELECT pin_hash FROM parent_security WHERE user_id = ?').get(req.user.id)
    if (sec && verifyPassword(pin, sec.pin_hash)) verified = true
  } else if (accountPassword) {
    const u = isPgConfigured()
      ? await pgGet('SELECT password_hash FROM users WHERE id = $1', [Number(req.user.id)])
      : db.prepare('SELECT password_hash FROM users WHERE id = ?').get(req.user.id)
    if (u && verifyPassword(accountPassword, u.password_hash)) verified = true
  } else {
    return res.status(400).json({ error: 'Enter your 4-digit Parent PIN or account password.' })
  }

  if (!verified) {
    logAudit(req.user.id, 'CHILD_MODE_EXIT_FAILED', 'parent_security', req.user.id, 'Incorrect PIN or password')
    return res.status(403).json({ error: 'Incorrect PIN or password. Staying in Child Learning Space.' })
  }

  if (req.user.jti) {
    if (isPgConfigured()) {
      const session = await pgQuery(
        "UPDATE user_sessions SET session_mode = 'parent', locked_child_id = NULL WHERE jti = $1 AND user_id = $2",
        [req.user.jti, Number(req.user.id)]
      )
      if (session.rowCount !== 1) {
        return res.status(401).json({ error: 'Active session not found. Please sign in again.' })
      }
    } else {
      db.prepare("UPDATE user_sessions SET session_mode = 'parent', locked_child_id = NULL WHERE jti = ? AND user_id = ?").run(req.user.jti, req.user.id)
    }
  }

  logAudit(req.user.id, 'CHILD_MODE_EXIT', 'parent_security', req.user.id, 'Returned to Parent Mode')
  return res.json({ ok: true, session_mode: 'parent', locked_child_id: null })
})

// Parent: All-Children Family Overview (one compact summary card per linked child)
router.get('/family-overview', requireRole('Parent'), requireParentMode, async (req, res) => {
  if (isPgConfigured()) {
    const childIds = await getParentStudentIdsPg(req.user.id)
    if (!childIds.length) return res.json({ children: [] })
    const students = await pgAll(
      `SELECT s.id, s.reg_no, s.full_name, s.status,
              COALESCE(st.label || '-' || d.name, 'Unassigned') AS class_label,
              d.id AS division_id,
              l.name AS preferred_language,
              ps.relationship
       FROM parent_students ps
       JOIN students s ON s.id = ps.student_id
       LEFT JOIN languages l ON l.id = s.preferred_language_id
       LEFT JOIN student_enrollments se ON se.student_id = s.id AND se.status = 'Active'
       LEFT JOIN divisions d ON d.id = se.division_id
       LEFT JOIN standards st ON st.id = d.standard_id
       WHERE ps.parent_user_id = $1 AND s.id = ANY($2::bigint[])
       ORDER BY st.std_number DESC NULLS LAST, s.full_name`,
      [Number(req.user.id), childIds]
    )
    const summary = []
    for (const child of students) {
      const att = await pgGet(
        `SELECT COUNT(*)::int AS total,
                SUM(CASE WHEN st.name = 'Present' THEN 1 ELSE 0 END)::int AS present
         FROM attendance a JOIN attendance_statuses st ON st.id = a.status_id
         WHERE a.student_id = $1`,
        [Number(child.id)]
      ).catch(() => ({ total: 0, present: 0 }))
      const totalDays = Number(att?.total || 0)
      const presentDays = Number(att?.present || 0)
      const hwRow = child.division_id
        ? await pgGet('SELECT COUNT(*)::int AS c FROM homework WHERE division_id = $1 AND due_date >= CURRENT_DATE', [Number(child.division_id)]).catch(() => ({ c: 0 }))
        : { c: 0 }
      const feeRow = await pgGet(
        "SELECT COUNT(*)::int AS count, COALESCE(SUM(amount - concession), 0)::float8 AS due_amount FROM fee_invoices WHERE student_id = $1 AND status != 'Paid'",
        [Number(child.id)]
      ).catch(() => ({ count: 0, due_amount: 0 }))
      const libRow = await pgGet(
        "SELECT COUNT(*)::int AS c FROM library_issues WHERE student_id = $1 AND status = 'Issued'",
        [Number(child.id)]
      ).catch(() => ({ c: 0 }))
      summary.push({
        ...child,
        attendance_pct: totalDays > 0 ? Math.round((presentDays / totalDays) * 100) : null,
        present_days: presentDays,
        total_days: totalDays,
        upcoming_homework: Number(hwRow?.c || 0),
        pending_fee_count: Number(feeRow?.count || 0),
        pending_fee_amount: Number(feeRow?.due_amount || 0),
        issued_books: Number(libRow?.c || 0),
      })
    }
    return res.json({ children: summary })
  }

  const childIds = getParentStudentIds(req.user.id)
  if (!childIds.length) return res.json({ children: [] })

  const placeholders = childIds.map(() => '?').join(',')
  const students = db.prepare(`
    SELECT s.id, s.reg_no, s.full_name, s.status,
           COALESCE(st.label || '-' || d.name, 'Unassigned') AS class_label,
           d.id AS division_id,
           l.name AS preferred_language,
           ps.relationship
    FROM parent_students ps
    JOIN students s ON s.id = ps.student_id
    JOIN languages l ON l.id = s.preferred_language_id
    LEFT JOIN student_enrollments se ON se.student_id = s.id AND se.status = 'Active'
    LEFT JOIN divisions d ON d.id = se.division_id
    LEFT JOIN standards st ON st.id = d.standard_id
    WHERE ps.parent_user_id = ? AND s.id IN (${placeholders})
    ORDER BY st.std_number DESC, s.full_name
  `).all(req.user.id, ...childIds)

  const summary = students.map((child) => {
    const att = db.prepare(`
      SELECT COUNT(*) AS total,
             SUM(CASE WHEN st.name = 'Present' THEN 1 ELSE 0 END) AS present
      FROM attendance a
      JOIN attendance_statuses st ON st.id = a.status_id
      WHERE a.student_id = ?
    `).get(child.id)
    const totalDays = Number(att?.total || 0)
    const presentDays = Number(att?.present || 0)
    const attendancePct = totalDays > 0 ? Math.round((presentDays / totalDays) * 100) : null

    const hwCount = child.division_id
      ? Number(db.prepare("SELECT COUNT(*) AS c FROM homework WHERE division_id = ? AND due_date >= date('now')").get(child.division_id)?.c || 0)
      : 0

    const feeRow = db.prepare(`
      SELECT COUNT(*) AS count, COALESCE(SUM(amount - concession), 0) AS due_amount
      FROM fee_invoices
      WHERE student_id = ? AND status != 'Paid'
    `).get(child.id)

    const issuedBooks = Number(
      db.prepare("SELECT COUNT(*) AS c FROM library_issues WHERE student_id = ? AND status = 'Issued'").get(child.id)?.c || 0
    )

    return {
      ...child,
      attendance_pct: attendancePct,
      present_days: presentDays,
      total_days: totalDays,
      upcoming_homework: hwCount,
      pending_fee_count: Number(feeRow?.count || 0),
      pending_fee_amount: Number(feeRow?.due_amount || 0),
      issued_books: issuedBooks,
    }
  })

  return res.json({ children: summary })
})

// Parent: view own Link-a-Child requests
router.get('/link-requests', requireRole('Parent'), requireParentMode, async (req, res) => {
  const rows = isPgConfigured()
    ? await pgAll(
        `SELECT id, reg_no, dob, relationship, note, status, admin_note, created_at, reviewed_at
         FROM child_link_requests WHERE parent_user_id = $1 ORDER BY id DESC`,
        [Number(req.user.id)]
      )
    : db.prepare(`
        SELECT id, reg_no, dob, relationship, note, status, admin_note, created_at, reviewed_at
        FROM child_link_requests WHERE parent_user_id = ? ORDER BY id DESC
      `).all(req.user.id)
  return res.json({ requests: rows })
})

// Parent: submit Link-a-Child request (never leaks whether reg_no exists)
router.post('/link-requests', requireRole('Parent'), requireParentMode, async (req, res) => {
  const regNo = String(req.body?.reg_no || '').trim().toUpperCase().slice(0, 32)
  const dob = String(req.body?.dob || '').trim()
  const allowedRel = ['Father', 'Mother', 'Guardian', 'Parent']
  const relationship = allowedRel.includes(req.body?.relationship) ? req.body.relationship : 'Parent'
  const note = String(req.body?.note || '').trim().slice(0, 240)

  if (regNo.length < 3 || !/^[A-Z0-9/-]+$/.test(regNo)) {
    return res.status(400).json({ error: 'Enter a valid student Registration No (letters, numbers, hyphen, or slash).' })
  }
  if (dob && !/^\d{4}-\d{2}-\d{2}$/.test(dob)) {
    return res.status(400).json({ error: 'Date of birth must use YYYY-MM-DD format.' })
  }

  if (isPgConfigured()) {
    const dup = await pgGet(
      "SELECT id FROM child_link_requests WHERE parent_user_id = $1 AND UPPER(reg_no) = $2 AND status = 'Pending'",
      [Number(req.user.id), regNo]
    )
    if (dup) {
      return res.status(409).json({ error: 'You already have a pending request for this Registration No.' })
    }
    const row = await pgGet(
      `INSERT INTO child_link_requests (parent_user_id, reg_no, dob, relationship, note, status)
       VALUES ($1, $2, $3, $4, $5, 'Pending') RETURNING id`,
      [Number(req.user.id), regNo, dob, relationship, note]
    )
    logAudit(req.user.id, 'CHILD_LINK_REQUEST_CREATE', 'child_link_requests', row?.id, `reg_no=${regNo}`)
    return res.status(201).json({ ok: true, id: Number(row?.id), message: 'Request submitted for School Admin verification.' })
  }

  const dup = db.prepare(`
    SELECT id FROM child_link_requests
    WHERE parent_user_id = ? AND UPPER(reg_no) = ? AND status = 'Pending'
  `).get(req.user.id, regNo)
  if (dup) {
    return res.status(409).json({ error: 'You already have a pending request for this Registration No.' })
  }

  const r = db.prepare(`
    INSERT INTO child_link_requests (parent_user_id, reg_no, dob, relationship, note, status)
    VALUES (?, ?, ?, ?, ?, 'Pending')
  `).run(req.user.id, regNo, dob, relationship, note)

  logAudit(req.user.id, 'CHILD_LINK_REQUEST_CREATE', 'child_link_requests', r.lastInsertRowid, `reg_no=${regNo}`)
  return res.status(201).json({
    ok: true,
    id: Number(r.lastInsertRowid),
    message: 'Request submitted for School Admin verification.',
  })
})

// Admin: list pending/all Link-a-Child requests with optional exact student match preview
router.get('/admin/link-requests', requireRole('Admin'), async (_req, res) => {
  const rows = isPgConfigured()
    ? await pgAll(`
        SELECT r.*,
               u.full_name AS parent_name, u.email AS parent_email, u.phone AS parent_phone,
               s.id AS matched_student_id, s.full_name AS matched_student_name, s.dob AS matched_student_dob,
               COALESCE(st.label || '-' || d.name, 'Unassigned') AS matched_class_label
        FROM child_link_requests r
        JOIN users u ON u.id = r.parent_user_id
        LEFT JOIN students s ON UPPER(s.reg_no) = UPPER(r.reg_no)
        LEFT JOIN student_enrollments se ON se.student_id = s.id AND se.status = 'Active'
        LEFT JOIN divisions d ON d.id = se.division_id
        LEFT JOIN standards st ON st.id = d.standard_id
        ORDER BY CASE WHEN r.status = 'Pending' THEN 0 ELSE 1 END, r.id DESC
      `)
    : db.prepare(`
        SELECT r.*,
               u.full_name AS parent_name, u.email AS parent_email, u.phone AS parent_phone,
               s.id AS matched_student_id, s.full_name AS matched_student_name, s.dob AS matched_student_dob,
               COALESCE(st.label || '-' || d.name, 'Unassigned') AS matched_class_label
        FROM child_link_requests r
        JOIN users u ON u.id = r.parent_user_id
        LEFT JOIN students s ON UPPER(s.reg_no) = UPPER(r.reg_no)
        LEFT JOIN student_enrollments se ON se.student_id = s.id AND se.status = 'Active'
        LEFT JOIN divisions d ON d.id = se.division_id
        LEFT JOIN standards st ON st.id = d.standard_id
        ORDER BY CASE WHEN r.status = 'Pending' THEN 0 ELSE 1 END, r.id DESC
      `).all()
  return res.json({ requests: rows })
})

// Admin: approve or reject a Link-a-Child request
router.patch('/admin/link-requests/:id', requireRole('Admin'), async (req, res) => {
  const id = Number(req.params.id)
  const decision = String(req.body?.status || '').trim()
  const adminNote = String(req.body?.admin_note || '').trim().slice(0, 240)
  if (!Number.isInteger(id) || !['Approved', 'Rejected'].includes(decision)) {
    return res.status(400).json({ error: 'Valid request ID and decision (Approved or Rejected) required.' })
  }

  if (isPgConfigured()) {
    const row = await pgGet('SELECT * FROM child_link_requests WHERE id = $1', [id])
    if (!row) return res.status(404).json({ error: 'Link request not found.' })
    if (row.status !== 'Pending') {
      return res.status(409).json({ error: `This request was already ${row.status}.` })
    }
    if (decision === 'Approved') {
      const requestedStudentId = Number(req.body?.student_id)
      const student = Number.isInteger(requestedStudentId) && requestedStudentId > 0
        ? await pgGet('SELECT id, full_name, reg_no FROM students WHERE id = $1', [requestedStudentId])
        : await pgGet('SELECT id, full_name, reg_no FROM students WHERE UPPER(reg_no) = UPPER($1)', [row.reg_no])
      if (!student) {
        return res.status(404).json({ error: 'No student matched that Registration No. Reject the request or select the student.' })
      }
      await pgQuery(
        `INSERT INTO parent_students (parent_user_id, student_id, relationship)
         VALUES ($1, $2, $3) ON CONFLICT (parent_user_id, student_id) DO NOTHING`,
        [Number(row.parent_user_id), Number(student.id), row.relationship || 'Parent']
      )
      await pgQuery(
        `UPDATE child_link_requests
         SET status = 'Approved', student_id = $1, reviewed_by = $2, reviewed_at = NOW()::TEXT, admin_note = $3
         WHERE id = $4`,
        [Number(student.id), Number(req.user.id), adminNote, id]
      )
      logAudit(req.user.id, 'CHILD_LINK_REQUEST_APPROVED', 'child_link_requests', id, `parent=${row.parent_user_id} student=${student.id}`)
      return res.json({ ok: true, status: 'Approved', student_id: student.id })
    }
    await pgQuery(
      `UPDATE child_link_requests
       SET status = 'Rejected', reviewed_by = $1, reviewed_at = NOW()::TEXT, admin_note = $2
       WHERE id = $3`,
      [Number(req.user.id), adminNote, id]
    )
    logAudit(req.user.id, 'CHILD_LINK_REQUEST_REJECTED', 'child_link_requests', id, `parent=${row.parent_user_id} reg_no=${row.reg_no}`)
    return res.json({ ok: true, status: 'Rejected' })
  }

  const row = db.prepare('SELECT * FROM child_link_requests WHERE id = ?').get(id)
  if (!row) return res.status(404).json({ error: 'Link request not found.' })
  if (row.status !== 'Pending') {
    return res.status(409).json({ error: `This request was already ${row.status}.` })
  }

  if (decision === 'Approved') {
    const requestedStudentId = Number(req.body?.student_id)
    const student = Number.isInteger(requestedStudentId) && requestedStudentId > 0
      ? db.prepare('SELECT id, full_name, reg_no FROM students WHERE id = ?').get(requestedStudentId)
      : db.prepare('SELECT id, full_name, reg_no FROM students WHERE UPPER(reg_no) = UPPER(?)').get(row.reg_no)
    if (!student) {
      return res.status(404).json({ error: 'No student matched that Registration No. Reject the request or select the student.' })
    }
    db.prepare(`
      INSERT OR IGNORE INTO parent_students (parent_user_id, student_id, relationship)
      VALUES (?, ?, ?)
    `).run(row.parent_user_id, student.id, row.relationship || 'Parent')
    db.prepare(`
      UPDATE child_link_requests
      SET status = 'Approved', student_id = ?, reviewed_by = ?, reviewed_at = datetime('now'), admin_note = ?
      WHERE id = ?
    `).run(student.id, req.user.id, adminNote, id)
    logAudit(req.user.id, 'CHILD_LINK_REQUEST_APPROVED', 'child_link_requests', id, `parent=${row.parent_user_id} student=${student.id}`)
    return res.json({ ok: true, status: 'Approved', student_id: student.id })
  }

  db.prepare(`
    UPDATE child_link_requests
    SET status = 'Rejected', reviewed_by = ?, reviewed_at = datetime('now'), admin_note = ?
    WHERE id = ?
  `).run(req.user.id, adminNote, id)
  logAudit(req.user.id, 'CHILD_LINK_REQUEST_REJECTED', 'child_link_requests', id, `parent=${row.parent_user_id} reg_no=${row.reg_no}`)
  return res.json({ ok: true, status: 'Rejected' })
})

export default router
