import { Router } from 'express'
import { db } from '../db.js'
import { isPgConfigured, pgAll, pgGet, pgQuery } from '../pgDb.js'
import { canAccessStudent, canAccessStudentPg, getTeacherDivisionIds, getTeacherDivisionIdsPg, logAudit, requireAuth, requireModulePermission, requireRole } from '../auth.js'

export function initAttendanceMgmt() {
  if (isPgConfigured()) return
  const attCols = db.prepare('PRAGMA table_info(attendance)').all().map((c) => c.name)
  if (attCols.length > 0 && !attCols.includes('remarks')) {
    db.exec("ALTER TABLE attendance ADD COLUMN remarks TEXT DEFAULT '';")
  }
  if (attCols.length > 0 && !attCols.includes('is_submitted')) {
    db.exec('ALTER TABLE attendance ADD COLUMN is_submitted INTEGER NOT NULL DEFAULT 0;')
  }
  if (attCols.length > 0 && !attCols.includes('submitted_at')) {
    db.exec("ALTER TABLE attendance ADD COLUMN submitted_at TEXT DEFAULT '';")
  }

  db.exec(`
    CREATE TABLE IF NOT EXISTS student_leaves (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      student_id INTEGER NOT NULL,
      leave_date TEXT NOT NULL,
      end_date TEXT NOT NULL DEFAULT '',
      reason TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'Pending' CHECK (status IN ('Pending', 'Approved', 'Rejected')),
      requested_by INTEGER,
      reviewed_by INTEGER,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE,
      FOREIGN KEY (requested_by) REFERENCES users(id) ON DELETE SET NULL,
      FOREIGN KEY (reviewed_by) REFERENCES users(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS attendance_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS low_attendance_warnings (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      student_id INTEGER NOT NULL,
      parent_user_id INTEGER,
      attendance_pct REAL NOT NULL DEFAULT 0,
      threshold_pct REAL NOT NULL DEFAULT 75,
      message TEXT NOT NULL,
      sent_by INTEGER,
      sent_at TEXT NOT NULL DEFAULT (datetime('now')),
      acknowledged INTEGER NOT NULL DEFAULT 0,
      acknowledged_at TEXT DEFAULT '',
      notification_id INTEGER,
      FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE,
      FOREIGN KEY (parent_user_id) REFERENCES users(id) ON DELETE SET NULL,
      FOREIGN KEY (sent_by) REFERENCES users(id) ON DELETE SET NULL
    );
  `)

  const leaveCols = db.prepare('PRAGMA table_info(student_leaves)').all().map((c) => c.name)
  if (!leaveCols.includes('attachment_file_id')) {
    db.exec('ALTER TABLE student_leaves ADD COLUMN attachment_file_id INTEGER;')
  }
  if (!leaveCols.includes('attachment_name')) {
    db.exec("ALTER TABLE student_leaves ADD COLUMN attachment_name TEXT DEFAULT '';")
  }
  if (!leaveCols.includes('review_note')) {
    db.exec("ALTER TABLE student_leaves ADD COLUMN review_note TEXT DEFAULT '';")
  }

  const ins = db.prepare('INSERT OR IGNORE INTO attendance_settings (key, value) VALUES (?, ?)')
  ins.run('low_attendance_threshold', '75')
  ins.run('defaulter_threshold', '60')
  ins.run('late_grace_minutes', '15')
  ins.run('half_day_hours', '4')
  ins.run('working_days', 'Monday,Tuesday,Wednesday,Thursday,Friday,Saturday')
  ins.run('holidays_auto_sync', 'true')
  ins.run('lock_after_days', '7')
  ins.run('allow_teacher_correction_request', 'true')
}

function getHolidayOnDate(date) {
  return db.prepare(`
    SELECT title, event_type FROM school_events
    WHERE event_type = 'Holiday'
      AND COALESCE(status, 'Published') = 'Published'
      AND event_date <= ?
      AND COALESCE(NULLIF(end_date, ''), event_date) >= ?
    LIMIT 1
  `).get(date, date) || null
}

function getSettingsMap() {
  const rows = db.prepare('SELECT key, value FROM attendance_settings').all()
  const out = {}
  for (const r of rows) out[r.key] = r.value
  return out
}

function mapUiStatusToDb(uiStatus) {
  const s = String(uiStatus || 'Present').trim()
  if (s === 'Half Day') return 'Half-day'
  if (s === 'On Leave' || s === 'Holiday') return 'Approved Leave'
  if (['Present', 'Absent', 'Late', 'Half-day', 'Approved Leave'].includes(s)) return s
  return 'Present'
}

const router = Router()
router.use(requireAuth)

function asyncHandler(handler) {
  return (req, res, next) => {
    Promise.resolve(handler(req, res, next)).catch(next)
  }
}

// Student-wise full attendance profile (strictly scoped: Admin/Teacher OR student's own Parent ONLY!)
router.get('/student-profile/:studentId', async (req, res) => {
  const sid = Number(req.params.studentId)
  if (!Number.isInteger(sid)) return res.status(400).json({ error: 'Invalid student id.' })
  const month = /^\d{4}-\d{2}$/.test(String(req.query.month || '')) ? String(req.query.month) : new Date().toISOString().slice(0, 7)
  if (isPgConfigured()) {
    if (!(await canAccessStudentPg(req.user, sid))) {
      return res.status(403).json({ error: 'Forbidden: you can only view attendance for your own linked child.' })
    }
    const student = await pgGet(`
      SELECT s.id, s.full_name, s.reg_no, s.status, se.roll_no, st.label AS standard_label, d.name AS division_name, st.label || '-' || d.name AS class_label
      FROM students s LEFT JOIN student_enrollments se ON se.student_id = s.id AND se.status = 'Active'
      LEFT JOIN divisions d ON d.id = se.division_id LEFT JOIN standards st ON st.id = d.standard_id WHERE s.id = $1
    `, [sid]).catch(() => null)
    if (!student) return res.status(404).json({ error: 'Student not found.' })
    const history = await pgAll(`
      SELECT a.id, a.date, ast.name AS status, COALESCE(a.remarks, '') AS remarks, COALESCE(a.is_submitted, FALSE) AS is_submitted, u.full_name AS marked_by_name
      FROM attendance a JOIN attendance_statuses ast ON ast.id = a.status_id LEFT JOIN users u ON u.id = a.marked_by
      WHERE a.student_id = $1 ORDER BY a.date DESC
    `, [sid]).catch(() => [])
    const corrections = await pgAll(`
      SELECT c.id, a.date, cur.name AS current_status, req.name AS requested_status, c.reason, c.status, c.created_at, u.full_name AS requested_by_name
      FROM attendance_corrections c JOIN attendance a ON a.id = c.attendance_id
      JOIN attendance_statuses cur ON cur.id = a.status_id JOIN attendance_statuses req ON req.id = c.requested_status_id
      LEFT JOIN users u ON u.id = c.requested_by WHERE a.student_id = $1 ORDER BY c.id DESC
    `, [sid]).catch(() => [])
    const countBy = (list, names) => list.filter((r) => names.includes(r.status)).length
    const totalWorking = history.length
    const presentDays = countBy(history, ['Present'])
    const absentDays = countBy(history, ['Absent'])
    const leaveDays = countBy(history, ['Approved Leave'])
    const lateDays = countBy(history, ['Late'])
    const halfDays = countBy(history, ['Half-day'])
    const annualPct = totalWorking > 0 ? Math.round(((presentDays + lateDays + halfDays) / totalWorking) * 100) : 0
    const monthHist = history.filter((r) => String(r.date).startsWith(month))
    const monthlyPct = monthHist.length > 0 ? Math.round((countBy(monthHist, ['Present', 'Late', 'Half-day']) / monthHist.length) * 100) : 0
    return res.json({
      student, month,
      summary: { total_working_days: totalWorking, present_days: presentDays, absent_days: absentDays, approved_leave_days: leaveDays, late_arrivals: lateDays, half_days: halfDays, monthly_pct: monthlyPct, annual_pct: annualPct },
      history, corrections,
    })
  }
  if (!canAccessStudent(req.user, sid)) {
    return res.status(403).json({ error: 'Forbidden: you can only view attendance for your own linked child.' })
  }

  const student = db.prepare(`
    SELECT s.id, s.full_name, s.reg_no, s.status,
           se.roll_no, st.label AS standard_label, d.name AS division_name,
           st.label || '-' || d.name AS class_label
    FROM students s
    LEFT JOIN student_enrollments se ON se.student_id = s.id AND se.status = 'Active'
    LEFT JOIN divisions d ON d.id = se.division_id
    LEFT JOIN standards st ON st.id = d.standard_id
    WHERE s.id = ?
  `).get(sid)
  if (!student) return res.status(404).json({ error: 'Student not found.' })

  const history = db.prepare(`
    SELECT a.id, a.date, ast.name AS status, COALESCE(a.remarks, '') AS remarks,
           COALESCE(a.is_submitted, 0) AS is_submitted, u.full_name AS marked_by_name
    FROM attendance a
    JOIN attendance_statuses ast ON ast.id = a.status_id
    LEFT JOIN users u ON u.id = a.marked_by
    WHERE a.student_id = ?
    ORDER BY a.date DESC
  `).all(sid)

  const corrections = db.prepare(`
    SELECT c.id, a.date, cur.name AS current_status, req.name AS requested_status,
           c.reason, c.status, c.created_at, u.full_name AS requested_by_name
    FROM attendance_corrections c
    JOIN attendance a ON a.id = c.attendance_id
    JOIN attendance_statuses cur ON cur.id = a.status_id
    JOIN attendance_statuses req ON req.id = c.requested_status_id
    LEFT JOIN users u ON u.id = c.requested_by
    WHERE a.student_id = ?
    ORDER BY c.id DESC
  `).all(sid)

  const countBy = (list, names) => list.filter((r) => names.includes(r.status)).length
  const totalWorking = history.length
  const presentDays = countBy(history, ['Present'])
  const absentDays = countBy(history, ['Absent'])
  const leaveDays = countBy(history, ['Approved Leave'])
  const lateDays = countBy(history, ['Late'])
  const halfDays = countBy(history, ['Half-day'])
  const annualEffective = presentDays + lateDays + halfDays
  const annualPct = totalWorking > 0 ? Math.round((annualEffective / totalWorking) * 100) : 0

  const monthHist = history.filter((r) => r.date.startsWith(month))
  const monthEffective = countBy(monthHist, ['Present', 'Late', 'Half-day'])
  const monthlyPct = monthHist.length > 0 ? Math.round((monthEffective / monthHist.length) * 100) : 0

  return res.json({
    student,
    month,
    summary: {
      total_working_days: totalWorking,
      present_days: presentDays,
      absent_days: absentDays,
      approved_leave_days: leaveDays,
      late_arrivals: lateDays,
      half_days: halfDays,
      monthly_pct: monthlyPct,
      annual_pct: annualPct,
    },
    history,
    corrections,
  })
})

function sendParentNotification(recipientUserId, notifType, title, body) {
  try {
    const r = db.prepare(`
      INSERT INTO platform_notifications (event_id, recipient_user_id, notif_type, title, body, channel_in_app, channel_email, channel_sms, channel_push)
      VALUES (NULL, ?, ?, ?, ?, 'delivered', 'not_configured', 'not_configured', 'not_configured')
    `).run(recipientUserId, notifType, title, body)
    return Number(r.lastInsertRowid)
  } catch {
    return null
  }
}

function getDateRange(startStr, endStr) {
  const out = []
  const start = new Date(`${startStr}T00:00:00Z`)
  const end = new Date(`${(endStr || startStr)}T00:00:00Z`)
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end < start) return [startStr]
  const cur = new Date(start)
  let guard = 0
  while (cur <= end && guard < 90) {
    out.push(cur.toISOString().slice(0, 10))
    cur.setUTCDate(cur.getUTCDate() + 1)
    guard += 1
  }
  return out
}

// Parent-accessible: submit leave request for own linked child
router.post('/parent-leaves', async (req, res) => {
  const sid = Number(req.body?.student_id)
  const leaveDate = String(req.body?.leave_date || '').trim()
  const endDate = String(req.body?.end_date || leaveDate).trim()
  const reason = String(req.body?.reason || '').trim().slice(0, 300)
  const attachmentFileId = req.body?.attachment_file_id ? Number(req.body.attachment_file_id) : null
  const attachmentName = String(req.body?.attachment_name || '').trim().slice(0, 160)
  if (!Number.isInteger(sid) || !/^\d{4}-\d{2}-\d{2}$/.test(leaveDate) || !reason) {
    return res.status(400).json({ error: 'Child, from date, and reason are required.' })
  }
  const safeEnd = /^\d{4}-\d{2}-\d{2}$/.test(endDate) && endDate >= leaveDate ? endDate : leaveDate
  if (isPgConfigured()) {
    if (!(await canAccessStudentPg(req.user, sid))) return res.status(403).json({ error: 'Forbidden: you can only submit leave for your own linked child.' })
    const r = await pgGet(
      `INSERT INTO student_leaves (student_id, leave_date, end_date, reason, status, requested_by, attachment_file_id)
       VALUES ($1, $2, $3, $4, 'Pending', $5, $6) RETURNING id`,
      [sid, leaveDate, safeEnd, reason, req.user.id, attachmentFileId]
    )
    logAudit(req.user.id, 'PARENT_LEAVE_REQUEST', 'student_leaves', r?.id, `${leaveDate}..${safeEnd}: ${reason}`)
    return res.status(201).json({ ok: true, id: Number(r?.id) })
  }
  if (!canAccessStudent(req.user, sid)) {
    return res.status(403).json({ error: 'Forbidden: you can only submit leave for your own linked child.' })
  }
  const r = db.prepare(`
    INSERT INTO student_leaves (student_id, leave_date, end_date, reason, status, requested_by, attachment_file_id, attachment_name)
    VALUES (?, ?, ?, ?, 'Pending', ?, ?, ?)
  `).run(sid, leaveDate, safeEnd, reason, req.user.id, attachmentFileId, attachmentName)
  logAudit(req.user.id, 'PARENT_LEAVE_REQUEST', 'student_leaves', r.lastInsertRowid, `${leaveDate}..${safeEnd}: ${reason}`)
  return res.status(201).json({ ok: true, id: Number(r.lastInsertRowid) })
})

// Parent-accessible: list own linked children's leaves
router.get('/parent-leaves', async (req, res) => {
  if (isPgConfigured()) {
    const all = await pgAll(`
      SELECT l.*, s.full_name AS student_name, s.reg_no, rev.full_name AS reviewed_by_name
      FROM student_leaves l JOIN students s ON s.id = l.student_id LEFT JOIN users rev ON rev.id = l.reviewed_by ORDER BY l.id DESC
    `).catch(() => [])
    const leaves = []
    for (const r of all) {
      if (await canAccessStudentPg(req.user, r.student_id)) leaves.push(r)
    }
    return res.json({ leaves })
  }
  const rows = db.prepare(`
    SELECT l.*, s.full_name AS student_name, s.reg_no, rev.full_name AS reviewed_by_name
    FROM student_leaves l
    JOIN students s ON s.id = l.student_id
    LEFT JOIN users rev ON rev.id = l.reviewed_by
    ORDER BY l.id DESC
  `).all().filter((r) => canAccessStudent(req.user, r.student_id))
  return res.json({ leaves: rows })
})

// Parent-accessible: list own linked children's low-attendance warning notices
router.get('/parent-warnings', async (req, res) => {
  if (isPgConfigured()) {
    const all = await pgAll(`
      SELECT w.*, s.full_name AS student_name, s.reg_no
      FROM low_attendance_warnings w JOIN students s ON s.id = w.student_id ORDER BY w.id DESC
    `).catch(() => [])
    const warnings = []
    for (const r of all) {
      if (await canAccessStudentPg(req.user, r.student_id)) warnings.push(r)
    }
    return res.json({ warnings })
  }
  const rows = db.prepare(`
    SELECT w.*, s.full_name AS student_name, s.reg_no
    FROM low_attendance_warnings w
    JOIN students s ON s.id = w.student_id
    ORDER BY w.id DESC
  `).all().filter((r) => canAccessStudent(req.user, r.student_id))
  return res.json({ warnings: rows })
})

// Parent-accessible: acknowledge a warning notice
router.post('/warnings/:id/acknowledge', async (req, res) => {
  const id = Number(req.params.id)
  if (isPgConfigured()) {
    const row = await pgGet('SELECT * FROM low_attendance_warnings WHERE id = $1', [id])
    if (!row) return res.status(404).json({ error: 'Warning notice not found.' })
    if (!(await canAccessStudentPg(req.user, row.student_id))) return res.status(403).json({ error: 'Forbidden: you can only acknowledge notices for your own linked child.' })
    const now = new Date().toISOString()
    await pgQuery('UPDATE low_attendance_warnings SET acknowledged = TRUE, acknowledged_at = $1 WHERE id = $2', [now, id])
    logAudit(req.user.id, 'WARNING_NOTICE_ACKNOWLEDGE', 'low_attendance_warnings', id, `student=${row.student_id}`)
    return res.json({ ok: true, id, acknowledged: 1, acknowledged_at: now })
  }
  const row = db.prepare('SELECT * FROM low_attendance_warnings WHERE id = ?').get(id)
  if (!row) return res.status(404).json({ error: 'Warning notice not found.' })
  if (!canAccessStudent(req.user, row.student_id)) {
    return res.status(403).json({ error: 'Forbidden: you can only acknowledge notices for your own linked child.' })
  }
  const now = new Date().toISOString().replace('T', ' ').slice(0, 19)
  db.prepare('UPDATE low_attendance_warnings SET acknowledged = 1, acknowledged_at = ? WHERE id = ?').run(now, id)
  logAudit(req.user.id, 'WARNING_NOTICE_ACKNOWLEDGE', 'low_attendance_warnings', id, `student=${row.student_id}`)
  return res.json({ ok: true, id, acknowledged: 1, acknowledged_at: now })
})

router.use(requireRole('Admin', 'Teacher'))

// Monthly Attendance Calendar / Register Grid (colour-coded by status + holidays)
router.get('/calendar-grid', asyncHandler(async (req, res) => {
  const month = /^\d{4}-\d{2}$/.test(String(req.query.month || '')) ? String(req.query.month) : new Date().toISOString().slice(0, 7)
  const divisionId = req.query.division_id ? Number(req.query.division_id) : null
  const studentId = req.query.student_id ? Number(req.query.student_id) : null
  const search = String(req.query.search || '').trim().toLowerCase()

  const [y, m] = month.split('-').map(Number)
  const totalDays = new Date(Date.UTC(y, m, 0)).getUTCDate()
  const dowNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
  const firstDate = `${month}-01`
  const lastDate = `${month}-${String(totalDays).padStart(2, '0')}`

  const holidays = isPgConfigured()
    ? await pgAll(`
      SELECT title, to_char(event_date::date, 'YYYY-MM-DD') AS event_date,
             to_char(COALESCE(NULLIF(end_date::text, ''), event_date::text)::date, 'YYYY-MM-DD') AS end_date
      FROM school_events
      WHERE event_type = 'Holiday'
        AND COALESCE(status, 'Published') = 'Published'
        AND event_date::date <= $1::date
        AND COALESCE(NULLIF(end_date::text, ''), event_date::text)::date >= $2::date
    `, [lastDate, firstDate])
    : db.prepare(`
      SELECT title, event_date, COALESCE(NULLIF(end_date, ''), event_date) AS end_date
      FROM school_events
      WHERE event_type = 'Holiday'
        AND COALESCE(status, 'Published') = 'Published'
        AND event_date <= ?
        AND COALESCE(NULLIF(end_date, ''), event_date) >= ?
    `).all(lastDate, firstDate)

  const holidayMap = {}
  for (const h of holidays) {
    for (const d of getDateRange(h.event_date, h.end_date)) {
      if (d.startsWith(month)) holidayMap[d] = h.title
    }
  }

  const days = []
  let workingDaysCount = 0
  for (let d = 1; d <= totalDays; d += 1) {
    const dateStr = `${month}-${String(d).padStart(2, '0')}`
    const dowIdx = new Date(`${dateStr}T00:00:00Z`).getUTCDay()
    const isSunday = dowIdx === 0
    const holidayTitle = holidayMap[dateStr] || null
    if (!isSunday && !holidayTitle) workingDaysCount += 1
    days.push({
      day: d,
      date: dateStr,
      dow: dowNames[dowIdx],
      is_sunday: isSunday,
      is_holiday: Boolean(holidayTitle),
      holiday_title: holidayTitle,
    })
  }

  let students
  if (isPgConfigured()) {
    const params = []
    let where = "WHERE s.status = 'Active'"
    if (req.user.role === 'Teacher') {
      const allowedDivs = await getTeacherDivisionIdsPg(req.user.id)
      if (allowedDivs.length === 0) return res.json({ month, working_days_count: workingDaysCount, avg_pct: 0, holidays: holidayMap, days, rows: [] })
      params.push(allowedDivs)
      where += ` AND se.division_id = ANY($${params.length}::bigint[])`
    }
    if (divisionId) {
      params.push(divisionId)
      where += ` AND se.division_id = $${params.length}`
    }
    if (studentId) {
      params.push(studentId)
      where += ` AND s.id = $${params.length}`
    }
    students = await pgAll(`
      SELECT s.id AS student_id, s.full_name, s.reg_no, COALESCE(se.roll_no, s.id) AS roll_no,
             se.division_id, st.label || '-' || d.name AS class_label
      FROM students s
      JOIN student_enrollments se ON se.student_id = s.id AND se.status = 'Active'
      JOIN divisions d ON d.id = se.division_id
      JOIN standards st ON st.id = d.standard_id
      ${where}
      ORDER BY st.std_number, d.name, se.roll_no, s.full_name
    `, params)
  } else {
    const params = []
    let where = "WHERE s.status = 'Active'"
    if (req.user.role === 'Teacher') {
      const allowedDivs = getTeacherDivisionIds(req.user.id)
      if (allowedDivs.length === 0) return res.json({ month, working_days_count: workingDaysCount, avg_pct: 0, holidays: holidayMap, days, rows: [] })
      where += ` AND se.division_id IN (${allowedDivs.map(() => '?').join(',')})`
      params.push(...allowedDivs)
    }
    if (divisionId) {
      where += ' AND se.division_id = ?'
      params.push(divisionId)
    }
    if (studentId) {
      where += ' AND s.id = ?'
      params.push(studentId)
    }
    students = db.prepare(`
      SELECT s.id AS student_id, s.full_name, s.reg_no, COALESCE(se.roll_no, s.id) AS roll_no,
             se.division_id, st.label || '-' || d.name AS class_label
      FROM students s
      JOIN student_enrollments se ON se.student_id = s.id AND se.status = 'Active'
      JOIN divisions d ON d.id = se.division_id
      JOIN standards st ON st.id = d.standard_id
      ${where}
      ORDER BY st.std_number, d.name, se.roll_no, s.full_name
    `).all(...params)
  }

  if (search) {
    students = students.filter((s) =>
      s.full_name.toLowerCase().includes(search) || String(s.reg_no || '').toLowerCase().includes(search)
    )
  }

  const attRows = isPgConfigured()
    ? await pgAll(`
      SELECT a.student_id, to_char(a.date::date, 'YYYY-MM-DD') AS date, ast.name AS status
      FROM attendance a
      JOIN attendance_statuses ast ON ast.id = a.status_id
      WHERE a.date::date BETWEEN $1::date AND $2::date
    `, [firstDate, lastDate])
    : db.prepare(`
      SELECT a.student_id, a.date, ast.name AS status
      FROM attendance a
      JOIN attendance_statuses ast ON ast.id = a.status_id
      WHERE a.date BETWEEN ? AND ?
    `).all(firstDate, lastDate)

  const cellMap = new Map()
  for (const r of attRows) {
    if (!cellMap.has(r.student_id)) cellMap.set(r.student_id, {})
    cellMap.get(r.student_id)[r.date] = r.status
  }

  let sumPct = 0
  let countWithRecords = 0
  const rows = students.map((s) => {
    const cells = cellMap.get(s.student_id) || {}
    let present = 0
    let absent = 0
    let late = 0
    let halfDay = 0
    let leave = 0
    for (const day of days) {
      if (day.is_holiday) {
        cells[day.date] = 'Holiday'
        continue
      }
      const st = cells[day.date]
      if (st === 'Present') present += 1
      else if (st === 'Absent') absent += 1
      else if (st === 'Late') late += 1
      else if (st === 'Half-day') halfDay += 1
      else if (st === 'Approved Leave') leave += 1
    }
    const effectivePresent = present + late + halfDay
    const countedDays = effectivePresent + absent // Approved Leave is NOT counted as ordinary absence!
    const pct = countedDays > 0 ? Math.round((effectivePresent / countedDays) * 100) : 0
    if (countedDays > 0) {
      sumPct += pct
      countWithRecords += 1
    }
    return {
      ...s,
      cells,
      present_days: present,
      absent_days: absent,
      late_days: late,
      half_days: halfDay,
      leave_days: leave,
      counted_days: countedDays,
      pct,
    }
  })

  return res.json({
    month,
    working_days_count: workingDaysCount,
    avg_pct: countWithRecords > 0 ? Math.round(sumPct / countWithRecords) : 0,
    holidays: holidayMap,
    days,
    rows,
  })
}))

// Single-date detail when clicking any date in the Attendance Calendar
router.get('/calendar-day', (req, res) => {
  const date = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.date || ''))
    ? String(req.query.date)
    : new Date().toISOString().slice(0, 10)
  const divisionId = req.query.division_id ? Number(req.query.division_id) : null
  const holiday = getHolidayOnDate(date)

  const params = [date]
  let where = 'WHERE a.date = ?'
  if (req.user.role === 'Teacher') {
    const allowedDivs = getTeacherDivisionIds(req.user.id)
    if (allowedDivs.length === 0) return res.json({ date, is_holiday: Boolean(holiday), holiday_title: holiday?.title || null, records: [] })
    where += ` AND a.division_id IN (${allowedDivs.map(() => '?').join(',')})`
    params.push(...allowedDivs)
  }
  if (divisionId) {
    where += ' AND a.division_id = ?'
    params.push(divisionId)
  }

  const records = db.prepare(`
    SELECT a.id, a.student_id, s.full_name AS student_name, s.reg_no,
           st.label || '-' || d.name AS class_label,
           ast.name AS status, COALESCE(a.remarks, '') AS remarks,
           u.full_name AS marked_by_name
    FROM attendance a
    JOIN students s ON s.id = a.student_id
    JOIN divisions d ON d.id = a.division_id
    JOIN standards st ON st.id = d.standard_id
    JOIN attendance_statuses ast ON ast.id = a.status_id
    LEFT JOIN users u ON u.id = a.marked_by
    ${where}
    ORDER BY st.std_number, d.name, s.full_name
  `).all(...params)

  return res.json({
    date,
    is_holiday: Boolean(holiday),
    holiday_title: holiday?.title || null,
    records,
  })
})

// Low Attendance Monitoring (with parent contact, absence history, & warning tracking)
router.get('/low-attendance', asyncHandler(async (req, res) => {
  if (isPgConfigured()) {
    const settingRows = await pgAll('SELECT key, value FROM attendance_settings')
    const settings = Object.fromEntries(settingRows.map((row) => [row.key, row.value]))
    const defaultThreshold = Number(settings.low_attendance_threshold || 75)
    const threshold = req.query.threshold !== undefined && req.query.threshold !== ''
      ? Math.max(1, Math.min(100, Number(req.query.threshold)))
      : defaultThreshold
    const standardId = req.query.standard_id ? Number(req.query.standard_id) : null
    const divisionId = req.query.division_id ? Number(req.query.division_id) : null
    const params = []
    let where = "WHERE s.status = 'Active'"
    if (req.user.role === 'Teacher') {
      const allowedDivs = await getTeacherDivisionIdsPg(req.user.id)
      if (allowedDivs.length === 0) return res.json({ threshold, default_threshold: defaultThreshold, students: [] })
      params.push(allowedDivs)
      where += ` AND se.division_id = ANY($${params.length}::bigint[])`
    }
    if (standardId) {
      params.push(standardId)
      where += ` AND st.id = $${params.length}`
    }
    if (divisionId) {
      params.push(divisionId)
      where += ` AND d.id = $${params.length}`
    }

    const students = await pgAll(`
      SELECT s.id, s.full_name, s.reg_no, s.emergency_contact,
             st.id AS standard_id, st.label AS standard_label,
             d.id AS division_id, d.name AS division_name,
             st.label || '-' || d.name AS class_label,
             parent.parent_user_id, parent.parent_name, parent.parent_email, parent.parent_phone,
             stats.working_days, stats.present_days, stats.absent_days, stats.leave_days
      FROM students s
      LEFT JOIN LATERAL (
        SELECT division_id, roll_no
        FROM student_enrollments
        WHERE student_id = s.id AND status = 'Active'
        ORDER BY id DESC
        LIMIT 1
      ) se ON TRUE
      LEFT JOIN divisions d ON d.id = se.division_id
      LEFT JOIN standards st ON st.id = d.standard_id
      LEFT JOIN LATERAL (
        SELECT pu.id AS parent_user_id, pu.full_name AS parent_name,
               pu.email AS parent_email, pu.phone AS parent_phone
        FROM parent_students ps
        JOIN users pu ON pu.id = ps.parent_user_id
        WHERE ps.student_id = s.id
        ORDER BY pu.id
        LIMIT 1
      ) parent ON TRUE
      LEFT JOIN LATERAL (
        SELECT
          COUNT(a.id) FILTER (WHERE ast.name IN ('Present', 'Absent', 'Late', 'Half-day'))::int AS working_days,
          COUNT(a.id) FILTER (WHERE ast.name IN ('Present', 'Late', 'Half-day'))::int AS present_days,
          COUNT(a.id) FILTER (WHERE ast.name = 'Absent')::int AS absent_days,
          COUNT(a.id) FILTER (WHERE ast.name = 'Approved Leave')::int AS leave_days
        FROM attendance a
        LEFT JOIN attendance_statuses ast ON ast.id = a.status_id
        WHERE a.student_id = s.id
      ) stats ON TRUE
      ${where}
      ORDER BY st.std_number, d.name, s.full_name
    `, params)
    const out = students
      .map((student) => {
        const workingDays = Number(student.working_days || 0)
        const presentDays = Number(student.present_days || 0)
        return {
          ...student,
          working_days: workingDays,
          present_days: presentDays,
          absent_days: Number(student.absent_days || 0),
          leave_days: Number(student.leave_days || 0),
          pct: workingDays > 0 ? Math.round((presentDays / workingDays) * 100) : 100,
        }
      })
      .filter((student) => student.working_days > 0 && student.pct < threshold)
    if (out.length === 0) return res.json({ threshold, default_threshold: defaultThreshold, students: [] })

    const studentIds = out.map((student) => student.id)
    const [absenceRows, warningRows] = await Promise.all([
      pgAll(`
        SELECT student_id, date, remarks
        FROM (
          SELECT a.student_id, to_char(a.date::date, 'YYYY-MM-DD') AS date,
                 COALESCE(a.remarks, '') AS remarks,
                 ROW_NUMBER() OVER (PARTITION BY a.student_id ORDER BY a.date DESC, a.id DESC) AS row_num
          FROM attendance a
          JOIN attendance_statuses ast ON ast.id = a.status_id
          WHERE a.student_id = ANY($1::bigint[]) AND ast.name = 'Absent'
        ) recent_absences
        WHERE row_num <= 10
        ORDER BY student_id, date DESC
      `, [studentIds]),
      pgAll(`
        SELECT DISTINCT ON (student_id) student_id, id, sent_at, acknowledged,
               acknowledged_at, attendance_pct, threshold_pct
        FROM low_attendance_warnings
        WHERE student_id = ANY($1::bigint[])
        ORDER BY student_id, id DESC
      `, [studentIds]),
    ])
    const absencesByStudent = new Map()
    for (const absence of absenceRows) {
      const key = String(absence.student_id)
      if (!absencesByStudent.has(key)) absencesByStudent.set(key, [])
      absencesByStudent.get(key).push({ date: absence.date, remarks: absence.remarks })
    }
    const warningsByStudent = new Map(warningRows.map((warning) => [String(warning.student_id), warning]))
    return res.json({
      threshold,
      default_threshold: defaultThreshold,
      students: out.map((student) => ({
        ...student,
        absence_history: absencesByStudent.get(String(student.id)) || [],
        latest_warning: warningsByStudent.get(String(student.id)) || null,
      })),
    })
  }

  const settings = getSettingsMap()
  const defaultThreshold = Number(settings.low_attendance_threshold || 75)
  const threshold = req.query.threshold !== undefined && req.query.threshold !== ''
    ? Math.max(1, Math.min(100, Number(req.query.threshold)))
    : defaultThreshold
  const standardId = req.query.standard_id ? Number(req.query.standard_id) : null
  const divisionId = req.query.division_id ? Number(req.query.division_id) : null

  const params = []
  let where = "WHERE s.status = 'Active'"
  if (req.user.role === 'Teacher') {
    const allowedDivs = getTeacherDivisionIds(req.user.id)
    if (allowedDivs.length === 0) return res.json({ threshold, default_threshold: defaultThreshold, students: [] })
    where += ` AND se.division_id IN (${allowedDivs.map(() => '?').join(',')})`
    params.push(...allowedDivs)
  }
  if (standardId) { where += ' AND st.id = ?'; params.push(standardId) }
  if (divisionId) { where += ' AND d.id = ?'; params.push(divisionId) }

  const students = db.prepare(`
    SELECT s.id, s.full_name, s.reg_no, s.emergency_contact,
           st.id AS standard_id, st.label AS standard_label,
           d.id AS division_id, d.name AS division_name,
           st.label || '-' || d.name AS class_label,
           pu.id AS parent_user_id, pu.full_name AS parent_name, pu.email AS parent_email, pu.phone AS parent_phone,
           COUNT(CASE WHEN ast.name IN ('Present', 'Absent', 'Late', 'Half-day') THEN 1 END) AS working_days,
           SUM(CASE WHEN ast.name IN ('Present', 'Late', 'Half-day') THEN 1 ELSE 0 END) AS present_days,
           SUM(CASE WHEN ast.name = 'Absent' THEN 1 ELSE 0 END) AS absent_days,
           SUM(CASE WHEN ast.name = 'Approved Leave' THEN 1 ELSE 0 END) AS leave_days
    FROM students s
    LEFT JOIN student_enrollments se ON se.student_id = s.id AND se.status = 'Active'
    LEFT JOIN divisions d ON d.id = se.division_id
    LEFT JOIN standards st ON st.id = d.standard_id
    LEFT JOIN parent_students ps ON ps.student_id = s.id
    LEFT JOIN users pu ON pu.id = ps.parent_user_id
    LEFT JOIN attendance a ON a.student_id = s.id
    LEFT JOIN attendance_statuses ast ON ast.id = a.status_id
    ${where}
    GROUP BY s.id
    ORDER BY st.std_number, d.name, s.full_name
  `).all(...params)

  const out = []
  for (const s of students) {
    const pct = s.working_days > 0 ? Math.round((s.present_days / s.working_days) * 100) : 100
    if (s.working_days === 0 || pct >= threshold) continue

    const absenceDates = db.prepare(`
      SELECT a.date, COALESCE(a.remarks, '') AS remarks
      FROM attendance a
      JOIN attendance_statuses ast ON ast.id = a.status_id
      WHERE a.student_id = ? AND ast.name = 'Absent'
      ORDER BY a.date DESC LIMIT 10
    `).all(s.id)

    const latestWarning = db.prepare(`
      SELECT id, sent_at, acknowledged, acknowledged_at, attendance_pct, threshold_pct
      FROM low_attendance_warnings
      WHERE student_id = ?
      ORDER BY id DESC LIMIT 1
    `).get(s.id) || null

    out.push({
      ...s,
      pct,
      absence_history: absenceDates,
      latest_warning: latestWarning,
    })
  }

  return res.json({ threshold, default_threshold: defaultThreshold, students: out })
}))

// Generate & send supportive low-attendance warning notice to parent
router.post('/warnings', async (req, res) => {
  const sid = Number(req.body?.student_id)
  if (!Number.isInteger(sid)) return res.status(400).json({ error: 'Valid student_id required.' })

  if (isPgConfigured()) {
    const sRow = await pgGet("SELECT value FROM attendance_settings WHERE key = 'low_attendance_threshold'").catch(() => null)
    const threshold = Number(req.body?.threshold_pct || sRow?.value || 75)
    const stu = await pgGet(`
      SELECT s.id, s.full_name, s.reg_no, st.label || '-' || d.name AS class_label,
             pu.id AS parent_user_id, pu.full_name AS parent_name,
             COUNT(CASE WHEN ast.name IN ('Present', 'Absent', 'Late', 'Half-day') THEN 1 END)::int AS working_days,
             COALESCE(SUM(CASE WHEN ast.name IN ('Present', 'Late', 'Half-day') THEN 1 ELSE 0 END), 0)::int AS present_days
      FROM students s
      LEFT JOIN student_enrollments se ON se.student_id = s.id AND se.status = 'Active'
      LEFT JOIN divisions d ON d.id = se.division_id LEFT JOIN standards st ON st.id = d.standard_id
      LEFT JOIN parent_students ps ON ps.student_id = s.id LEFT JOIN users pu ON pu.id = ps.parent_user_id
      LEFT JOIN attendance a ON a.student_id = s.id LEFT JOIN attendance_statuses ast ON ast.id = a.status_id
      WHERE s.id = $1 GROUP BY s.id, st.label, d.name, pu.id, pu.full_name
    `, [sid]).catch(() => null)
    if (!stu) return res.status(404).json({ error: 'Student not found.' })
    const pct = stu.working_days > 0 ? Math.round((stu.present_days / stu.working_days) * 100) : 0
    const message = String(req.body?.message || '').trim() ||
      `Dear ${stu.parent_name || 'Parent'}, ${stu.full_name}'s (${stu.class_label}) current attendance is ${pct}%, which is below our school's supportive guidance threshold of ${threshold}%.`
    if (stu.parent_user_id) {
      await pgQuery(`INSERT INTO platform_notifications (event_id, recipient_user_id, notif_type, title, body) VALUES (NULL, $1, 'LOW_ATTENDANCE_WARNING', $2, $3)`, [stu.parent_user_id, `Attendance Support Notice — ${stu.full_name} (${pct}%)`, message]).catch(() => {})
    }
    const r = await pgGet(`INSERT INTO low_attendance_warnings (student_id, parent_user_id, attendance_pct, threshold_pct, message, sent_by) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`, [sid, stu.parent_user_id || null, pct, threshold, message, req.user.id])
    logAudit(req.user.id, 'LOW_ATTENDANCE_WARNING_SEND', 'low_attendance_warnings', r?.id, `student=${sid} pct=${pct}%`)
    return res.status(201).json({ ok: true, id: Number(r?.id), attendance_pct: pct, notification_channels: { in_app: stu.parent_user_id ? 'delivered' : 'no_parent_account', email: 'not_configured', sms: 'not_configured', push: 'not_configured' } })
  }

  const settings = getSettingsMap()
  const threshold = Number(req.body?.threshold_pct || settings.low_attendance_threshold || 75)
  const stu = db.prepare(`
    SELECT s.id, s.full_name, s.reg_no,
           st.label || '-' || d.name AS class_label,
           pu.id AS parent_user_id, pu.full_name AS parent_name,
           COUNT(CASE WHEN ast.name IN ('Present', 'Absent', 'Late', 'Half-day') THEN 1 END) AS working_days,
           SUM(CASE WHEN ast.name IN ('Present', 'Late', 'Half-day') THEN 1 ELSE 0 END) AS present_days
    FROM students s
    LEFT JOIN student_enrollments se ON se.student_id = s.id AND se.status = 'Active'
    LEFT JOIN divisions d ON d.id = se.division_id
    LEFT JOIN standards st ON st.id = d.standard_id
    LEFT JOIN parent_students ps ON ps.student_id = s.id
    LEFT JOIN users pu ON pu.id = ps.parent_user_id
    LEFT JOIN attendance a ON a.student_id = s.id
    LEFT JOIN attendance_statuses ast ON ast.id = a.status_id
    WHERE s.id = ?
    GROUP BY s.id
  `).get(sid)
  if (!stu) return res.status(404).json({ error: 'Student not found.' })

  const pct = stu.working_days > 0 ? Math.round((stu.present_days / stu.working_days) * 100) : 0
  const message = String(req.body?.message || '').trim() ||
    `Dear ${stu.parent_name || 'Parent'}, ${stu.full_name}'s (${stu.class_label}) current attendance is ${pct}%, which is below our school's supportive guidance threshold of ${threshold}%. This is a friendly notice to help us support your child's learning together. Please contact the class teacher if your family needs any assistance, and kindly acknowledge this notice in the Parent Portal.`

  let notifId = null
  if (stu.parent_user_id) {
    notifId = sendParentNotification(
      stu.parent_user_id,
      'LOW_ATTENDANCE_WARNING',
      `Attendance Support Notice — ${stu.full_name} (${pct}%)`,
      message
    )
  }

  const r = db.prepare(`
    INSERT INTO low_attendance_warnings (student_id, parent_user_id, attendance_pct, threshold_pct, message, sent_by, notification_id)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(sid, stu.parent_user_id || null, pct, threshold, message, req.user.id, notifId)

  logAudit(req.user.id, 'LOW_ATTENDANCE_WARNING_SEND', 'low_attendance_warnings', r.lastInsertRowid, `student=${sid} pct=${pct}%`)
  return res.status(201).json({
    ok: true,
    id: Number(r.lastInsertRowid),
    attendance_pct: pct,
    notification_channels: {
      in_app: stu.parent_user_id ? 'delivered' : 'no_parent_account',
      email: 'not_configured',
      sms: 'not_configured',
      push: 'not_configured',
    },
  })
})

router.get('/warnings', async (req, res) => {
  if (isPgConfigured()) {
    const teacherDivs = req.user.role === 'Teacher' ? await getTeacherDivisionIdsPg(req.user.id) : null
    if (teacherDivs && teacherDivs.length === 0) return res.json({ warnings: [] })
    const whereDiv = teacherDivs ? `WHERE se.division_id IN (${teacherDivs.map((_, i) => `$${i + 1}`).join(',')})` : ''
    const rows = await pgAll(`
      SELECT w.*, s.full_name AS student_name, s.reg_no, st.label || '-' || d.name AS class_label,
             pu.full_name AS parent_name, pu.email AS parent_email, su.full_name AS sent_by_name
      FROM low_attendance_warnings w JOIN students s ON s.id = w.student_id
      LEFT JOIN student_enrollments se ON se.student_id = s.id AND se.status = 'Active'
      LEFT JOIN divisions d ON d.id = se.division_id LEFT JOIN standards st ON st.id = d.standard_id
      LEFT JOIN users pu ON pu.id = w.parent_user_id LEFT JOIN users su ON su.id = w.sent_by
      ${whereDiv} ORDER BY w.id DESC
    `, teacherDivs || []).catch(() => [])
    return res.json({ warnings: rows })
  }
  const teacherDivs = req.user.role === 'Teacher' ? getTeacherDivisionIds(req.user.id) : null
  if (teacherDivs && teacherDivs.length === 0) return res.json({ warnings: [] })
  const whereDiv = teacherDivs ? `WHERE se.division_id IN (${teacherDivs.map(() => '?').join(',')})` : ''
  const rows = db.prepare(`
    SELECT w.*, s.full_name AS student_name, s.reg_no,
           st.label || '-' || d.name AS class_label,
           pu.full_name AS parent_name, pu.email AS parent_email,
           su.full_name AS sent_by_name
    FROM low_attendance_warnings w
    JOIN students s ON s.id = w.student_id
    LEFT JOIN student_enrollments se ON se.student_id = s.id AND se.status = 'Active'
    LEFT JOIN divisions d ON d.id = se.division_id
    LEFT JOIN standards st ON st.id = d.standard_id
    LEFT JOIN users pu ON pu.id = w.parent_user_id
    LEFT JOIN users su ON su.id = w.sent_by
    ${whereDiv}
    ORDER BY w.id DESC
  `).all(...(teacherDivs || []))
  return res.json({ warnings: rows })
})

// 8 Structured Attendance Reports (with School Name, Academic Year, Generation Date)
router.get('/reports-data', async (req, res) => {
  const type = String(req.query.type || 'daily').trim()
  const date = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.date || '')) ? String(req.query.date) : new Date().toISOString().slice(0, 10)
  const month = /^\d{4}-\d{2}$/.test(String(req.query.month || '')) ? String(req.query.month) : date.slice(0, 7)
  const standardId = req.query.standard_id ? Number(req.query.standard_id) : null
  const divisionId = req.query.division_id ? Number(req.query.division_id) : null
  const studentId = req.query.student_id ? Number(req.query.student_id) : null
  if (isPgConfigured()) {
    try {
      const [settingRows, activeYearRow] = await Promise.all([
        pgAll('SELECT key, value FROM attendance_settings'),
        pgGet("SELECT name FROM academic_years WHERE is_active::text IN ('1', 'true') ORDER BY id DESC LIMIT 1"),
      ])
      const settings = Object.fromEntries(settingRows.map((row) => [row.key, row.value]))
      const threshold = Number(settings.low_attendance_threshold || 75)
      const activeYear = activeYearRow?.name || '2026-27'
      const classWhere = (offset = 0) => {
        const conditions = ["s.status = 'Active'"]
        const params = []
        if (standardId) {
          params.push(standardId)
          conditions.push(`st.id = $${offset + params.length}`)
        }
        if (divisionId) {
          params.push(divisionId)
          conditions.push(`d.id = $${offset + params.length}`)
        }
        return { sql: `WHERE ${conditions.join(' AND ')}`, params }
      }
      const percentageRows = (rows) => rows.map((row) => {
        const present = Number(row.p || 0)
        const absent = Number(row.ab || 0)
        const effective = present + Number(row.l || 0) + Number(row.hd || 0)
        const counted = effective + absent
        return { ...row, pct: counted ? Math.round((effective / counted) * 100) : 0 }
      })

      let title = 'Daily Attendance Report'
      let headers = []
      let rows = []
      if (type === 'daily') {
        const filter = classWhere(1)
        title = `Daily Attendance Report (${date})`
        headers = ['Reg No', 'Student', 'Class', 'Status', 'Remarks']
        const data = await pgAll(`
          SELECT s.reg_no, s.full_name, st.label || '-' || d.name AS class_label,
                 COALESCE(ast.name, 'Unmarked') AS status, COALESCE(a.remarks, '') AS remarks
          FROM students s
          JOIN student_enrollments se ON se.student_id = s.id AND se.status = 'Active'
          JOIN divisions d ON d.id = se.division_id
          JOIN standards st ON st.id = d.standard_id
          LEFT JOIN attendance a ON a.student_id = s.id AND a.date::date = $1::date
          LEFT JOIN attendance_statuses ast ON ast.id = a.status_id
          ${filter.sql}
          ORDER BY st.std_number, d.name, s.full_name
        `, [date, ...filter.params])
        rows = data.map((row) => [row.reg_no, row.full_name, row.class_label, row.status, row.remarks])
      } else if (type === 'monthly' || type === 'annual') {
        const isMonthly = type === 'monthly'
        const filter = classWhere(isMonthly ? 1 : 0)
        const attendanceJoin = isMonthly
          ? `AND a.date::date >= $1::date AND a.date::date < ($1::date + INTERVAL '1 month')`
          : ''
        const params = isMonthly ? [`${month}-01`, ...filter.params] : filter.params
        title = isMonthly ? `Monthly Attendance Report (${month})` : `Annual Attendance Summary (${activeYear})`
        headers = ['Reg No', 'Student', 'Class', 'Present', 'Absent', 'Late', 'Half Day', 'Approved Leave', isMonthly ? 'Attendance %' : 'Annual %']
        const data = await pgAll(`
          SELECT s.reg_no, s.full_name, st.label || '-' || d.name AS class_label,
                 COUNT(a.id) FILTER (WHERE ast.name = 'Present')::int AS p,
                 COUNT(a.id) FILTER (WHERE ast.name = 'Absent')::int AS ab,
                 COUNT(a.id) FILTER (WHERE ast.name = 'Late')::int AS l,
                 COUNT(a.id) FILTER (WHERE ast.name = 'Half-day')::int AS hd,
                 COUNT(a.id) FILTER (WHERE ast.name = 'Approved Leave')::int AS lv
          FROM students s
          JOIN student_enrollments se ON se.student_id = s.id AND se.status = 'Active'
          JOIN divisions d ON d.id = se.division_id
          JOIN standards st ON st.id = d.standard_id
          LEFT JOIN attendance a ON a.student_id = s.id ${attendanceJoin}
          LEFT JOIN attendance_statuses ast ON ast.id = a.status_id
          ${filter.sql}
          GROUP BY s.id, st.label, d.name, st.std_number
          ORDER BY st.std_number, d.name, s.full_name
        `, params)
        rows = data.map((row) => {
          const p = Number(row.p || 0)
          const ab = Number(row.ab || 0)
          const late = Number(row.l || 0)
          const halfDay = Number(row.hd || 0)
          const effective = p + late + halfDay
          const counted = effective + ab
          return [row.reg_no, row.full_name, row.class_label, p, ab, late, halfDay, Number(row.lv || 0), `${counted ? Math.round((effective / counted) * 100) : 0}%`]
        })
      } else if (type === 'class') {
        title = `Class-wise Attendance Report (${month})`
        headers = ['Class / Division', 'Enrolled', 'Present Records', 'Absent Records', 'Approved Leaves', 'Attendance %']
        const data = await pgAll(`
          SELECT st.label || '-' || d.name AS class_label,
                 (SELECT COUNT(*)::int FROM student_enrollments se WHERE se.division_id = d.id AND se.status = 'Active') AS enrolled,
                 COUNT(a.id) FILTER (WHERE ast.name IN ('Present', 'Late', 'Half-day'))::int AS p,
                 COUNT(a.id) FILTER (WHERE ast.name = 'Absent')::int AS ab,
                 COUNT(a.id) FILTER (WHERE ast.name = 'Approved Leave')::int AS lv
          FROM divisions d
          JOIN standards st ON st.id = d.standard_id
          LEFT JOIN attendance a ON a.division_id = d.id
            AND a.date::date >= $1::date AND a.date::date < ($1::date + INTERVAL '1 month')
          LEFT JOIN attendance_statuses ast ON ast.id = a.status_id
          GROUP BY d.id, st.label, st.std_number, d.name
          ORDER BY st.std_number, d.name
        `, [`${month}-01`])
        rows = data.map((row) => {
          const present = Number(row.p || 0)
          const absent = Number(row.ab || 0)
          const counted = present + absent
          return [row.class_label, Number(row.enrolled), present, absent, Number(row.lv || 0), `${counted ? Math.round((present / counted) * 100) : 0}%`]
        })
      } else if (type === 'student') {
        title = 'Individual Student Attendance Report'
        headers = ['Date', 'Student', 'Class', 'Status', 'Remarks']
        const params = []
        const studentFilter = studentId ? `WHERE a.student_id = $${params.push(studentId)}` : ''
        const data = await pgAll(`
          SELECT to_char(a.date::date, 'YYYY-MM-DD') AS date, s.full_name,
                 st.label || '-' || d.name AS class_label,
                 ast.name AS status, COALESCE(a.remarks, '') AS remarks
          FROM attendance a
          JOIN students s ON s.id = a.student_id
          JOIN divisions d ON d.id = a.division_id
          JOIN standards st ON st.id = d.standard_id
          JOIN attendance_statuses ast ON ast.id = a.status_id
          ${studentFilter}
          ORDER BY a.date DESC
          LIMIT 200
        `, params)
        rows = data.map((row) => [row.date, row.full_name, row.class_label, row.status, row.remarks])
      } else if (type === 'absent' || type === 'late') {
        const status = type === 'absent' ? 'Absent' : 'Late'
        title = type === 'absent' ? `Absent Students Report (${date})` : `Late Arrival Report (${month})`
        headers = type === 'absent' ? ['Date', 'Reg No', 'Student', 'Class', 'Remarks'] : ['Date', 'Reg No', 'Student', 'Class', 'Remarks']
        const data = await pgAll(`
          SELECT to_char(a.date::date, 'YYYY-MM-DD') AS date, s.reg_no, s.full_name,
                 st.label || '-' || d.name AS class_label, COALESCE(a.remarks, '') AS remarks
          FROM attendance a
          JOIN students s ON s.id = a.student_id
          JOIN divisions d ON d.id = a.division_id
          JOIN standards st ON st.id = d.standard_id
          JOIN attendance_statuses ast ON ast.id = a.status_id
          WHERE ast.name = $1
            AND a.date::date >= $2::date AND a.date::date < ($2::date + INTERVAL '1 month')
          ORDER BY a.date DESC, st.std_number, d.name, s.full_name
        `, [status, `${month}-01`])
        rows = data.map((row) => [row.date, row.reg_no, row.full_name, row.class_label, row.remarks])
      } else if (type === 'low') {
        title = `Low Attendance Report (Below ${threshold}%)`
        headers = ['Reg No', 'Student', 'Class', 'Parent Contact', 'Present', 'Absent', 'Attendance %']
        const filter = classWhere()
        const data = await pgAll(`
          SELECT s.reg_no, s.full_name, st.label || '-' || d.name AS class_label,
                 COALESCE(pu.phone, pu.email, s.emergency_contact, '—') AS contact,
                 COUNT(a.id) FILTER (WHERE ast.name IN ('Present', 'Late', 'Half-day'))::int AS p,
                 COUNT(a.id) FILTER (WHERE ast.name = 'Absent')::int AS ab
          FROM students s
          JOIN student_enrollments se ON se.student_id = s.id AND se.status = 'Active'
          JOIN divisions d ON d.id = se.division_id
          JOIN standards st ON st.id = d.standard_id
          LEFT JOIN parent_students ps ON ps.student_id = s.id
          LEFT JOIN users pu ON pu.id = ps.parent_user_id
          LEFT JOIN attendance a ON a.student_id = s.id
          LEFT JOIN attendance_statuses ast ON ast.id = a.status_id
          ${filter.sql}
          GROUP BY s.id, st.label, d.name, st.std_number, pu.phone, pu.email
        `, filter.params)
        rows = percentageRows(data)
          .filter((row) => Number(row.p) + Number(row.ab) > 0 && row.pct < threshold)
          .map((row) => [row.reg_no, row.full_name, row.class_label, row.contact, Number(row.p), Number(row.ab), `${row.pct}%`])
      }

      return res.json({
        type,
        title,
        school_name: 'School ERP',
        academic_year: activeYear,
        generated_at: new Date().toISOString().replace('T', ' ').slice(0, 19),
        headers,
        rows,
      })
    } catch (err) {
      console.warn('[PG /attendance-mgmt/reports-data]', err.message)
      return res.status(500).json({ error: 'Could not generate attendance report.' })
    }
  }

  const settings = getSettingsMap()
  const threshold = Number(settings.low_attendance_threshold || 75)

  const activeYear = db.prepare('SELECT name FROM academic_years WHERE is_active = 1 ORDER BY id DESC LIMIT 1').get()?.name || '2026-27'
  const schoolName = 'School ERP'
  const generatedAt = new Date().toISOString().replace('T', ' ').slice(0, 19)

  let whereClass = "WHERE s.status = 'Active'"
  const classParams = []
  if (standardId) { whereClass += ' AND st.id = ?'; classParams.push(standardId) }
  if (divisionId) { whereClass += ' AND d.id = ?'; classParams.push(divisionId) }

  let title = 'Daily Attendance Report'
  let headers = []
  let rows = []

  if (type === 'daily') {
    title = `Daily Attendance Report (${date})`
    headers = ['Reg No', 'Student', 'Class', 'Status', 'Remarks']
    rows = db.prepare(`
      SELECT s.reg_no, s.full_name, st.label || '-' || d.name AS class_label,
             COALESCE(ast.name, 'Unmarked') AS status, COALESCE(a.remarks, '') AS remarks
      FROM students s
      JOIN student_enrollments se ON se.student_id = s.id AND se.status = 'Active'
      JOIN divisions d ON d.id = se.division_id
      JOIN standards st ON st.id = d.standard_id
      LEFT JOIN attendance a ON a.student_id = s.id AND a.date = ?
      LEFT JOIN attendance_statuses ast ON ast.id = a.status_id
      ${whereClass}
      ORDER BY st.std_number, d.name, s.full_name
    `).all(date, ...classParams).map((r) => [r.reg_no, r.full_name, r.class_label, r.status, r.remarks])
  } else if (type === 'monthly') {
    title = `Monthly Attendance Report (${month})`
    headers = ['Reg No', 'Student', 'Class', 'Present', 'Absent', 'Late', 'Half Day', 'Approved Leave', 'Attendance %']
    rows = db.prepare(`
      SELECT s.reg_no, s.full_name, st.label || '-' || d.name AS class_label,
             SUM(CASE WHEN ast.name = 'Present' THEN 1 ELSE 0 END) AS p,
             SUM(CASE WHEN ast.name = 'Absent' THEN 1 ELSE 0 END) AS ab,
             SUM(CASE WHEN ast.name = 'Late' THEN 1 ELSE 0 END) AS l,
             SUM(CASE WHEN ast.name = 'Half-day' THEN 1 ELSE 0 END) AS hd,
             SUM(CASE WHEN ast.name = 'Approved Leave' THEN 1 ELSE 0 END) AS lv
      FROM students s
      JOIN student_enrollments se ON se.student_id = s.id AND se.status = 'Active'
      JOIN divisions d ON d.id = se.division_id
      JOIN standards st ON st.id = d.standard_id
      LEFT JOIN attendance a ON a.student_id = s.id AND a.date LIKE ?
      LEFT JOIN attendance_statuses ast ON ast.id = a.status_id
      ${whereClass}
      GROUP BY s.id
      ORDER BY st.std_number, d.name, s.full_name
    `).all(`${month}-%`, ...classParams).map((r) => {
      const eff = r.p + r.l + r.hd
      const counted = eff + r.ab
      return [r.reg_no, r.full_name, r.class_label, r.p, r.ab, r.l, r.hd, r.lv, `${counted ? Math.round((eff / counted) * 100) : 0}%`]
    })
  } else if (type === 'annual') {
    title = `Annual Attendance Summary (${activeYear})`
    headers = ['Reg No', 'Student', 'Class', 'Present', 'Absent', 'Late', 'Half Day', 'Approved Leave', 'Annual %']
    rows = db.prepare(`
      SELECT s.reg_no, s.full_name, st.label || '-' || d.name AS class_label,
             SUM(CASE WHEN ast.name = 'Present' THEN 1 ELSE 0 END) AS p,
             SUM(CASE WHEN ast.name = 'Absent' THEN 1 ELSE 0 END) AS ab,
             SUM(CASE WHEN ast.name = 'Late' THEN 1 ELSE 0 END) AS l,
             SUM(CASE WHEN ast.name = 'Half-day' THEN 1 ELSE 0 END) AS hd,
             SUM(CASE WHEN ast.name = 'Approved Leave' THEN 1 ELSE 0 END) AS lv
      FROM students s
      JOIN student_enrollments se ON se.student_id = s.id AND se.status = 'Active'
      JOIN divisions d ON d.id = se.division_id
      JOIN standards st ON st.id = d.standard_id
      LEFT JOIN attendance a ON a.student_id = s.id
      LEFT JOIN attendance_statuses ast ON ast.id = a.status_id
      ${whereClass}
      GROUP BY s.id
      ORDER BY st.std_number, d.name, s.full_name
    `).all(...classParams).map((r) => {
      const eff = r.p + r.l + r.hd
      const counted = eff + r.ab
      return [r.reg_no, r.full_name, r.class_label, r.p, r.ab, r.l, r.hd, r.lv, `${counted ? Math.round((eff / counted) * 100) : 0}%`]
    })
  } else if (type === 'class') {
    title = `Class-wise Attendance Report (${month})`
    headers = ['Class / Division', 'Enrolled', 'Present Records', 'Absent Records', 'Approved Leaves', 'Attendance %']
    rows = db.prepare(`
      SELECT st.label || '-' || d.name AS class_label,
             (SELECT COUNT(*) FROM student_enrollments se WHERE se.division_id = d.id AND se.status = 'Active') AS enrolled,
             SUM(CASE WHEN ast.name IN ('Present', 'Late', 'Half-day') THEN 1 ELSE 0 END) AS p,
             SUM(CASE WHEN ast.name = 'Absent' THEN 1 ELSE 0 END) AS ab,
             SUM(CASE WHEN ast.name = 'Approved Leave' THEN 1 ELSE 0 END) AS lv
      FROM divisions d
      JOIN standards st ON st.id = d.standard_id
      LEFT JOIN attendance a ON a.division_id = d.id AND a.date LIKE ?
      LEFT JOIN attendance_statuses ast ON ast.id = a.status_id
      GROUP BY d.id
      ORDER BY st.std_number, d.name
    `).all(`${month}-%`).map((r) => {
      const counted = r.p + r.ab
      return [r.class_label, r.enrolled, r.p, r.ab, r.lv, `${counted ? Math.round((r.p / counted) * 100) : 0}%`]
    })
  } else if (type === 'student') {
    title = 'Individual Student Attendance Report'
    headers = ['Date', 'Student', 'Class', 'Status', 'Remarks']
    const sp = studentId ? [studentId] : []
    rows = db.prepare(`
      SELECT a.date, s.full_name, st.label || '-' || d.name AS class_label,
             ast.name AS status, COALESCE(a.remarks, '') AS remarks
      FROM attendance a
      JOIN students s ON s.id = a.student_id
      JOIN divisions d ON d.id = a.division_id
      JOIN standards st ON st.id = d.standard_id
      JOIN attendance_statuses ast ON ast.id = a.status_id
      ${studentId ? 'WHERE a.student_id = ?' : ''}
      ORDER BY a.date DESC LIMIT 200
    `).all(...sp).map((r) => [r.date, r.full_name, r.class_label, r.status, r.remarks])
  } else if (type === 'absent') {
    title = `Absent Students Report (${date})`
    headers = ['Date', 'Reg No', 'Student', 'Class', 'Remarks']
    rows = db.prepare(`
      SELECT a.date, s.reg_no, s.full_name, st.label || '-' || d.name AS class_label, COALESCE(a.remarks, '') AS remarks
      FROM attendance a
      JOIN students s ON s.id = a.student_id
      JOIN divisions d ON d.id = a.division_id
      JOIN standards st ON st.id = d.standard_id
      JOIN attendance_statuses ast ON ast.id = a.status_id
      WHERE ast.name = 'Absent' AND a.date LIKE ?
      ORDER BY a.date DESC, st.std_number, d.name, s.full_name
    `).all(`${month}-%`).map((r) => [r.date, r.reg_no, r.full_name, r.class_label, r.remarks])
  } else if (type === 'low') {
    title = `Low Attendance Report (Below ${threshold}%)`
    headers = ['Reg No', 'Student', 'Class', 'Parent Contact', 'Present', 'Absent', 'Attendance %']
    rows = db.prepare(`
      SELECT s.reg_no, s.full_name, st.label || '-' || d.name AS class_label,
             COALESCE(pu.phone, pu.email, s.emergency_contact, '—') AS contact,
             SUM(CASE WHEN ast.name IN ('Present', 'Late', 'Half-day') THEN 1 ELSE 0 END) AS p,
             SUM(CASE WHEN ast.name = 'Absent' THEN 1 ELSE 0 END) AS ab
      FROM students s
      JOIN student_enrollments se ON se.student_id = s.id AND se.status = 'Active'
      JOIN divisions d ON d.id = se.division_id
      JOIN standards st ON st.id = d.standard_id
      LEFT JOIN parent_students ps ON ps.student_id = s.id
      LEFT JOIN users pu ON pu.id = ps.parent_user_id
      LEFT JOIN attendance a ON a.student_id = s.id
      LEFT JOIN attendance_statuses ast ON ast.id = a.status_id
      ${whereClass}
      GROUP BY s.id
    `).all(...classParams).filter((r) => {
      const counted = r.p + r.ab
      return counted > 0 && Math.round((r.p / counted) * 100) < threshold
    }).map((r) => {
      const counted = r.p + r.ab
      return [r.reg_no, r.full_name, r.class_label, r.contact, r.p, r.ab, `${Math.round((r.p / counted) * 100)}%`]
    })
  } else if (type === 'late') {
    title = `Late Arrival Report (${month})`
    headers = ['Date', 'Reg No', 'Student', 'Class', 'Remarks']
    rows = db.prepare(`
      SELECT a.date, s.reg_no, s.full_name, st.label || '-' || d.name AS class_label, COALESCE(a.remarks, '') AS remarks
      FROM attendance a
      JOIN students s ON s.id = a.student_id
      JOIN divisions d ON d.id = a.division_id
      JOIN standards st ON st.id = d.standard_id
      JOIN attendance_statuses ast ON ast.id = a.status_id
      WHERE ast.name = 'Late' AND a.date LIKE ?
      ORDER BY a.date DESC, st.std_number, d.name, s.full_name
    `).all(`${month}-%`).map((r) => [r.date, r.reg_no, r.full_name, r.class_label, r.remarks])
  }

  return res.json({
    type,
    title,
    school_name: schoolName,
    academic_year: activeYear,
    generated_at: generatedAt,
    headers,
    rows,
  })
})

// Class-wise Attendance (supports single date OR date range + division comparison)
router.get('/class-view', (req, res) => {
  const startDate = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.start_date || ''))
    ? String(req.query.start_date)
    : new Date().toISOString().slice(0, 10)
  const endDate = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.end_date || ''))
    ? String(req.query.end_date)
    : startDate
  const divisionId = req.query.division_id ? Number(req.query.division_id) : null

  const targetDiv = divisionId
    ? db.prepare('SELECT d.id, st.label || \'-\' || d.name AS class_label FROM divisions d JOIN standards st ON st.id = d.standard_id WHERE d.id = ?').get(divisionId)
    : null

  const enrolled = divisionId
    ? db.prepare(`
        SELECT s.id AS student_id, s.full_name, s.reg_no, COALESCE(se.roll_no, s.id) AS roll_no
        FROM student_enrollments se JOIN students s ON s.id = se.student_id
        WHERE se.division_id = ? AND se.status = 'Active'
        ORDER BY se.roll_no, s.full_name
      `).all(divisionId)
    : []

  const attRows = divisionId
    ? db.prepare(`
        SELECT a.student_id, a.date, ast.name AS status, COALESCE(a.remarks, '') AS remarks
        FROM attendance a JOIN attendance_statuses ast ON ast.id = a.status_id
        WHERE a.division_id = ? AND a.date BETWEEN ? AND ?
        ORDER BY a.date DESC
      `).all(divisionId, startDate, endDate)
    : []

  const byStu = new Map()
  for (const r of attRows) {
    if (!byStu.has(r.student_id)) byStu.set(r.student_id, r)
  }

  const studentList = enrolled.map((e) => ({
    ...e,
    status: byStu.get(e.student_id)?.status || 'Unmarked',
    remarks: byStu.get(e.student_id)?.remarks || '',
    last_date: byStu.get(e.student_id)?.date || startDate,
  }))

  const counts = { total: enrolled.length, present: 0, absent: 0, late: 0, half_day: 0, on_leave: 0 }
  for (const s of studentList) {
    if (s.status === 'Present') counts.present += 1
    else if (s.status === 'Absent') counts.absent += 1
    else if (s.status === 'Late') counts.late += 1
    else if (s.status === 'Half-day') counts.half_day += 1
    else if (s.status === 'Approved Leave') counts.on_leave += 1
  }

  // Class comparison across ALL divisions for the selected date range
  const comparison = db.prepare(`
    SELECT d.id, st.label || '-' || d.name AS class_label,
           COUNT(a.id) AS total_records,
           SUM(CASE WHEN ast.name IN ('Present', 'Late', 'Half-day') THEN 1 ELSE 0 END) AS present_records
    FROM divisions d JOIN standards st ON st.id = d.standard_id
    LEFT JOIN attendance a ON a.division_id = d.id AND a.date BETWEEN ? AND ?
    LEFT JOIN attendance_statuses ast ON ast.id = a.status_id
    GROUP BY d.id ORDER BY st.std_number, d.name
  `).all(startDate, endDate).map((r) => ({
    ...r,
    pct: r.total_records > 0 ? Math.round((r.present_records / r.total_records) * 100) : 0,
  }))

  return res.json({
    start_date: startDate,
    end_date: endDate,
    division: targetDiv,
    counts,
    students: studentList,
    comparison,
  })
})

// Metadata for Mark Student Attendance selectors
router.get('/meta', async (_req, res) => {
  if (isPgConfigured()) {
    const academicYears = await pgAll('SELECT id, name, is_active FROM academic_years ORDER BY start_date DESC').catch(() => [])
    const standards = await pgAll('SELECT id, std_number, label FROM standards ORDER BY std_number').catch(() => [])
    const divisions = await pgAll(`SELECT d.id, d.standard_id, d.name, st.std_number, st.label || '-' || d.name AS class_label FROM divisions d JOIN standards st ON st.id = d.standard_id ORDER BY st.std_number, d.name`).catch(() => [])
    return res.json({ academic_years: academicYears, standards, divisions })
  }
  const academicYears = db.prepare('SELECT id, name, is_active FROM academic_years ORDER BY start_date DESC').all()
  const standards = db.prepare('SELECT id, std_number, label FROM standards ORDER BY std_number').all()
  const divisions = db.prepare(`
    SELECT d.id, d.standard_id, d.name, st.std_number, st.label || '-' || d.name AS class_label
    FROM divisions d JOIN standards st ON st.id = d.standard_id
    ORDER BY st.std_number, d.name
  `).all()
  return res.json({ academic_years: academicYears, standards, divisions })
})

// Overview KPIs + Today's Status + Absent/Late/Half-Day + Class Breakdown + Pending Classes
router.get('/overview', async (req, res) => {
  const date = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.date || ''))
    ? String(req.query.date)
    : new Date().toISOString().slice(0, 10)
  if (isPgConfigured()) {
    try {
      const [settingRows, holiday, totalRow, dayRows, studentStatsRaw, allDivsRaw, recentSubmissions, pendingCorrectionsList, pendingLeavesList, pendingRow] = await Promise.all([
        pgAll('SELECT key, value FROM attendance_settings'),
        pgGet(`
          SELECT title FROM school_events
          WHERE event_type = 'Holiday'
            AND COALESCE(status, 'Published') = 'Published'
            AND event_date::date <= $1::date
            AND COALESCE(NULLIF(end_date::text, ''), event_date::text)::date >= $1::date
          LIMIT 1
        `, [date]),
        pgGet("SELECT COUNT(*)::int AS count FROM students WHERE status = 'Active'"),
        pgAll(`
          SELECT a.id, a.student_id, a.division_id, to_char(a.date::date, 'YYYY-MM-DD') AS date,
                 s.full_name AS student_name, s.reg_no,
                 st.label AS standard_label, d.name AS division_name,
                 ast.name AS status_name
          FROM attendance a
          JOIN students s ON s.id = a.student_id
          JOIN attendance_statuses ast ON ast.id = a.status_id
          JOIN divisions d ON d.id = a.division_id
          JOIN standards st ON st.id = d.standard_id
          WHERE a.date::date = $1::date
          ORDER BY st.std_number, d.name, s.full_name
        `, [date]),
        pgAll(`
          SELECT s.id, s.full_name, s.reg_no,
                 st.id AS standard_id, st.label AS standard_label,
                 d.id AS division_id, d.name AS division_name,
                 COUNT(a.id)::int AS total_days,
                 COUNT(a.id) FILTER (WHERE ast.name IN ('Present', 'Late', 'Half-day'))::int AS present_days,
                 COUNT(a.id) FILTER (WHERE ast.name = 'Absent')::int AS absent_days
          FROM students s
          LEFT JOIN LATERAL (
            SELECT division_id
            FROM student_enrollments
            WHERE student_id = s.id AND status = 'Active'
            ORDER BY id DESC
            LIMIT 1
          ) se ON TRUE
          LEFT JOIN divisions d ON d.id = se.division_id
          LEFT JOIN standards st ON st.id = d.standard_id
          LEFT JOIN attendance a ON a.student_id = s.id
          LEFT JOIN attendance_statuses ast ON ast.id = a.status_id
          WHERE s.status = 'Active'
          GROUP BY s.id, st.id, st.label, d.id, d.name, st.std_number
          ORDER BY st.std_number, d.name, s.full_name
        `),
        pgAll(`
          SELECT d.id, st.label || '-' || d.name AS class_label,
                 (SELECT COUNT(*)::int FROM student_enrollments se WHERE se.division_id = d.id AND se.status = 'Active') AS student_count,
                 (SELECT COUNT(*)::int FROM attendance a WHERE a.division_id = d.id AND a.date::date = $1::date) AS marked_count,
                 (SELECT COUNT(*)::int FROM attendance a JOIN attendance_statuses ast ON ast.id = a.status_id
                  WHERE a.division_id = d.id AND a.date::date = $1::date AND ast.name IN ('Present', 'Late', 'Half-day')) AS present_count
          FROM divisions d JOIN standards st ON st.id = d.standard_id
          ORDER BY st.std_number, d.name
        `, [date]),
        pgAll(`
          SELECT to_char(a.date::date, 'YYYY-MM-DD') AS date,
                 st.label || '-' || d.name AS class_label,
                 u.full_name AS submitted_by_name,
                 MAX(NULLIF(a.submitted_at::text, '')) AS submitted_at,
                 COUNT(*)::int AS student_count
          FROM attendance a
          JOIN divisions d ON d.id = a.division_id
          JOIN standards st ON st.id = d.standard_id
          LEFT JOIN users u ON u.id = a.marked_by
          GROUP BY a.date::date, a.division_id, st.label, d.name, u.full_name
          ORDER BY a.date::date DESC, MAX(a.id) DESC
          LIMIT 6
        `),
        pgAll(`
          SELECT c.id, s.full_name AS student_name, to_char(a.date::date, 'YYYY-MM-DD') AS date,
                 req.name AS requested_status, c.reason
          FROM attendance_corrections c
          JOIN attendance a ON a.id = c.attendance_id
          JOIN students s ON s.id = a.student_id
          JOIN attendance_statuses req ON req.id = c.requested_status_id
          WHERE c.status = 'Pending'
          ORDER BY c.id DESC
          LIMIT 5
        `),
        pgAll(`
          SELECT l.id, s.full_name AS student_name, l.leave_date, l.end_date, l.reason
          FROM student_leaves l JOIN students s ON s.id = l.student_id
          WHERE l.status = 'Pending'
          ORDER BY l.id DESC
          LIMIT 5
        `),
        pgGet(`
          SELECT
            (SELECT COUNT(*)::int FROM attendance_corrections WHERE status = 'Pending') AS pending_corrections,
            (SELECT COUNT(*)::int FROM student_leaves WHERE status = 'Pending') AS pending_leaves
        `),
      ])
      const settings = Object.fromEntries(settingRows.map((row) => [row.key, row.value]))
      const lowThreshold = Number(settings.low_attendance_threshold || 75)
      const defThreshold = Number(settings.defaulter_threshold || 60)
      const counts = { present: 0, absent: 0, late: 0, half_day: 0, on_leave: 0 }
      for (const row of dayRows) {
        if (row.status_name === 'Present') counts.present += 1
        else if (row.status_name === 'Absent') counts.absent += 1
        else if (row.status_name === 'Late') counts.late += 1
        else if (row.status_name === 'Half-day') counts.half_day += 1
        else if (row.status_name === 'Approved Leave') counts.on_leave += 1
      }
      const studentStats = studentStatsRaw.map((row) => ({
        ...row,
        pct: Number(row.total_days) > 0 ? Math.round((Number(row.present_days) / Number(row.total_days)) * 100) : 0,
      }))
      const lowAttendance = studentStats.filter((student) => Number(student.total_days) > 0 && student.pct < lowThreshold)
      const defaulters = studentStats.filter((student) => Number(student.total_days) > 0 && student.pct < defThreshold)
      const allDivs = allDivsRaw.map((division) => ({
        ...division,
        pct: Number(division.marked_count) > 0 ? Math.round((Number(division.present_count) / Number(division.marked_count)) * 100) : 0,
      }))
      const pendingClasses = allDivs.filter((division) => Number(division.student_count) > 0 && Number(division.marked_count) < Number(division.student_count))
      const lowClasses = allDivs.filter((division) => Number(division.marked_count) > 0 && division.pct < lowThreshold)
      const effectivePresent = counts.present + counts.late + counts.half_day
      const totalStudents = Number(totalRow.count)

      return res.json({
        date,
        is_holiday: Boolean(holiday),
        holiday_title: holiday?.title || null,
        kpis: {
          total_students: totalStudents,
          present: counts.present,
          absent: counts.absent,
          late: counts.late,
          half_day: counts.half_day,
          on_leave: counts.on_leave,
          marked_total: dayRows.length,
          not_marked: Math.max(0, totalStudents - dayRows.length),
          attendance_pct: totalStudents > 0 ? Math.round((effectivePresent / totalStudents) * 100) : 0,
          pending_corrections: Number(pendingRow.pending_corrections),
          pending_leaves: Number(pendingRow.pending_leaves),
          low_attendance_count: lowAttendance.length,
          defaulters_count: defaulters.length,
        },
        absent_list: dayRows.filter((row) => row.status_name === 'Absent'),
        late_list: dayRows.filter((row) => row.status_name === 'Late'),
        half_day_list: dayRows.filter((row) => row.status_name === 'Half-day'),
        student_stats: studentStats,
        low_attendance: lowAttendance,
        defaulters,
        pending_classes: pendingClasses,
        low_classes: lowClasses,
        recent_submissions: recentSubmissions,
        pending_corrections_list: pendingCorrectionsList,
        pending_leaves_list: pendingLeavesList,
        class_breakdown: allDivs,
      })
    } catch (err) {
      console.warn('[PG /attendance-mgmt/overview]', err.message)
      return res.status(500).json({ error: 'Could not load attendance overview.' })
    }
  }

  const settings = getSettingsMap()
  const lowThreshold = Number(settings.low_attendance_threshold || 75)
  const defThreshold = Number(settings.defaulter_threshold || 60)

  const holiday = getHolidayOnDate(date)
  const totalStudents = db.prepare("SELECT COUNT(*) AS c FROM students WHERE status = 'Active'").get().c

  const dayRows = db.prepare(`
    SELECT a.id, a.student_id, a.division_id, a.date,
           s.full_name AS student_name, s.reg_no,
           st.label AS standard_label, d.name AS division_name,
           ast.name AS status_name
    FROM attendance a
    JOIN students s ON s.id = a.student_id
    JOIN attendance_statuses ast ON ast.id = a.status_id
    JOIN divisions d ON d.id = a.division_id
    JOIN standards st ON st.id = d.standard_id
    WHERE a.date = ?
    ORDER BY st.std_number, d.name, s.full_name
  `).all(date)

  const counts = { present: 0, absent: 0, late: 0, half_day: 0, on_leave: 0 }
  for (const r of dayRows) {
    if (r.status_name === 'Present') counts.present += 1
    else if (r.status_name === 'Absent') counts.absent += 1
    else if (r.status_name === 'Late') counts.late += 1
    else if (r.status_name === 'Half-day') counts.half_day += 1
    else if (r.status_name === 'Approved Leave') counts.on_leave += 1
  }
  const effectivePresent = counts.present + counts.late + counts.half_day
  const markedTotal = dayRows.length
  const attendancePct = totalStudents > 0 ? Math.round((effectivePresent / totalStudents) * 100) : 0

  // Per-student overall attendance percentage for low-attendance & defaulters
  const studentStats = db.prepare(`
    SELECT s.id, s.full_name, s.reg_no,
           st.id AS standard_id, st.label AS standard_label,
           d.id AS division_id, d.name AS division_name,
           COUNT(a.id) AS total_days,
           SUM(CASE WHEN ast.name IN ('Present', 'Late', 'Half-day') THEN 1 ELSE 0 END) AS present_days,
           SUM(CASE WHEN ast.name = 'Absent' THEN 1 ELSE 0 END) AS absent_days
    FROM students s
    LEFT JOIN student_enrollments se ON se.student_id = s.id AND se.status = 'Active'
    LEFT JOIN divisions d ON d.id = se.division_id
    LEFT JOIN standards st ON st.id = d.standard_id
    LEFT JOIN attendance a ON a.student_id = s.id
    LEFT JOIN attendance_statuses ast ON ast.id = a.status_id
    WHERE s.status = 'Active'
    GROUP BY s.id
    ORDER BY st.std_number, d.name, s.full_name
  `).all().map((r) => ({
    ...r,
    pct: r.total_days > 0 ? Math.round((r.present_days / r.total_days) * 100) : 0,
  }))

  const lowAttendance = studentStats.filter((s) => s.total_days > 0 && s.pct < lowThreshold)
  const defaulters = studentStats.filter((s) => s.total_days > 0 && s.pct < defThreshold)

  // Divisions missing attendance today & low attendance classes
  const allDivs = db.prepare(`
    SELECT d.id, st.label || '-' || d.name AS class_label,
           (SELECT COUNT(*) FROM student_enrollments se WHERE se.division_id = d.id AND se.status = 'Active') AS student_count,
           (SELECT COUNT(*) FROM attendance a WHERE a.division_id = d.id AND a.date = ?) AS marked_count,
           (SELECT COUNT(*) FROM attendance a JOIN attendance_statuses ast ON ast.id = a.status_id WHERE a.division_id = d.id AND a.date = ? AND ast.name IN ('Present', 'Late', 'Half-day')) AS present_count
    FROM divisions d JOIN standards st ON st.id = d.standard_id
    ORDER BY st.std_number, d.name
  `).all(date, date).map((c) => ({
    ...c,
    pct: c.marked_count > 0 ? Math.round((c.present_count / c.marked_count) * 100) : 0,
  }))
  const pendingClasses = allDivs.filter((d) => d.student_count > 0 && d.marked_count < d.student_count)
  const lowClasses = allDivs.filter((d) => d.marked_count > 0 && d.pct < lowThreshold)

  const recentSubmissions = db.prepare(`
    SELECT a.date, st.label || '-' || d.name AS class_label,
           u.full_name AS submitted_by_name,
           MAX(NULLIF(a.submitted_at, '')) AS submitted_at,
           COUNT(*) AS student_count
    FROM attendance a
    JOIN divisions d ON d.id = a.division_id
    JOIN standards st ON st.id = d.standard_id
    LEFT JOIN users u ON u.id = a.marked_by
    GROUP BY a.date, a.division_id
    ORDER BY a.date DESC, MAX(a.id) DESC
    LIMIT 6
  `).all()

  const pendingCorrectionsList = db.prepare(`
    SELECT c.id, s.full_name AS student_name, a.date, req.name AS requested_status, c.reason
    FROM attendance_corrections c
    JOIN attendance a ON a.id = c.attendance_id
    JOIN students s ON s.id = a.student_id
    JOIN attendance_statuses req ON req.id = c.requested_status_id
    WHERE c.status = 'Pending'
    ORDER BY c.id DESC LIMIT 5
  `).all()

  const pendingLeavesList = db.prepare(`
    SELECT l.id, s.full_name AS student_name, l.leave_date, l.end_date, l.reason
    FROM student_leaves l JOIN students s ON s.id = l.student_id
    WHERE l.status = 'Pending'
    ORDER BY l.id DESC LIMIT 5
  `).all()

  const pendingCorrections = db.prepare("SELECT COUNT(*) AS c FROM attendance_corrections WHERE status = 'Pending'").get().c
  const pendingLeaves = db.prepare("SELECT COUNT(*) AS c FROM student_leaves WHERE status = 'Pending'").get().c

  return res.json({
    date,
    is_holiday: Boolean(holiday),
    holiday_title: holiday?.title || null,
    kpis: {
      total_students: totalStudents,
      present: counts.present,
      absent: counts.absent,
      late: counts.late,
      half_day: counts.half_day,
      on_leave: counts.on_leave,
      marked_total: markedTotal,
      not_marked: Math.max(0, totalStudents - markedTotal),
      attendance_pct: attendancePct,
      pending_corrections: pendingCorrections,
      pending_leaves: pendingLeaves,
      low_attendance_count: lowAttendance.length,
      defaulters_count: defaulters.length,
    },
    absent_list: dayRows.filter((r) => r.status_name === 'Absent'),
    late_list: dayRows.filter((r) => r.status_name === 'Late'),
    half_day_list: dayRows.filter((r) => r.status_name === 'Half-day'),
    student_stats: studentStats,
    low_attendance: lowAttendance,
    defaulters,
    pending_classes: pendingClasses,
    low_classes: lowClasses,
    recent_submissions: recentSubmissions,
    pending_corrections_list: pendingCorrectionsList,
    pending_leaves_list: pendingLeavesList,
    class_breakdown: allDivs,
  })
})

// Bulk Mark Sheet (auto-detects Approved Leave & Holidays)
router.get('/sheet', async (req, res) => {
  const date = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.date || ''))
    ? String(req.query.date)
    : new Date().toISOString().slice(0, 10)
  const divisionId = req.query.division_id ? Number(req.query.division_id) : null

  if (isPgConfigured()) {
    const holiday = await pgGet("SELECT title FROM school_events WHERE event_type = 'Holiday' AND event_date = $1 LIMIT 1", [date]).catch(() => null)
    const params = [date, date, date]
    let where = "WHERE s.status = 'Active'"
    if (divisionId) { params.push(divisionId); where += ` AND se.division_id = $${params.length}` }
    const rawRows = await pgAll(
      `SELECT s.id AS student_id, s.full_name, s.reg_no,
              se.division_id, st.label || '-' || d.name AS class_label,
              ast.name AS saved_status,
              COALESCE(a.remarks, '') AS remarks,
              COALESCE(a.is_submitted, FALSE) AS is_submitted,
              COALESCE(a.submitted_at::TEXT, '') AS submitted_at,
              mu.full_name AS submitted_by_name,
              sl.reason AS approved_leave_reason
       FROM students s
       JOIN student_enrollments se ON se.student_id = s.id AND se.status = 'Active'
       JOIN divisions d ON d.id = se.division_id
       JOIN standards st ON st.id = d.standard_id
       LEFT JOIN attendance a ON a.student_id = s.id AND a.date = $1
       LEFT JOIN attendance_statuses ast ON ast.id = a.status_id
       LEFT JOIN users mu ON mu.id = a.marked_by
       LEFT JOIN student_leaves sl ON sl.student_id = s.id
         AND sl.status = 'Approved'
         AND sl.leave_date <= $2
         AND COALESCE(sl.end_date, sl.leave_date) >= $3
       ${where}
       ORDER BY st.std_number, d.name, s.full_name`,
      params
    ).catch(() => [])
    const rows = rawRows.map((r) => {
      const dbToUi = r.saved_status === 'Half-day' ? 'Half Day' : r.saved_status === 'Approved Leave' ? 'On Leave' : (r.saved_status || 'Present')
      return { ...r, on_approved_leave: Boolean(r.approved_leave_reason), status: r.approved_leave_reason ? 'On Leave' : dbToUi }
    })
    const submittedRow = rows.find((r) => r.is_submitted === true || r.is_submitted === 1)
    return res.json({
      date, is_holiday: Boolean(holiday), holiday_title: holiday?.title || null,
      submission_info: submittedRow
        ? { is_submitted: true, submitted_by_name: submittedRow.submitted_by_name, submitted_at: submittedRow.submitted_at }
        : { is_submitted: false, submitted_by_name: null, submitted_at: null },
      rows,
    })
  }

  const holiday = getHolidayOnDate(date)

  const params = [date, date, date]
  let where = "WHERE s.status = 'Active'"
  if (divisionId) {
    where += ' AND se.division_id = ?'
    params.push(divisionId)
  }

  const rows = db.prepare(`
    SELECT s.id AS student_id, s.full_name, s.reg_no,
           se.division_id, st.label || '-' || d.name AS class_label,
           ast.name AS saved_status,
           COALESCE(a.remarks, '') AS remarks,
           COALESCE(a.is_submitted, 0) AS is_submitted,
           COALESCE(a.submitted_at, '') AS submitted_at,
           mu.full_name AS submitted_by_name,
           sl.reason AS approved_leave_reason
    FROM students s
    JOIN student_enrollments se ON se.student_id = s.id AND se.status = 'Active'
    JOIN divisions d ON d.id = se.division_id
    JOIN standards st ON st.id = d.standard_id
    LEFT JOIN attendance a ON a.student_id = s.id AND a.date = ?
    LEFT JOIN attendance_statuses ast ON ast.id = a.status_id
    LEFT JOIN users mu ON mu.id = a.marked_by
    LEFT JOIN student_leaves sl ON sl.student_id = s.id
      AND sl.status = 'Approved'
      AND sl.leave_date <= ?
      AND COALESCE(NULLIF(sl.end_date, ''), sl.leave_date) >= ?
    ${where}
    ORDER BY st.std_number, d.name, s.full_name
  `).all(...params).map((r) => {
    const dbToUi = r.saved_status === 'Half-day' ? 'Half Day' : r.saved_status === 'Approved Leave' ? 'On Leave' : (r.saved_status || 'Present')
    return {
      ...r,
      on_approved_leave: Boolean(r.approved_leave_reason),
      status: r.approved_leave_reason ? 'On Leave' : dbToUi,
    }
  })

  const submittedRow = rows.find((r) => r.is_submitted === 1)
  return res.json({
    date,
    is_holiday: Boolean(holiday),
    holiday_title: holiday?.title || null,
    submission_info: submittedRow
      ? { is_submitted: true, submitted_by_name: submittedRow.submitted_by_name, submitted_at: submittedRow.submitted_at }
      : { is_submitted: false, submitted_by_name: null, submitted_at: null },
    rows,
  })
})

router.post('/bulk', async (req, res) => {
  const date = String(req.body?.date || '').trim()
  const mode = req.body?.mode === 'submit' ? 'submit' : 'save'
  const entries = Array.isArray(req.body?.entries) ? req.body.entries : []
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || entries.length === 0) {
    return res.status(400).json({ error: 'Valid date and entries required.' })
  }

  if (isPgConfigured()) {
    const holiday = await pgGet("SELECT title FROM school_events WHERE event_type = 'Holiday' AND event_date = $1 LIMIT 1", [date]).catch(() => null)
    if (holiday) return res.status(409).json({ error: `Cannot mark regular attendance on holiday: ${holiday.title}.` })
    if (req.user.role === 'Teacher') {
      const divIds = [...new Set(entries.map((e) => Number(e.division_id)).filter(Number.isInteger))]
      if (divIds.length > 0) {
        const locked = await pgGet('SELECT 1 FROM attendance WHERE date = $1 AND division_id = ANY($2::int[]) AND is_submitted = TRUE LIMIT 1', [date, divIds])
        if (locked) return res.status(409).json({ error: 'Attendance already submitted for this class and date. Please submit an Attendance Correction request.' })
      }
    }
    const statusMap = new Map((await pgAll('SELECT name, id FROM attendance_statuses')).map((r) => [r.name, r.id]))
    const isSubmitted = mode === 'submit'
    const submittedAt = isSubmitted ? new Date().toISOString() : null
    let saved = 0
    for (const e of entries) {
      const sid = Number(e.student_id)
      const did = Number(e.division_id)
      const stId = statusMap.get(mapUiStatusToDb(e.status))
      const remarks = String(e.remarks || '').trim().slice(0, 200)
      if (!Number.isInteger(sid) || !Number.isInteger(did) || !stId) continue
      await pgQuery(
        `INSERT INTO attendance (student_id, division_id, date, status_id, remarks, is_submitted, submitted_at, marked_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         ON CONFLICT (student_id, date) DO UPDATE SET
           status_id = EXCLUDED.status_id,
           remarks = EXCLUDED.remarks,
           is_submitted = CASE WHEN attendance.is_submitted = TRUE THEN TRUE ELSE EXCLUDED.is_submitted END,
           submitted_at = COALESCE(attendance.submitted_at, EXCLUDED.submitted_at),
           marked_by = EXCLUDED.marked_by`,
        [sid, did, date, stId, remarks, isSubmitted, submittedAt, Number(req.user.id)]
      )
      saved += 1
    }
    logAudit(req.user.id, mode === 'submit' ? 'STUDENT_ATTENDANCE_SUBMIT' : 'STUDENT_ATTENDANCE_SAVE', 'attendance', null, `${date} saved=${saved} mode=${mode}`)
    return res.json({ ok: true, date, saved, mode, submitted_at: submittedAt })
  }

  const holiday = getHolidayOnDate(date)
  if (holiday) {
    return res.status(409).json({ error: `Cannot mark regular attendance on holiday: ${holiday.title}.` })
  }

  if (req.user.role === 'Teacher') {
    const divIds = [...new Set(entries.map((e) => Number(e.division_id)).filter(Number.isInteger))]
    if (divIds.length > 0) {
      const ph = divIds.map(() => '?').join(',')
      const locked = db.prepare(`SELECT 1 FROM attendance WHERE date = ? AND division_id IN (${ph}) AND is_submitted = 1 LIMIT 1`).get(date, ...divIds)
      if (locked) {
        return res.status(409).json({ error: 'Attendance already submitted for this class and date. Please submit an Attendance Correction request.' })
      }
    }
  }

  const statusMap = new Map(db.prepare('SELECT name, id FROM attendance_statuses').all().map((r) => [r.name, r.id]))
  const isSubmitted = mode === 'submit' ? 1 : 0
  const submittedAt = mode === 'submit' ? new Date().toISOString().replace('T', ' ').slice(0, 19) : ''

  const upsert = db.prepare(`
    INSERT INTO attendance (student_id, division_id, date, status_id, remarks, is_submitted, submitted_at, marked_by)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(student_id, date) DO UPDATE SET
      status_id = excluded.status_id,
      remarks = excluded.remarks,
      is_submitted = CASE WHEN attendance.is_submitted = 1 THEN 1 ELSE excluded.is_submitted END,
      submitted_at = CASE WHEN attendance.submitted_at != '' THEN attendance.submitted_at ELSE excluded.submitted_at END,
      marked_by = excluded.marked_by
  `)
  let saved = 0
  for (const e of entries) {
    const sid = Number(e.student_id)
    const did = Number(e.division_id)
    const stId = statusMap.get(mapUiStatusToDb(e.status))
    const remarks = String(e.remarks || '').trim().slice(0, 200)
    if (!Number.isInteger(sid) || !Number.isInteger(did) || !stId) continue
    upsert.run(sid, did, date, stId, remarks, isSubmitted, submittedAt, req.user.id)
    saved += 1
  }
  logAudit(req.user.id, mode === 'submit' ? 'STUDENT_ATTENDANCE_SUBMIT' : 'STUDENT_ATTENDANCE_SAVE', 'attendance', null, `${date} saved=${saved} mode=${mode}`)
  return res.json({ ok: true, date, saved, mode, submitted_at: submittedAt || null })
})

// Reports (standard-wise, division-wise, class comparison, daily/monthly/annual)
router.get('/reports', async (req, res) => {
  const month = /^\d{4}-\d{2}$/.test(String(req.query.month || '')) ? String(req.query.month) : new Date().toISOString().slice(0, 7)
  if (isPgConfigured()) {
    try {
      const monthStart = `${month}-01`
      const [byStandardRaw, byDivisionRaw, monthlyTrendRaw, divisions] = await Promise.all([
        pgAll(`
          SELECT st.label AS name,
                 COUNT(a.id)::int AS total_records,
                 COUNT(a.id) FILTER (WHERE ast.name IN ('Present', 'Late', 'Half-day'))::int AS present_records
          FROM standards st
          LEFT JOIN divisions d ON d.standard_id = st.id
          LEFT JOIN attendance a ON a.division_id = d.id
            AND a.date::date >= $1::date AND a.date::date < ($1::date + INTERVAL '1 month')
          LEFT JOIN attendance_statuses ast ON ast.id = a.status_id
          GROUP BY st.id, st.label, st.std_number
          ORDER BY st.std_number
        `, [monthStart]),
        pgAll(`
          SELECT st.label || '-' || d.name AS name,
                 COUNT(a.id)::int AS total_records,
                 COUNT(a.id) FILTER (WHERE ast.name IN ('Present', 'Late', 'Half-day'))::int AS present_records
          FROM divisions d JOIN standards st ON st.id = d.standard_id
          LEFT JOIN attendance a ON a.division_id = d.id
            AND a.date::date >= $1::date AND a.date::date < ($1::date + INTERVAL '1 month')
          LEFT JOIN attendance_statuses ast ON ast.id = a.status_id
          GROUP BY d.id, st.label, st.std_number, d.name
          ORDER BY st.std_number, d.name
        `, [monthStart]),
        pgAll(`
          SELECT to_char(date_trunc('month', a.date::date), 'YYYY-MM') AS period,
                 COUNT(*)::int AS total_records,
                 COUNT(*) FILTER (WHERE ast.name IN ('Present', 'Late', 'Half-day'))::int AS present_records
          FROM attendance a
          JOIN attendance_statuses ast ON ast.id = a.status_id
          GROUP BY date_trunc('month', a.date::date)
          ORDER BY period DESC
          LIMIT 12
        `),
        pgAll(`
          SELECT d.id, st.label || '-' || d.name AS label
          FROM divisions d JOIN standards st ON st.id = d.standard_id
          ORDER BY st.std_number, d.name
        `),
      ])
      const withPercentage = (rows) => rows.map((row) => {
        const total = Number(row.total_records || 0)
        const present = Number(row.present_records || 0)
        return { ...row, total_records: total, present_records: present, pct: total ? Math.round((present / total) * 100) : 0 }
      })
      return res.json({
        month,
        by_standard: withPercentage(byStandardRaw),
        by_division: withPercentage(byDivisionRaw),
        monthly_trend: withPercentage(monthlyTrendRaw),
        divisions,
      })
    } catch (err) {
      console.warn('[PG /attendance-mgmt/reports]', err.message)
      return res.status(500).json({ error: 'Could not load attendance reports.' })
    }
  }

  const byStandard = db.prepare(`
    SELECT st.label AS name,
           COUNT(a.id) AS total_records,
           SUM(CASE WHEN ast.name IN ('Present', 'Late', 'Half-day') THEN 1 ELSE 0 END) AS present_records
    FROM standards st
    LEFT JOIN divisions d ON d.standard_id = st.id
    LEFT JOIN attendance a ON a.division_id = d.id AND a.date LIKE ?
    LEFT JOIN attendance_statuses ast ON ast.id = a.status_id
    GROUP BY st.id ORDER BY st.std_number
  `).all(`${month}-%`).map((r) => ({ ...r, pct: r.total_records ? Math.round((r.present_records / r.total_records) * 100) : 0 }))

  const byDivision = db.prepare(`
    SELECT st.label || '-' || d.name AS name,
           COUNT(a.id) AS total_records,
           SUM(CASE WHEN ast.name IN ('Present', 'Late', 'Half-day') THEN 1 ELSE 0 END) AS present_records
    FROM divisions d JOIN standards st ON st.id = d.standard_id
    LEFT JOIN attendance a ON a.division_id = d.id AND a.date LIKE ?
    LEFT JOIN attendance_statuses ast ON ast.id = a.status_id
    GROUP BY d.id ORDER BY st.std_number, d.name
  `).all(`${month}-%`).map((r) => ({ ...r, pct: r.total_records ? Math.round((r.present_records / r.total_records) * 100) : 0 }))

  const monthlyTrend = db.prepare(`
    SELECT substr(a.date, 1, 7) AS period,
           COUNT(*) AS total_records,
           SUM(CASE WHEN ast.name IN ('Present', 'Late', 'Half-day') THEN 1 ELSE 0 END) AS present_records
    FROM attendance a JOIN attendance_statuses ast ON ast.id = a.status_id
    GROUP BY substr(a.date, 1, 7) ORDER BY period DESC LIMIT 12
  `).all().map((r) => ({ ...r, pct: r.total_records ? Math.round((r.present_records / r.total_records) * 100) : 0 }))

  const divisions = db.prepare(`
    SELECT d.id, st.label || '-' || d.name AS label
    FROM divisions d JOIN standards st ON st.id = d.standard_id
    ORDER BY st.std_number, d.name
  `).all()

  return res.json({ month, by_standard: byStandard, by_division: byDivision, monthly_trend: monthlyTrend, divisions })
})

// Student Leave Management
router.get('/leaves', async (_req, res) => {
  const rows = isPgConfigured()
    ? await pgAll(`
        SELECT l.*, s.full_name AS student_name, s.reg_no,
               rev.full_name AS reviewed_by_name
        FROM student_leaves l
        JOIN students s ON s.id = l.student_id
        LEFT JOIN users rev ON rev.id = l.reviewed_by
        ORDER BY l.id DESC
      `).catch(() => [])
    : db.prepare(`
        SELECT l.*, s.full_name AS student_name, s.reg_no,
               rev.full_name AS reviewed_by_name
        FROM student_leaves l
        JOIN students s ON s.id = l.student_id
        LEFT JOIN users rev ON rev.id = l.reviewed_by
        ORDER BY l.id DESC
      `).all()
  return res.json({ leaves: rows })
})

router.post('/leaves', async (req, res) => {
  const sid = Number(req.body?.student_id)
  const leaveDate = String(req.body?.leave_date || '').trim()
  const endDate = String(req.body?.end_date || leaveDate).trim()
  const reason = String(req.body?.reason || '').trim().slice(0, 300)
  const attachmentFileId = req.body?.attachment_file_id ? Number(req.body.attachment_file_id) : null
  const attachmentName = String(req.body?.attachment_name || '').trim().slice(0, 160)
  if (!Number.isInteger(sid) || !/^\d{4}-\d{2}-\d{2}$/.test(leaveDate) || !reason) {
    return res.status(400).json({ error: 'Student, date, and reason required.' })
  }
  const safeEnd = /^\d{4}-\d{2}-\d{2}$/.test(endDate) && endDate >= leaveDate ? endDate : leaveDate
  if (isPgConfigured()) {
    const r = await pgGet(
      `INSERT INTO student_leaves (student_id, leave_date, end_date, reason, status, requested_by, attachment_file_id)
       VALUES ($1, $2, $3, $4, 'Pending', $5, $6) RETURNING id`,
      [sid, leaveDate, safeEnd, reason, req.user.id, attachmentFileId]
    )
    logAudit(req.user.id, 'STUDENT_LEAVE_REQUEST', 'student_leaves', r?.id, `${leaveDate}: ${reason}`)
    return res.status(201).json({ ok: true, id: Number(r?.id) })
  }
  const r = db.prepare(`
    INSERT INTO student_leaves (student_id, leave_date, end_date, reason, status, requested_by, attachment_file_id, attachment_name)
    VALUES (?, ?, ?, ?, 'Pending', ?, ?, ?)
  `).run(sid, leaveDate, safeEnd, reason, req.user.id, attachmentFileId, attachmentName)
  logAudit(req.user.id, 'STUDENT_LEAVE_REQUEST', 'student_leaves', r.lastInsertRowid, `${leaveDate}: ${reason}`)
  return res.status(201).json({ ok: true, id: Number(r.lastInsertRowid) })
})

router.patch('/leaves/:id', requireModulePermission('Attendance', 'approve'), async (req, res) => {
  const id = Number(req.params.id)
  const status = String(req.body?.status || '')
  const reviewNote = String(req.body?.review_note || '').trim().slice(0, 200)
  if (!['Approved', 'Rejected'].includes(status)) return res.status(400).json({ error: 'Invalid status.' })

  if (isPgConfigured()) {
    const leave = await pgGet('SELECT * FROM student_leaves WHERE id = $1', [id])
    if (!leave) return res.status(404).json({ error: 'Leave request not found.' })
    await pgQuery('UPDATE student_leaves SET status = $1, reviewed_by = $2, review_note = $3 WHERE id = $4', [status, req.user.id, reviewNote, id])
    let syncedDates = 0
    if (status === 'Approved') {
      const leaveStatusId = (await pgGet("SELECT id FROM attendance_statuses WHERE name = 'Approved Leave'").catch(() => null))?.id
      const enrollment = await pgGet("SELECT division_id FROM student_enrollments WHERE student_id = $1 AND status = 'Active' LIMIT 1", [leave.student_id]).catch(() => null)
      if (leaveStatusId && enrollment) {
        for (const d of getDateRange(String(leave.leave_date).slice(0, 10), String(leave.end_date || leave.leave_date).slice(0, 10))) {
          await pgQuery(`
            INSERT INTO attendance (student_id, division_id, date, status_id, remarks, is_submitted, submitted_at, marked_by)
            VALUES ($1, $2, $3, $4, $5, TRUE, NOW(), $6)
            ON CONFLICT(student_id, date) DO UPDATE SET status_id = EXCLUDED.status_id, remarks = EXCLUDED.remarks, marked_by = EXCLUDED.marked_by
          `, [leave.student_id, enrollment.division_id, d, leaveStatusId, `Approved Leave: ${leave.reason}`, req.user.id]).catch(() => {})
          syncedDates += 1
        }
      }
    }
    const parents = await pgAll('SELECT parent_user_id FROM parent_students WHERE student_id = $1', [leave.student_id]).catch(() => [])
    const stuName = (await pgGet('SELECT full_name FROM students WHERE id = $1', [leave.student_id]).catch(() => null))?.full_name || 'Student'
    for (const p of parents) {
      await pgQuery(`INSERT INTO platform_notifications (event_id, recipient_user_id, notif_type, title, body) VALUES (NULL, $1, $2, $3, $4)`, [p.parent_user_id, `LEAVE_${status.toUpperCase()}`, `Leave ${status} — ${stuName}`, `Leave request for ${stuName} was ${status.toLowerCase()}.${reviewNote ? ` Note: ${reviewNote}` : ''}`]).catch(() => {})
    }
    logAudit(req.user.id, 'STUDENT_LEAVE_REVIEW', 'student_leaves', id, `${status} synced=${syncedDates}`)
    return res.json({ ok: true, status, synced_dates: syncedDates })
  }

  const leave = db.prepare('SELECT * FROM student_leaves WHERE id = ?').get(id)
  if (!leave) return res.status(404).json({ error: 'Leave request not found.' })

  db.prepare('UPDATE student_leaves SET status = ?, reviewed_by = ?, review_note = ? WHERE id = ?')
    .run(status, req.user.id, reviewNote, id)

  // Reflect Approved Leave directly into attendance (skipping holidays) so it is NOT counted as ordinary absence!
  let syncedDates = 0
  if (status === 'Approved') {
    const leaveStatusId = db.prepare("SELECT id FROM attendance_statuses WHERE name = 'Approved Leave'").get()?.id
    const enrollment = db.prepare("SELECT division_id FROM student_enrollments WHERE student_id = ? AND status = 'Active' LIMIT 1").get(leave.student_id)
    if (leaveStatusId && enrollment) {
      const upsert = db.prepare(`
        INSERT INTO attendance (student_id, division_id, date, status_id, remarks, is_submitted, submitted_at, marked_by)
        VALUES (?, ?, ?, ?, ?, 1, datetime('now'), ?)
        ON CONFLICT(student_id, date) DO UPDATE SET
          status_id = excluded.status_id,
          remarks = excluded.remarks,
          marked_by = excluded.marked_by
      `)
      for (const d of getDateRange(leave.leave_date, leave.end_date || leave.leave_date)) {
        if (getHolidayOnDate(d)) continue
        upsert.run(leave.student_id, enrollment.division_id, d, leaveStatusId, `Approved Leave: ${leave.reason}`, req.user.id)
        syncedDates += 1
      }
    }
  }

  // Notify parent(s)
  const parents = db.prepare('SELECT parent_user_id FROM parent_students WHERE student_id = ?').all(leave.student_id)
  const stuName = db.prepare('SELECT full_name FROM students WHERE id = ?').get(leave.student_id)?.full_name || 'Student'
  for (const p of parents) {
    sendParentNotification(
      p.parent_user_id,
      `LEAVE_${status.toUpperCase()}`,
      `Leave ${status} — ${stuName}`,
      `Leave request (${leave.leave_date}${leave.end_date && leave.end_date !== leave.leave_date ? ` to ${leave.end_date}` : ''}) for ${stuName} was ${status.toLowerCase()}.${reviewNote ? ` Note: ${reviewNote}` : ''}`
    )
  }

  logAudit(req.user.id, 'STUDENT_LEAVE_REVIEW', 'student_leaves', id, `${status} synced=${syncedDates}`)
  return res.json({ ok: true, status, synced_dates: syncedDates })
})

// Settings
router.get('/settings', async (_req, res) => {
  if (isPgConfigured()) {
    const rows = await pgAll('SELECT key, value FROM attendance_settings').catch(() => [])
    const settings = {}
    for (const r of rows) settings[r.key] = r.value
    return res.json({ settings })
  }
  return res.json({ settings: getSettingsMap() })
})

router.put('/settings', requireModulePermission('Attendance', 'edit'), async (req, res) => {
  const allowed = new Set([
    'low_attendance_threshold',
    'defaulter_threshold',
    'late_grace_minutes',
    'half_day_hours',
    'working_days',
    'holidays_auto_sync',
    'lock_after_days',
    'allow_teacher_correction_request',
  ])
  const input = req.body?.settings || req.body || {}
  if (isPgConfigured()) {
    for (const [k, v] of Object.entries(input)) {
      if (!allowed.has(k)) continue
      await pgQuery(
        `INSERT INTO attendance_settings (key, value, updated_at) VALUES ($1, $2, NOW()::TEXT)
         ON CONFLICT(key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()::TEXT`,
        [k, String(v).slice(0, 120)]
      )
    }
    logAudit(req.user.id, 'ATTENDANCE_SETTINGS_UPDATE', 'attendance_settings', null, JSON.stringify(input))
    const rows = await pgAll('SELECT key, value FROM attendance_settings').catch(() => [])
    const settings = {}
    for (const r of rows) settings[r.key] = r.value
    return res.json({ ok: true, settings })
  }
  const upsert = db.prepare(`
    INSERT INTO attendance_settings (key, value, updated_at) VALUES (?, ?, datetime('now'))
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')
  `)
  for (const [k, v] of Object.entries(input)) {
    if (!allowed.has(k)) continue
    upsert.run(k, String(v).slice(0, 120))
  }
  logAudit(req.user.id, 'ATTENDANCE_SETTINGS_UPDATE', 'attendance_settings', null, JSON.stringify(input))
  return res.json({ ok: true, settings: getSettingsMap() })
})

export default router
