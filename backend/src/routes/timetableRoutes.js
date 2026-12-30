import { Router } from 'express'
import { db } from '../db.js'
import { isPgConfigured, pgAll, pgGet, pgRun } from '../pgDb.js'
import { logAudit, requireAuth, requireRole } from '../auth.js'

const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

export function initTimetableModule() {
  if (isPgConfigured()) return
  const ttCols = db.prepare('PRAGMA table_info(timetables)').all().map((c) => c.name)
  if (ttCols.length > 0 && !ttCols.includes('academic_year_id')) {
    db.exec('ALTER TABLE timetables ADD COLUMN academic_year_id INTEGER;')
  }
  if (ttCols.length > 0 && !ttCols.includes('semester_id')) {
    db.exec('ALTER TABLE timetables ADD COLUMN semester_id INTEGER;')
  }

  db.exec(`
    CREATE TABLE IF NOT EXISTS semesters (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      academic_year_id INTEGER,
      name TEXT NOT NULL,
      start_date TEXT NOT NULL DEFAULT '',
      end_date TEXT NOT NULL DEFAULT '',
      is_active INTEGER NOT NULL DEFAULT 1,
      UNIQUE(academic_year_id, name)
    );
  `)

  const semCount = db.prepare('SELECT COUNT(*) AS c FROM semesters').get().c
  if (semCount === 0) {
    const activeAy = db.prepare('SELECT id FROM academic_years WHERE is_active = 1 LIMIT 1').get()
    const ayId = activeAy?.id || null
    const insSem = db.prepare('INSERT OR IGNORE INTO semesters (academic_year_id, name, start_date, end_date, is_active) VALUES (?, ?, ?, ?, ?)')
    const s1 = insSem.run(ayId, 'Semester 1', '2026-06-15', '2026-10-31', 1)
    insSem.run(ayId, 'Semester 2', '2026-11-01', '2027-04-30', 1)
    if (s1.lastInsertRowid) {
      db.prepare('UPDATE timetables SET semester_id = ? WHERE semester_id IS NULL').run(s1.lastInsertRowid)
    }
  }
  const perCols = db.prepare('PRAGMA table_info(timetable_periods)').all().map((c) => c.name)
  if (perCols.length > 0 && !perCols.includes('slot_type')) {
    db.exec("ALTER TABLE timetable_periods ADD COLUMN slot_type TEXT NOT NULL DEFAULT 'Class Period';")
    db.exec("UPDATE timetable_periods SET slot_type = 'Short Break' WHERE is_break = 1 AND label LIKE '%Short%';")
    db.exec("UPDATE timetable_periods SET slot_type = 'Lunch Break' WHERE is_break = 1 AND label LIKE '%Lunch%';")
  }
  if (perCols.length > 0 && !perCols.includes('schedule_profile')) {
    db.exec("ALTER TABLE timetable_periods ADD COLUMN schedule_profile TEXT NOT NULL DEFAULT 'Regular';")
  }

  db.exec(`
    CREATE TABLE IF NOT EXISTS timetable_periods (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      period_no INTEGER NOT NULL,
      label TEXT NOT NULL,
      start_time TEXT NOT NULL,
      end_time TEXT NOT NULL,
      is_break INTEGER NOT NULL DEFAULT 0,
      slot_type TEXT NOT NULL DEFAULT 'Class Period',
      schedule_profile TEXT NOT NULL DEFAULT 'Regular',
      UNIQUE(period_no, label)
    );

    CREATE TABLE IF NOT EXISTS timetable_substitutions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      timetable_id INTEGER NOT NULL,
      sub_date TEXT NOT NULL,
      original_teacher_id INTEGER,
      substitute_teacher_id INTEGER NOT NULL,
      reason TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'Assigned',
      created_by INTEGER,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (timetable_id) REFERENCES timetables(id) ON DELETE CASCADE,
      FOREIGN KEY (substitute_teacher_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS timetable_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS root_teacher_profile (
      user_id INTEGER PRIMARY KEY,
      teacher_role_enabled INTEGER NOT NULL DEFAULT 0,
      availability_status TEXT NOT NULL DEFAULT 'Available',
      specialization TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );
  `)

  const pCount = db.prepare('SELECT COUNT(*) AS c FROM timetable_periods').get().c
  if (pCount === 0) {
    const ins = db.prepare('INSERT OR IGNORE INTO timetable_periods (period_no, label, start_time, end_time, is_break) VALUES (?, ?, ?, ?, ?)')
    ins.run(1, 'Period 1', '09:00', '09:45', 0)
    ins.run(2, 'Period 2', '09:45', '10:30', 0)
    ins.run(3, 'Short Break', '10:30', '10:45', 1)
    ins.run(4, 'Period 3', '10:45', '11:30', 0)
    ins.run(5, 'Period 4', '11:30', '12:15', 0)
    ins.run(6, 'Lunch Break', '12:15', '12:50', 1)
    ins.run(7, 'Period 5', '12:50', '13:35', 0)
    ins.run(8, 'Period 6', '13:35', '14:20', 0)
  }

  const insSet = db.prepare('INSERT OR IGNORE INTO timetable_settings (key, value) VALUES (?, ?)')
  insSet.run('school_start_time', '09:00')
  insSet.run('school_end_time', '14:20')
  insSet.run('period_duration_minutes', '45')
  insSet.run('working_days', 'Monday,Tuesday,Wednesday,Thursday,Friday,Saturday')
  insSet.run('notify_minutes_before', '5')
  insSet.run('prevent_clashes', 'true')
  insSet.run('max_weekly_periods_per_teacher', '30')
  insSet.run('periods_per_day', '6')
  insSet.run('saturday_enabled', 'true')
  insSet.run('saturday_end_time', '12:30')
}

function getAllSlots(semesterId = null) {
  const params = []
  let where = ''
  if (semesterId && Number.isInteger(Number(semesterId))) {
    where = 'WHERE t.semester_id = ?'
    params.push(Number(semesterId))
  }
  return db.prepare(`
    SELECT t.id, t.division_id, t.subject_id, t.teacher_user_id, t.room_id, t.semester_id,
           COALESCE(sem.name, 'All') AS semester_name,
           t.day_of_week, t.start_time, t.end_time,
           st.id AS standard_id, st.std_number, st.label AS standard_label,
           d.name AS division_name,
           st.label || '-' || d.name AS class_label,
           sub.name AS subject_name, sub.code AS subject_code,
           u.full_name AS teacher_name,
           COALESCE(r.name, '—') AS room_name
    FROM timetables t
    JOIN divisions d ON d.id = t.division_id
    JOIN standards st ON st.id = d.standard_id
    JOIN subjects sub ON sub.id = t.subject_id
    JOIN users u ON u.id = t.teacher_user_id
    LEFT JOIN rooms r ON r.id = t.room_id
    LEFT JOIN semesters sem ON sem.id = t.semester_id
    ${where}
    ORDER BY
      CASE t.day_of_week
        WHEN 'Monday' THEN 1 WHEN 'Tuesday' THEN 2 WHEN 'Wednesday' THEN 3
        WHEN 'Thursday' THEN 4 WHEN 'Friday' THEN 5 WHEN 'Saturday' THEN 6 ELSE 7
      END,
      t.start_time, class_label
  `).all(...params)
}

async function getAllSlotsPg(semesterId = null) {
  const params = []
  let where = ''
  if (semesterId && Number.isInteger(Number(semesterId))) {
    where = 'WHERE t.semester_id = $1'
    params.push(Number(semesterId))
  }
  return pgAll(`
    SELECT t.id, t.division_id, t.subject_id, t.teacher_user_id, t.room_id, t.semester_id,
           COALESCE(sem.name, 'All') AS semester_name,
           t.day_of_week, t.start_time, t.end_time,
           st.id AS standard_id, st.std_number, st.label AS standard_label,
           d.name AS division_name,
           st.label || '-' || d.name AS class_label,
           sub.name AS subject_name, sub.code AS subject_code,
           u.full_name AS teacher_name,
           COALESCE(r.name, '—') AS room_name
    FROM timetables t
    JOIN divisions d ON d.id = t.division_id
    JOIN standards st ON st.id = d.standard_id
    JOIN subjects sub ON sub.id = t.subject_id
    JOIN users u ON u.id = t.teacher_user_id
    LEFT JOIN rooms r ON r.id = t.room_id
    LEFT JOIN semesters sem ON sem.id = t.semester_id
    ${where}
    ORDER BY
      CASE t.day_of_week
        WHEN 'Monday' THEN 1 WHEN 'Tuesday' THEN 2 WHEN 'Wednesday' THEN 3
        WHEN 'Thursday' THEN 4 WHEN 'Friday' THEN 5 WHEN 'Saturday' THEN 6 ELSE 7
      END,
      t.start_time, class_label
  `, params).catch(() => [])
}

const router = Router()
router.use(requireAuth)

// Overview KPIs + full timetable slots + live conflict & availability diagnostics
router.get('/overview', async (req, res) => {
  const semesterId = req.query.semester_id ? Number(req.query.semester_id) : null
  let slots, totalTeachers, totalDivisions, allDivisions, allTeachers, substitutionsCount, periodsCount, notificationsSent
  if (isPgConfigured()) {
    slots = await getAllSlotsPg(semesterId)
    totalTeachers = Number((await pgGet(`SELECT COUNT(*) AS c FROM users u JOIN roles r ON r.id = u.role_id WHERE r.name = 'Teacher' AND u.is_active = TRUE`).catch(() => null))?.c || 0)
    totalDivisions = Number((await pgGet('SELECT COUNT(*) AS c FROM divisions').catch(() => null))?.c || 0)
    allDivisions = await pgAll(`SELECT d.id, st.label || '-' || d.name AS class_label FROM divisions d JOIN standards st ON st.id = d.standard_id ORDER BY st.std_number, d.name`).catch(() => [])
    allTeachers = await pgAll(`SELECT u.id, u.full_name, u.email FROM users u JOIN roles r ON r.id = u.role_id WHERE r.name = 'Teacher' AND u.is_active = TRUE ORDER BY u.full_name`).catch(() => [])
    substitutionsCount = Number((await pgGet('SELECT COUNT(*) AS c FROM timetable_substitutions').catch(() => null))?.c || 0)
    periodsCount = Number((await pgGet('SELECT COUNT(*) AS c FROM timetable_periods WHERE is_break = 0').catch(() => null))?.c || 0)
    notificationsSent = Number((await pgGet('SELECT COUNT(*) AS c FROM teacher_notifications').catch(() => null))?.c || 0)
  } else {
    slots = getAllSlots(semesterId)
    totalTeachers = db.prepare(`
      SELECT COUNT(*) AS c FROM users u JOIN roles r ON r.id = u.role_id
      WHERE r.name = 'Teacher' AND u.is_active = 1
    `).get().c
    totalDivisions = db.prepare('SELECT COUNT(*) AS c FROM divisions').get().c
    allDivisions = db.prepare(`
      SELECT d.id, st.label || '-' || d.name AS class_label
      FROM divisions d JOIN standards st ON st.id = d.standard_id
      ORDER BY st.std_number, d.name
    `).all()
    allTeachers = db.prepare(`
      SELECT u.id, u.full_name, u.email
      FROM users u JOIN roles r ON r.id = u.role_id
      WHERE r.name = 'Teacher' AND u.is_active = 1
      ORDER BY u.full_name
    `).all()
    substitutionsCount = db.prepare('SELECT COUNT(*) AS c FROM timetable_substitutions').get().c
    periodsCount = db.prepare('SELECT COUNT(*) AS c FROM timetable_periods WHERE is_break = 0').get().c
    notificationsSent = db.prepare('SELECT COUNT(*) AS c FROM teacher_notifications').get().c
  }

  const teachersScheduled = new Set(slots.map((s) => s.teacher_user_id)).size
  const scheduledDivIds = new Set(slots.map((s) => s.division_id))
  const classesScheduled = scheduledDivIds.size
  const subjectsCovered = new Set(slots.map((s) => s.subject_id)).size
  const roomsUsed = new Set(slots.filter((s) => s.room_id).map((s) => s.room_id)).size

  const completedPct = totalDivisions > 0 ? Math.round((classesScheduled / totalDivisions) * 100) : 0

  // Detect live scheduling conflicts (same teacher OR same room overlapping on same day)
  const conflicts = []
  for (let i = 0; i < slots.length; i++) {
    for (let j = i + 1; j < slots.length; j++) {
      const a = slots[i]
      const b = slots[j]
      if (a.day_of_week !== b.day_of_week) continue
      const overlaps = !(a.end_time <= b.start_time || a.start_time >= b.end_time)
      if (!overlaps) continue
      if (a.teacher_user_id === b.teacher_user_id) {
        conflicts.push({
          type: 'Teacher Clash',
          day: a.day_of_week,
          detail: `${a.teacher_name} double-booked: ${a.class_label} (${a.start_time}–${a.end_time}) & ${b.class_label} (${b.start_time}–${b.end_time})`,
          slot_a_id: a.id,
          slot_b_id: b.id,
        })
      } else if (a.room_id && a.room_id === b.room_id) {
        conflicts.push({
          type: 'Room Clash',
          day: a.day_of_week,
          detail: `${a.room_name} double-booked: ${a.class_label} (${a.start_time}–${a.end_time}) & ${b.class_label} (${b.start_time}–${b.end_time})`,
          slot_a_id: a.id,
          slot_b_id: b.id,
        })
      }
    }
  }

  // Today's timetable
  const todayName = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][new Date().getDay()]
  const todaySlots = slots.filter((s) => s.day_of_week === todayName)

  // Teacher availability summary
  const teacherAvailability = allTeachers.map((t) => {
    const tSlots = slots.filter((s) => s.teacher_user_id === t.id)
    const todayBusy = todaySlots.filter((s) => s.teacher_user_id === t.id)
    return {
      id: t.id,
      full_name: t.full_name,
      weekly_periods: tSlots.length,
      today_periods: todayBusy.length,
      status: todayBusy.length === 0 ? 'Free Today' : `${todayBusy.length} class(es) today`,
    }
  })

  // Unassigned classes/divisions (no slots scheduled yet)
  const unassignedDivisions = allDivisions.filter((d) => !scheduledDivIds.has(d.id))

  return res.json({
    kpis: {
      total_teachers: totalTeachers,
      total_divisions: totalDivisions,
      timetable_completed_pct: completedPct,
      scheduling_conflicts: conflicts.length,
      total_slots: slots.length,
      teachers_scheduled: teachersScheduled,
      classes_scheduled: classesScheduled,
      subjects_covered: subjectsCovered,
      rooms_used: roomsUsed,
      substitutions_count: substitutionsCount,
      periods_count: periodsCount,
      notifications_sent: notificationsSent,
    },
    today_name: todayName,
    today_slots: todaySlots,
    conflicts,
    teacher_availability: teacherAvailability,
    unassigned_divisions: unassignedDivisions,
    slots,
    my_slots: slots.filter((s) => s.teacher_user_id === req.user.id),
    days: DAYS,
  })
})

// Metadata dropdowns
router.get('/meta', async (_req, res) => {
  if (isPgConfigured()) {
    const academicYears = await pgAll('SELECT id, name, is_active FROM academic_years ORDER BY start_date DESC').catch(() => [])
    const semesters = await pgAll('SELECT id, academic_year_id, name, start_date, end_date FROM semesters ORDER BY id').catch(() => [])
    const standards = await pgAll('SELECT id, std_number, label FROM standards ORDER BY std_number').catch(() => [])
    const divisions = await pgAll(`
      SELECT d.id, d.standard_id, st.label || '-' || d.name AS label, st.std_number, d.name AS division_name
      FROM divisions d JOIN standards st ON st.id = d.standard_id
      ORDER BY st.std_number, d.name
    `).catch(() => [])
    const subjects = await pgAll('SELECT id, code, name FROM subjects ORDER BY name').catch(() => [])
    const teachers = await pgAll(`
      SELECT u.id, u.full_name, u.email
      FROM users u JOIN roles r ON r.id = u.role_id
      WHERE r.name IN ('Teacher', 'Admin') AND u.is_active = TRUE
      ORDER BY u.full_name
    `).catch(() => [])
    const rooms = await pgAll('SELECT id, name, capacity FROM rooms ORDER BY name').catch(() => [])
    const periods = await pgAll('SELECT * FROM timetable_periods ORDER BY period_no, start_time').catch(() => [])
    const rows = await pgAll('SELECT key, value FROM timetable_settings').catch(() => [])
    const settings = {}
    for (const r of rows) settings[r.key] = r.value
    return res.json({ academic_years: academicYears, semesters, standards, divisions, subjects, teachers, rooms, periods, settings, days: DAYS })
  }
  const academicYears = db.prepare('SELECT id, name, is_active FROM academic_years ORDER BY start_date DESC').all()
  const semesters = db.prepare('SELECT id, academic_year_id, name, start_date, end_date, is_active FROM semesters ORDER BY id').all()
  const standards = db.prepare('SELECT id, std_number, label FROM standards ORDER BY std_number').all()
  const divisions = db.prepare(`
    SELECT d.id, d.standard_id, st.label || '-' || d.name AS label, st.std_number, d.name AS division_name
    FROM divisions d JOIN standards st ON st.id = d.standard_id
    ORDER BY st.std_number, d.name
  `).all()
  const subjects = db.prepare('SELECT id, code, name FROM subjects ORDER BY name').all()
  const teachers = db.prepare(`
    SELECT u.id, u.full_name, u.email
    FROM users u JOIN roles r ON r.id = u.role_id
    WHERE r.name IN ('Teacher', 'Admin') AND u.is_active = 1
    ORDER BY u.full_name
  `).all()
  const rooms = db.prepare('SELECT id, name, capacity FROM rooms ORDER BY name').all()
  const periods = db.prepare('SELECT * FROM timetable_periods ORDER BY period_no, start_time').all()
  const rows = db.prepare('SELECT key, value FROM timetable_settings').all()
  const settings = {}
  for (const r of rows) settings[r.key] = r.value
  return res.json({ academic_years: academicYears, semesters, standards, divisions, subjects, teachers, rooms, periods, settings, days: DAYS })
})

// Add / Increase Divisions for any Standard (auto-picks next letter C, D, E... if name is blank!)
router.post('/divisions', requireRole('Admin'), async (req, res) => {
  const standardId = Number(req.body?.standard_id)
  if (!Number.isInteger(standardId)) return res.status(400).json({ error: 'Valid standard_id is required.' })
  if (isPgConfigured()) {
    const std = await pgGet('SELECT id, label FROM standards WHERE id = $1', [standardId])
    if (!std) return res.status(404).json({ error: 'Standard not found.' })
    const existing = (await pgAll('SELECT name FROM divisions WHERE standard_id = $1 ORDER BY name', [standardId])).map((d) => String(d.name).toUpperCase())
    let name = String(req.body?.name || '').trim().toUpperCase().slice(0, 12)
    if (!name) {
      for (let code = 65; code <= 90; code++) {
        const letter = String.fromCharCode(code)
        if (!existing.includes(letter)) { name = letter; break }
      }
      if (!name) name = `D${existing.length + 1}`
    }
    if (existing.includes(name)) return res.status(409).json({ error: `Division ${name} already exists for ${std.label}.` })
    const r = await pgGet('INSERT INTO divisions (standard_id, name) VALUES ($1, $2) RETURNING id', [standardId, name])
    logAudit(req.user.id, 'DIVISION_CREATE', 'divisions', r?.id, `${std.label}-${name}`)
    const divisions = await pgAll(`
      SELECT d.id, d.standard_id, st.label || '-' || d.name AS label, st.std_number, d.name AS division_name
      FROM divisions d JOIN standards st ON st.id = d.standard_id ORDER BY st.std_number, d.name
    `)
    return res.status(201).json({ ok: true, id: Number(r?.id), name, label: `${std.label}-${name}`, divisions })
  }
  const std = db.prepare('SELECT id, label FROM standards WHERE id = ?').get(standardId)
  if (!std) return res.status(404).json({ error: 'Standard not found.' })

  const existing = db.prepare('SELECT name FROM divisions WHERE standard_id = ? ORDER BY name').all(standardId).map((d) => d.name.toUpperCase())
  let name = String(req.body?.name || '').trim().toUpperCase().slice(0, 12)
  if (!name) {
    // Auto-pick the next available letter (A, B, C, D, E...)
    for (let code = 65; code <= 90; code++) {
      const letter = String.fromCharCode(code)
      if (!existing.includes(letter)) { name = letter; break }
    }
    if (!name) name = `D${existing.length + 1}`
  }
  if (existing.includes(name)) {
    return res.status(409).json({ error: `Division ${name} already exists for ${std.label}.` })
  }

  const r = db.prepare('INSERT INTO divisions (standard_id, name) VALUES (?, ?)').run(standardId, name)
  logAudit(req.user.id, 'DIVISION_CREATE', 'divisions', r.lastInsertRowid, `${std.label}-${name}`)
  const divisions = db.prepare(`
    SELECT d.id, d.standard_id, st.label || '-' || d.name AS label, st.std_number, d.name AS division_name
    FROM divisions d JOIN standards st ON st.id = d.standard_id
    ORDER BY st.std_number, d.name
  `).all()
  return res.status(201).json({ ok: true, id: Number(r.lastInsertRowid), name, label: `${std.label}-${name}`, divisions })
})

router.delete('/divisions/:id', requireRole('Admin'), async (req, res) => {
  const id = Number(req.params.id)
  if (isPgConfigured()) {
    const enrolled = Number((await pgGet('SELECT COUNT(*) AS c FROM student_enrollments WHERE division_id = $1', [id]))?.c || 0)
    const slotted = Number((await pgGet('SELECT COUNT(*) AS c FROM timetables WHERE division_id = $1', [id]))?.c || 0)
    if (enrolled > 0 || slotted > 0) {
      return res.status(409).json({ error: `Cannot delete division: ${enrolled} student(s) and ${slotted} timetable slot(s) linked.` })
    }
    await pgRun('DELETE FROM divisions WHERE id = $1', [id])
    logAudit(req.user.id, 'DIVISION_DELETE', 'divisions', id, '')
    const divisions = await pgAll(`
      SELECT d.id, d.standard_id, st.label || '-' || d.name AS label, st.std_number, d.name AS division_name
      FROM divisions d JOIN standards st ON st.id = d.standard_id ORDER BY st.std_number, d.name
    `)
    return res.json({ ok: true, divisions })
  }
  const enrolled = db.prepare('SELECT COUNT(*) AS c FROM student_enrollments WHERE division_id = ?').get(id).c
  const slotted = db.prepare('SELECT COUNT(*) AS c FROM timetables WHERE division_id = ?').get(id).c
  if (enrolled > 0 || slotted > 0) {
    return res.status(409).json({ error: `Cannot delete division: ${enrolled} student(s) and ${slotted} timetable slot(s) linked.` })
  }
  db.prepare('DELETE FROM divisions WHERE id = ?').run(id)
  logAudit(req.user.id, 'DIVISION_DELETE', 'divisions', id, '')
  const divisions = db.prepare(`
    SELECT d.id, d.standard_id, st.label || '-' || d.name AS label, st.std_number, d.name AS division_name
    FROM divisions d JOIN standards st ON st.id = d.standard_id
    ORDER BY st.std_number, d.name
  `).all()
  return res.json({ ok: true, divisions })
})

// Semesters management (Root Admin & Admin/Sub Admin)
router.get('/semesters', async (req, res) => {
  const ayId = req.query.academic_year_id ? Number(req.query.academic_year_id) : null
  const rows = isPgConfigured()
    ? (ayId
        ? await pgAll('SELECT s.*, ay.name AS academic_year_name FROM semesters s LEFT JOIN academic_years ay ON ay.id = s.academic_year_id WHERE s.academic_year_id = $1 ORDER BY s.start_date, s.id', [ayId]).catch(() => [])
        : await pgAll('SELECT s.*, ay.name AS academic_year_name FROM semesters s LEFT JOIN academic_years ay ON ay.id = s.academic_year_id ORDER BY s.start_date, s.id').catch(() => []))
    : (ayId
        ? db.prepare('SELECT s.*, ay.name AS academic_year_name FROM semesters s LEFT JOIN academic_years ay ON ay.id = s.academic_year_id WHERE s.academic_year_id = ? ORDER BY s.start_date, s.id').all(ayId)
        : db.prepare('SELECT s.*, ay.name AS academic_year_name FROM semesters s LEFT JOIN academic_years ay ON ay.id = s.academic_year_id ORDER BY s.start_date, s.id').all())
  return res.json({ semesters: rows })
})

// Create a new Academic Year (Root Admin only)
router.post('/academic-years', requireRole('Admin'), async (req, res) => {
  if (isPgConfigured()) {
    if (!req.user?.is_root_admin) {
      return res.status(403).json({ error: 'Only the Root Admin can create academic years.' })
    }
    const name = String(req.body?.name || '').trim().slice(0, 30)
    const startDate = String(req.body?.start_date || '').trim()
    const endDate = String(req.body?.end_date || '').trim()
    if (!name || !/^\d{4}-\d{2}-\d{2}$/.test(startDate) || !/^\d{4}-\d{2}-\d{2}$/.test(endDate) || endDate <= startDate) {
      return res.status(400).json({ error: 'Valid name, start_date, and end_date (after start) required.' })
    }
    const dup = await pgGet('SELECT id FROM academic_years WHERE LOWER(name) = LOWER($1)', [name])
    if (dup) return res.status(409).json({ error: 'An academic year with this name already exists.' })
    const r = await pgGet('INSERT INTO academic_years (name, start_date, end_date, is_active) VALUES ($1, $2, $3, 0) RETURNING id', [name, startDate, endDate])
    logAudit(req.user.id, 'ACADEMIC_YEAR_CREATE', 'academic_years', r?.id, `${name} (${startDate} to ${endDate})`)
    const academicYears = await pgAll('SELECT * FROM academic_years ORDER BY start_date DESC')
    return res.status(201).json({ ok: true, id: Number(r?.id), academic_years: academicYears })
  }
  const isRoot = db.prepare('SELECT is_root_admin FROM users WHERE id = ?').get(req.user.id)?.is_root_admin === 1
  if (!isRoot) {
    return res.status(403).json({ error: 'Only the Root Admin can create academic years.' })
  }
  const name = String(req.body?.name || '').trim().slice(0, 30)
  const startDate = String(req.body?.start_date || '').trim()
  const endDate = String(req.body?.end_date || '').trim()
  if (!name || !/^\d{4}-\d{2}-\d{2}$/.test(startDate) || !/^\d{4}-\d{2}-\d{2}$/.test(endDate) || endDate <= startDate) {
    return res.status(400).json({ error: 'Valid name, start_date, and end_date (after start) required.' })
  }
  if (db.prepare('SELECT id FROM academic_years WHERE LOWER(name) = LOWER(?)').get(name)) {
    return res.status(409).json({ error: 'An academic year with this name already exists.' })
  }
  const r = db.prepare('INSERT INTO academic_years (name, start_date, end_date, is_active) VALUES (?, ?, ?, 0)')
    .run(name, startDate, endDate)
  logAudit(req.user.id, 'ACADEMIC_YEAR_CREATE', 'academic_years', r.lastInsertRowid, `${name} (${startDate} to ${endDate})`)
  return res.status(201).json({
    ok: true,
    id: Number(r.lastInsertRowid),
    academic_years: db.prepare('SELECT * FROM academic_years ORDER BY start_date DESC').all(),
  })
})

// Divide an Academic Year into N Semesters / Terms automatically (Root Admin only)
router.post('/academic-years/:id/divide-semesters', requireRole('Admin'), async (req, res) => {
  if (isPgConfigured()) {
    if (!req.user?.is_root_admin) {
      return res.status(403).json({ error: 'Only the Root Admin can divide an academic year into semesters.' })
    }
    const ayId = Number(req.params.id)
    const ay = await pgGet('SELECT * FROM academic_years WHERE id = $1', [ayId])
    if (!ay) return res.status(404).json({ error: 'Academic year not found.' })
    const count = Math.min(6, Math.max(2, Number(req.body?.count || 2)))
    const labelPrefix = String(req.body?.label_prefix || 'Semester').trim().slice(0, 20) || 'Semester'
    const startMs = new Date(`${String(ay.start_date).slice(0, 10)}T00:00:00Z`).getTime()
    const endMs = new Date(`${String(ay.end_date).slice(0, 10)}T00:00:00Z`).getTime()
    const totalDays = Math.max(count, Math.floor((endMs - startMs) / 86400000) + 1)
    const chunkDays = Math.floor(totalDays / count)
    await pgRun('DELETE FROM semesters WHERE academic_year_id = $1', [ayId])
    const created = []
    for (let i = 0; i < count; i++) {
      const sDate = new Date(startMs + i * chunkDays * 86400000)
      const eDate = i === count - 1 ? new Date(endMs) : new Date(startMs + ((i + 1) * chunkDays - 1) * 86400000)
      const sStr = sDate.toISOString().slice(0, 10)
      const eStr = eDate.toISOString().slice(0, 10)
      const semName = `${labelPrefix} ${i + 1}`
      const r = await pgGet('INSERT INTO semesters (academic_year_id, name, start_date, end_date, is_active) VALUES ($1, $2, $3, $4, 1) RETURNING id', [ayId, semName, sStr, eStr])
      created.push({ id: Number(r?.id), name: semName, start_date: sStr, end_date: eStr })
    }
    logAudit(req.user.id, 'ACADEMIC_YEAR_DIVIDED', 'semesters', ayId, `Divided ${ay.name} into ${count} ${labelPrefix}(s)`)
    return res.status(201).json({ ok: true, academic_year: ay.name, semesters: created })
  }
  const isRoot = db.prepare('SELECT is_root_admin FROM users WHERE id = ?').get(req.user.id)?.is_root_admin === 1
  if (!isRoot) {
    return res.status(403).json({ error: 'Only the Root Admin can divide an academic year into semesters.' })
  }
  const ayId = Number(req.params.id)
  const ay = db.prepare('SELECT * FROM academic_years WHERE id = ?').get(ayId)
  if (!ay) return res.status(404).json({ error: 'Academic year not found.' })

  const count = Math.min(6, Math.max(2, Number(req.body?.count || 2)))
  const labelPrefix = String(req.body?.label_prefix || 'Semester').trim().slice(0, 20) || 'Semester'

  const startMs = new Date(`${ay.start_date}T00:00:00Z`).getTime()
  const endMs = new Date(`${ay.end_date}T00:00:00Z`).getTime()
  const totalDays = Math.max(count, Math.floor((endMs - startMs) / 86400000) + 1)
  const chunkDays = Math.floor(totalDays / count)

  db.prepare('DELETE FROM semesters WHERE academic_year_id = ?').run(ayId)
  const ins = db.prepare('INSERT INTO semesters (academic_year_id, name, start_date, end_date, is_active) VALUES (?, ?, ?, ?, 1)')
  const created = []
  for (let i = 0; i < count; i++) {
    const sDate = new Date(startMs + i * chunkDays * 86400000)
    const eDate = i === count - 1
      ? new Date(endMs)
      : new Date(startMs + ((i + 1) * chunkDays - 1) * 86400000)
    const sStr = sDate.toISOString().slice(0, 10)
    const eStr = eDate.toISOString().slice(0, 10)
    const semName = `${labelPrefix} ${i + 1}`
    const r = ins.run(ayId, semName, sStr, eStr)
    created.push({ id: Number(r.lastInsertRowid), name: semName, start_date: sStr, end_date: eStr })
  }

  logAudit(req.user.id, 'ACADEMIC_YEAR_DIVIDED', 'semesters', ayId, `Divided ${ay.name} into ${count} ${labelPrefix}(s)`)
  return res.status(201).json({
    ok: true,
    academic_year: ay.name,
    semesters: created,
  })
})

// Built-in Calendar Month View (maps every date -> academic year, semester, holidays, substitutions & active classes!)
router.get('/calendar/month', async (req, res) => {
  const now = new Date()
  const year = Math.min(2100, Math.max(2000, Number(req.query.year) || now.getFullYear()))
  const month = Math.min(12, Math.max(1, Number(req.query.month) || (now.getMonth() + 1)))
  const divisionId = req.query.division_id ? Number(req.query.division_id) : null
  const teacherId = req.query.teacher_id ? Number(req.query.teacher_id) : null
  const mm = String(month).padStart(2, '0')
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate()

  let academicYears, semesters, events, monthSubs, allSlots
  if (isPgConfigured()) {
    academicYears = await pgAll('SELECT * FROM academic_years ORDER BY start_date').catch(() => [])
    semesters = await pgAll('SELECT * FROM semesters ORDER BY start_date').catch(() => [])
    events = await pgAll('SELECT * FROM school_events WHERE event_date::text LIKE $1 ORDER BY event_date', [`${year}-${mm}-%`]).catch(() => [])
    monthSubs = await pgAll(`
      SELECT s.timetable_id, s.sub_date, rep.full_name AS substitute_teacher_name
      FROM timetable_substitutions s JOIN users rep ON rep.id = s.substitute_teacher_id
      WHERE s.sub_date::text LIKE $1
    `, [`${year}-${mm}-%`]).catch(() => [])
    allSlots = await getAllSlotsPg()
  } else {
    academicYears = db.prepare('SELECT * FROM academic_years ORDER BY start_date').all()
    semesters = db.prepare('SELECT * FROM semesters ORDER BY start_date').all()
    events = db.prepare('SELECT * FROM school_events WHERE event_date LIKE ? ORDER BY event_date').all(`${year}-${mm}-%`)
    monthSubs = db.prepare(`
      SELECT s.timetable_id, s.sub_date, rep.full_name AS substitute_teacher_name
      FROM timetable_substitutions s JOIN users rep ON rep.id = s.substitute_teacher_id
      WHERE s.sub_date LIKE ?
    `).all(`${year}-${mm}-%`)
    allSlots = getAllSlots()
  }

  const dayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
  const calendarDays = []

  for (let d = 1; d <= daysInMonth; d++) {
    const dd = String(d).padStart(2, '0')
    const dateStr = `${year}-${mm}-${dd}`
    const dow = new Date(`${dateStr}T12:00:00Z`).getUTCDay()
    const dayName = dayNames[dow]

    const activeAy = academicYears.find((ay) => String(ay.start_date).slice(0, 10) <= dateStr && dateStr <= String(ay.end_date).slice(0, 10)) || null
    const activeSem = semesters.find((s) => s.start_date && s.end_date && String(s.start_date).slice(0, 10) <= dateStr && dateStr <= String(s.end_date).slice(0, 10)) || null
    const dayEvents = events.filter((ev) => String(ev.event_date).slice(0, 10) === dateStr)
    const isHoliday = dow === 0 || dayEvents.some((ev) => ev.event_type === 'Holiday' || ev.event_type === 'Vacation')

    let classes = []
    if (!isHoliday) {
      classes = allSlots
        .filter((sl) => {
          if (sl.day_of_week !== dayName) return false
          if (divisionId && Number(sl.division_id) !== divisionId) return false
          if (teacherId && Number(sl.teacher_user_id) !== teacherId) return false
          if (activeSem && sl.semester_id && Number(sl.semester_id) !== Number(activeSem.id)) return false
          return true
        })
        .map((sl) => {
          const sub = monthSubs.find((x) => Number(x.timetable_id) === Number(sl.id) && String(x.sub_date).slice(0, 10) === dateStr)
          return { ...sl, substitute_teacher_name: sub?.substitute_teacher_name || null }
        })
    }

    calendarDays.push({
      date: dateStr,
      day: d,
      weekday: dayName,
      dow,
      academic_year: activeAy?.name || null,
      semester: activeSem ? { id: activeSem.id, name: activeSem.name } : null,
      events: dayEvents,
      is_holiday: isHoliday,
      class_count: classes.length,
      classes,
    })
  }

  return res.json({ year, month, days_in_month: daysInMonth, days: calendarDays })
})

router.post('/semesters', requireRole('Admin'), async (req, res) => {
  const ayId = req.body?.academic_year_id ? Number(req.body.academic_year_id) : null
  const name = String(req.body?.name || '').trim().slice(0, 60)
  const startDate = String(req.body?.start_date || '').trim()
  const endDate = String(req.body?.end_date || '').trim()
  if (name.length < 2) return res.status(400).json({ error: 'Semester name is required.' })
  if (isPgConfigured()) {
    const exists = await pgGet('SELECT id FROM semesters WHERE COALESCE(academic_year_id, 0) = COALESCE($1, 0) AND LOWER(name) = LOWER($2)', [ayId, name])
    if (!exists) {
      await pgRun('INSERT INTO semesters (academic_year_id, name, start_date, end_date, is_active) VALUES ($1, $2, $3, $4, 1)', [ayId, name, startDate, endDate])
    }
    logAudit(req.user.id, 'SEMESTER_CREATE', 'semesters', null, name)
    return res.status(201).json({ semesters: await pgAll('SELECT * FROM semesters ORDER BY id') })
  }
  db.prepare('INSERT OR IGNORE INTO semesters (academic_year_id, name, start_date, end_date, is_active) VALUES (?, ?, ?, ?, 1)')
    .run(ayId, name, startDate, endDate)
  logAudit(req.user.id, 'SEMESTER_CREATE', 'semesters', null, name)
  return res.status(201).json({ semesters: db.prepare('SELECT * FROM semesters ORDER BY id').all() })
})

// Calendar Holidays & Events (Both Root Admin AND Sub Admin/Admin can manage!)
router.get('/calendar/events', async (req, res) => {
  const month = String(req.query.month || '').trim()
  const rows = isPgConfigured()
    ? (/^\d{4}-\d{2}$/.test(month)
        ? await pgAll('SELECT * FROM school_events WHERE event_date::text LIKE $1 ORDER BY event_date ASC', [`${month}-%`]).catch(() => [])
        : await pgAll('SELECT * FROM school_events ORDER BY event_date ASC').catch(() => []))
    : (/^\d{4}-\d{2}$/.test(month)
        ? db.prepare('SELECT * FROM school_events WHERE event_date LIKE ? ORDER BY event_date ASC').all(`${month}-%`)
        : db.prepare('SELECT * FROM school_events ORDER BY event_date ASC').all())
  return res.json({ events: rows })
})

router.post('/calendar/events', requireRole('Admin'), async (req, res) => {
  const title = String(req.body?.title || '').trim().slice(0, 100)
  const eventType = String(req.body?.event_type || 'Holiday').trim().slice(0, 30)
  const eventDate = String(req.body?.event_date || '').trim()
  const description = String(req.body?.description || '').trim().slice(0, 300)
  if (title.length < 2 || !/^\d{4}-\d{2}-\d{2}$/.test(eventDate)) {
    return res.status(400).json({ error: 'Valid title and date (YYYY-MM-DD) are required.' })
  }
  if (isPgConfigured()) {
    const r = await pgGet(
      'INSERT INTO school_events (title, event_type, event_date, description) VALUES ($1, $2, $3, $4) RETURNING id',
      [title, eventType, eventDate, description]
    )
    logAudit(req.user.id, 'CALENDAR_EVENT_ADD', 'school_events', r?.id, `${eventType}: ${title} (${eventDate})`)
    return res.status(201).json({ ok: true, id: r?.id, events: await pgAll('SELECT * FROM school_events ORDER BY event_date ASC') })
  }
  const r = db.prepare(`
    INSERT INTO school_events (title, event_type, event_date, description)
    VALUES (?, ?, ?, ?)
  `).run(title, eventType, eventDate, description)
  logAudit(req.user.id, 'CALENDAR_EVENT_ADD', 'school_events', r.lastInsertRowid, `${eventType}: ${title} (${eventDate})`)
  return res.status(201).json({ ok: true, id: r.lastInsertRowid, events: db.prepare('SELECT * FROM school_events ORDER BY event_date ASC').all() })
})

router.delete('/calendar/events/:id', requireRole('Admin'), async (req, res) => {
  const id = Number(req.params.id)
  if (isPgConfigured()) {
    await pgRun('DELETE FROM school_events WHERE id = $1', [id])
    logAudit(req.user.id, 'CALENDAR_EVENT_DELETE', 'school_events', id, '')
    return res.json({ ok: true, events: await pgAll('SELECT * FROM school_events ORDER BY event_date ASC') })
  }
  db.prepare('DELETE FROM school_events WHERE id = ?').run(id)
  logAudit(req.user.id, 'CALENDAR_EVENT_DELETE', 'school_events', id, '')
  return res.json({ ok: true, events: db.prepare('SELECT * FROM school_events ORDER BY event_date ASC').all() })
})

// Create timetable slot with ALL 6 automatic conflict, availability & workload checks
router.post('/slots', requireRole('Admin'), async (req, res) => {
  const academicYearId = req.body?.academic_year_id ? Number(req.body.academic_year_id) : null
  const semesterId = req.body?.semester_id ? Number(req.body.semester_id) : null
  const divisionId = Number(req.body?.division_id)
  const subjectId = Number(req.body?.subject_id)
  const teacherId = Number(req.body?.teacher_user_id)
  const roomId = req.body?.room_id ? Number(req.body.room_id) : null
  const day = String(req.body?.day_of_week || '')
  const startTime = String(req.body?.start_time || '')
  const endTime = String(req.body?.end_time || '')

  if (!Number.isInteger(divisionId) || !Number.isInteger(subjectId) || !Number.isInteger(teacherId) || !DAYS.includes(day) || !/^\d{2}:\d{2}$/.test(startTime) || !/^\d{2}:\d{2}$/.test(endTime)) {
    return res.status(400).json({ error: 'Valid class, subject, teacher, day, start time, and end time are required.' })
  }
  if (endTime <= startTime) {
    return res.status(400).json({ error: 'End time must be after start time.' })
  }

  const issues = []
  if (isPgConfigured()) {
    const teacherClash = await pgGet(`
      SELECT t.start_time, t.end_time, st.label || '-' || d.name AS class_label
      FROM timetables t
      JOIN divisions d ON d.id = t.division_id JOIN standards st ON st.id = d.standard_id
      WHERE t.teacher_user_id = $1 AND t.day_of_week = $2 AND NOT (t.end_time <= $3 OR t.start_time >= $4)
    `, [teacherId, day, startTime, endTime])
    if (teacherClash) {
      issues.push(`Teacher clash: already teaching ${teacherClash.class_label} (${teacherClash.start_time}–${teacherClash.end_time}) on ${day}.`)
    }
    const classClash = await pgGet(`
      SELECT t.start_time, t.end_time, sub.name AS subject_name
      FROM timetables t JOIN subjects sub ON sub.id = t.subject_id
      WHERE t.division_id = $1 AND t.day_of_week = $2 AND NOT (t.end_time <= $3 OR t.start_time >= $4)
    `, [divisionId, day, startTime, endTime])
    if (classClash) {
      issues.push(`Class clash: already occupied by ${classClash.subject_name} (${classClash.start_time}–${classClash.end_time}) on ${day}.`)
    }
    if (roomId) {
      const roomClash = await pgGet(`
        SELECT t.start_time, t.end_time, st.label || '-' || d.name AS class_label
        FROM timetables t
        JOIN divisions d ON d.id = t.division_id JOIN standards st ON st.id = d.standard_id
        WHERE t.room_id = $1 AND t.day_of_week = $2 AND NOT (t.end_time <= $3 OR t.start_time >= $4)
      `, [roomId, day, startTime, endTime])
      if (roomClash) {
        issues.push(`Classroom clash: room already used by ${roomClash.class_label} (${roomClash.start_time}–${roomClash.end_time}) on ${day}.`)
      }
    }
    const avail = await pgGet('SELECT availability_status FROM root_teacher_profile WHERE user_id = $1', [teacherId]).catch(() => null)
    if (avail && ['On Leave', 'Busy'].includes(avail.availability_status)) {
      issues.push(`Teacher unavailable: marked as "${avail.availability_status}".`)
    }
    const maxLoad = Number((await pgGet("SELECT value FROM timetable_settings WHERE key = 'max_weekly_periods_per_teacher'").catch(() => null))?.value || 30)
    const currentLoad = Number((await pgGet('SELECT COUNT(*) AS c FROM timetables WHERE teacher_user_id = $1', [teacherId]))?.c || 0)
    if (currentLoad >= maxLoad) {
      issues.push(`Workload limit exceeded: teacher already has ${currentLoad}/${maxLoad} weekly periods.`)
    }
    if (issues.length > 0) {
      logAudit(req.user.id, 'TIMETABLE_CONFLICT_ALERT', 'timetables', null, `${day} ${startTime}-${endTime}: ${issues.join(' | ')}`)
      return res.status(409).json({ error: issues.join(' | '), issues })
    }
    const r = await pgGet(`
      INSERT INTO timetables (academic_year_id, semester_id, division_id, subject_id, teacher_user_id, room_id, day_of_week, start_time, end_time)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id
    `, [academicYearId, semesterId, divisionId, subjectId, teacherId, roomId, day, startTime, endTime])
    logAudit(req.user.id, 'TIMETABLE_SLOT_CREATE', 'timetables', r?.id, `${day} ${startTime}-${endTime}`)
    return res.status(201).json({ ok: true, id: r?.id, checks_passed: 6 })
  }

  // Check 1 & 6: Teacher already assigned / overlapping period
  const teacherClash = db.prepare(`
    SELECT t.start_time, t.end_time, st.label || '-' || d.name AS class_label
    FROM timetables t
    JOIN divisions d ON d.id = t.division_id JOIN standards st ON st.id = d.standard_id
    WHERE t.teacher_user_id = ? AND t.day_of_week = ? AND NOT (t.end_time <= ? OR t.start_time >= ?)
  `).get(teacherId, day, startTime, endTime)
  if (teacherClash) {
    issues.push(`Teacher clash: already teaching ${teacherClash.class_label} (${teacherClash.start_time}–${teacherClash.end_time}) on ${day}.`)
  }

  // Check 2 & 6: Class/Division already occupied by another subject
  const classClash = db.prepare(`
    SELECT t.start_time, t.end_time, sub.name AS subject_name
    FROM timetables t JOIN subjects sub ON sub.id = t.subject_id
    WHERE t.division_id = ? AND t.day_of_week = ? AND NOT (t.end_time <= ? OR t.start_time >= ?)
  `).get(divisionId, day, startTime, endTime)
  if (classClash) {
    issues.push(`Class clash: already occupied by ${classClash.subject_name} (${classClash.start_time}–${classClash.end_time}) on ${day}.`)
  }

  // Check 3: Classroom availability
  if (roomId) {
    const roomClash = db.prepare(`
      SELECT t.start_time, t.end_time, st.label || '-' || d.name AS class_label
      FROM timetables t
      JOIN divisions d ON d.id = t.division_id JOIN standards st ON st.id = d.standard_id
      WHERE t.room_id = ? AND t.day_of_week = ? AND NOT (t.end_time <= ? OR t.start_time >= ?)
    `).get(roomId, day, startTime, endTime)
    if (roomClash) {
      issues.push(`Classroom clash: room already used by ${roomClash.class_label} (${roomClash.start_time}–${roomClash.end_time}) on ${day}.`)
    }
  }

  // Check 4: Teacher availability status
  const avail = db.prepare('SELECT availability_status FROM root_teacher_profile WHERE user_id = ?').get(teacherId)
  if (avail && ['On Leave', 'Busy'].includes(avail.availability_status)) {
    issues.push(`Teacher unavailable: marked as "${avail.availability_status}".`)
  }

  // Check 5: Teacher max weekly workload
  const maxLoad = Number(db.prepare("SELECT value FROM timetable_settings WHERE key = 'max_weekly_periods_per_teacher'").get()?.value || 30)
  const currentLoad = db.prepare('SELECT COUNT(*) AS c FROM timetables WHERE teacher_user_id = ?').get(teacherId).c
  if (currentLoad >= maxLoad) {
    issues.push(`Workload limit exceeded: teacher already has ${currentLoad}/${maxLoad} weekly periods.`)
  }

  if (issues.length > 0) {
    // Alert Root Admin about scheduling conflicts in audit log
    logAudit(req.user.id, 'TIMETABLE_CONFLICT_ALERT', 'timetables', null, `${day} ${startTime}-${endTime}: ${issues.join(' | ')}`)
    return res.status(409).json({
      error: issues.join(' | '),
      issues,
    })
  }

  const r = db.prepare(`
    INSERT INTO timetables (academic_year_id, semester_id, division_id, subject_id, teacher_user_id, room_id, day_of_week, start_time, end_time)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(academicYearId, semesterId, divisionId, subjectId, teacherId, roomId, day, startTime, endTime)

  logAudit(req.user.id, 'TIMETABLE_SLOT_CREATE', 'timetables', r.lastInsertRowid, `${day} ${startTime}-${endTime}`)
  return res.status(201).json({ ok: true, id: r.lastInsertRowid, checks_passed: 6 })
})

router.delete('/slots/:id', requireRole('Admin'), async (req, res) => {
  const id = Number(req.params.id)
  if (isPgConfigured()) {
    await pgRun('DELETE FROM timetables WHERE id = $1', [id])
  } else {
    db.prepare('DELETE FROM timetables WHERE id = ?').run(id)
  }
  logAudit(req.user.id, 'TIMETABLE_SLOT_DELETE', 'timetables', id, '')
  return res.json({ ok: true })
})

// Edit an existing timetable slot (with teacher & room clash detection)
router.put('/slots/:id', requireRole('Admin'), async (req, res) => {
  const id = Number(req.params.id)
  if (isPgConfigured()) {
    const existing = await pgGet('SELECT * FROM timetables WHERE id = $1', [id])
    if (!existing) return res.status(404).json({ error: 'Timetable slot not found.' })
    const divisionId = req.body?.division_id ? Number(req.body.division_id) : existing.division_id
    const subjectId = req.body?.subject_id ? Number(req.body.subject_id) : existing.subject_id
    const teacherId = req.body?.teacher_user_id ? Number(req.body.teacher_user_id) : existing.teacher_user_id
    const roomId = req.body?.room_id === '' ? null : (req.body?.room_id ? Number(req.body.room_id) : existing.room_id)
    const day = req.body?.day_of_week || existing.day_of_week
    const startTime = req.body?.start_time || existing.start_time
    const endTime = req.body?.end_time || existing.end_time
    if (!DAYS.includes(day) || !/^\d{2}:\d{2}$/.test(startTime) || !/^\d{2}:\d{2}$/.test(endTime) || endTime <= startTime) {
      return res.status(400).json({ error: 'Valid day, start time, and end time required.' })
    }
    const teacherClash = await pgGet(`
      SELECT id FROM timetables WHERE id != $1 AND teacher_user_id = $2 AND day_of_week = $3 AND NOT (end_time <= $4 OR start_time >= $5)
    `, [id, teacherId, day, startTime, endTime])
    if (teacherClash) return res.status(409).json({ error: 'Overlapping period: this teacher already has a class at that time.' })
    if (roomId) {
      const roomClash = await pgGet(`
        SELECT id FROM timetables WHERE id != $1 AND room_id = $2 AND day_of_week = $3 AND NOT (end_time <= $4 OR start_time >= $5)
      `, [id, roomId, day, startTime, endTime])
      if (roomClash) return res.status(409).json({ error: 'Classroom clash: that room is occupied during that time slot.' })
    }
    await pgRun(`
      UPDATE timetables SET division_id = $1, subject_id = $2, teacher_user_id = $3, room_id = $4, day_of_week = $5, start_time = $6, end_time = $7 WHERE id = $8
    `, [divisionId, subjectId, teacherId, roomId, day, startTime, endTime, id])
    const slotInfo = await pgGet(`
      SELECT st.label || '-' || d.name AS class_label, sub.name AS subject_name
      FROM divisions d JOIN standards st ON st.id = d.standard_id JOIN subjects sub ON sub.id = $1 WHERE d.id = $2
    `, [subjectId, divisionId]).catch(() => null)
    await pgRun(`
      INSERT INTO teacher_notifications (teacher_user_id, timetable_id, title, body, is_read) VALUES ($1, $2, $3, $4, 0)
    `, [teacherId, id, 'Period Changed', `Your ${slotInfo?.subject_name || 'class'} period for ${slotInfo?.class_label || ''} has been updated to ${day} (${startTime}–${endTime}).`]).catch(() => {})
    await pgRun(`
      INSERT INTO notices (title, body, scope, division_id, created_by, is_published) VALUES ($1, $2, 'Division', $3, $4, 1)
    `, [`Timetable Change (${slotInfo?.class_label || 'Class'})`, `${slotInfo?.subject_name || 'Class'} has been updated to ${day} (${startTime}–${endTime}).`, divisionId, req.user.id]).catch(() => {})
    logAudit(req.user.id, 'TIMETABLE_SLOT_UPDATE', 'timetables', id, `${day} ${startTime}-${endTime} notified=teacher+parents`)
    return res.json({ ok: true, id })
  }
  const existing = db.prepare('SELECT * FROM timetables WHERE id = ?').get(id)
  if (!existing) return res.status(404).json({ error: 'Timetable slot not found.' })

  const divisionId = req.body?.division_id ? Number(req.body.division_id) : existing.division_id
  const subjectId = req.body?.subject_id ? Number(req.body.subject_id) : existing.subject_id
  const teacherId = req.body?.teacher_user_id ? Number(req.body.teacher_user_id) : existing.teacher_user_id
  const roomId = req.body?.room_id === '' ? null : (req.body?.room_id ? Number(req.body.room_id) : existing.room_id)
  const day = req.body?.day_of_week || existing.day_of_week
  const startTime = req.body?.start_time || existing.start_time
  const endTime = req.body?.end_time || existing.end_time

  if (!DAYS.includes(day) || !/^\d{2}:\d{2}$/.test(startTime) || !/^\d{2}:\d{2}$/.test(endTime) || endTime <= startTime) {
    return res.status(400).json({ error: 'Valid day, start time, and end time required.' })
  }

  const teacherClash = db.prepare(`
    SELECT id FROM timetables
    WHERE id != ? AND teacher_user_id = ? AND day_of_week = ? AND NOT (end_time <= ? OR start_time >= ?)
  `).get(id, teacherId, day, startTime, endTime)
  if (teacherClash) {
    return res.status(409).json({ error: 'Overlapping period: this teacher already has a class at that time.' })
  }
  if (roomId) {
    const roomClash = db.prepare(`
      SELECT id FROM timetables
      WHERE id != ? AND room_id = ? AND day_of_week = ? AND NOT (end_time <= ? OR start_time >= ?)
    `).get(id, roomId, day, startTime, endTime)
    if (roomClash) {
      return res.status(409).json({ error: 'Classroom clash: that room is occupied during that time slot.' })
    }
  }

  db.prepare(`
    UPDATE timetables
    SET division_id = ?, subject_id = ?, teacher_user_id = ?, room_id = ?, day_of_week = ?, start_time = ?, end_time = ?
    WHERE id = ?
  `).run(divisionId, subjectId, teacherId, roomId, day, startTime, endTime, id)

  // Notify affected teacher about changed period
  const slotInfo = db.prepare(`
    SELECT st.label || '-' || d.name AS class_label, sub.name AS subject_name
    FROM divisions d JOIN standards st ON st.id = d.standard_id JOIN subjects sub ON sub.id = ?
    WHERE d.id = ?
  `).get(subjectId, divisionId)
  db.prepare(`
    INSERT INTO teacher_notifications (teacher_user_id, timetable_id, title, body, is_read)
    VALUES (?, ?, ?, ?, 0)
  `).run(
    teacherId,
    id,
    'Period Changed',
    `Your ${slotInfo?.subject_name || 'class'} period for ${slotInfo?.class_label || ''} has been updated to ${day} (${startTime}–${endTime}).`
  )
  // Notify students & parents of that division via division notice
  db.prepare(`
    INSERT INTO notices (title, body, scope, division_id, created_by, is_published)
    VALUES (?, ?, 'Division', ?, ?, 1)
  `).run(
    `Timetable Change (${slotInfo?.class_label || 'Class'})`,
    `${slotInfo?.subject_name || 'Class'} has been updated to ${day} (${startTime}–${endTime}).`,
    divisionId,
    req.user.id
  )

  logAudit(req.user.id, 'TIMETABLE_SLOT_UPDATE', 'timetables', id, `${day} ${startTime}-${endTime} notified=teacher+parents`)
  return res.json({ ok: true, id })
})

// Full Teacher-wise Timetable details (Mon-Sat, free periods, workload, subjects, classes, overlaps)
router.get('/teacher/:id', requireRole('Admin', 'Teacher'), async (req, res) => {
  const teacherId = Number(req.params.id)
  if (!Number.isInteger(teacherId)) return res.status(400).json({ error: 'Invalid teacher id.' })
  if (req.user.role === 'Teacher' && Number(req.user.id) !== teacherId) {
    return res.status(403).json({ error: 'Teachers can only view their own timetable.' })
  }

  let teacher, slots, periods
  if (isPgConfigured()) {
    teacher = await pgGet(
      `SELECT u.id, u.full_name, u.email, u.phone
       FROM users u JOIN roles r ON r.id = u.role_id
       WHERE u.id = $1 AND r.name = 'Teacher'`,
      [teacherId]
    )
    if (!teacher) return res.status(404).json({ error: 'Teacher not found.' })
    slots = await pgAll(
      `SELECT t.*, sub.name AS subject_name, st.label || '-' || d.name AS class_label,
              COALESCE(r.name, '') AS room_name, u.full_name AS teacher_name
       FROM timetables t
       JOIN subjects sub ON sub.id = t.subject_id
       JOIN divisions d ON d.id = t.division_id
       JOIN standards st ON st.id = d.standard_id
       LEFT JOIN rooms r ON r.id = t.room_id
       JOIN users u ON u.id = t.teacher_user_id
       WHERE t.teacher_user_id = $1
       ORDER BY t.day_of_week, t.start_time`,
      [teacherId]
    ).catch(() => [])
    periods = await pgAll('SELECT * FROM timetable_periods WHERE is_break = 0 ORDER BY period_no, start_time').catch(() => [])
  } else {
    teacher = db.prepare(`
      SELECT u.id, u.full_name, u.email, u.phone
      FROM users u JOIN roles r ON r.id = u.role_id
      WHERE u.id = ? AND r.name = 'Teacher'
    `).get(teacherId)
    if (!teacher) return res.status(404).json({ error: 'Teacher not found.' })
    slots = getAllSlots().filter((s) => s.teacher_user_id === teacherId)
    periods = db.prepare('SELECT * FROM timetable_periods WHERE is_break = 0 ORDER BY period_no, start_time').all()
  }

  const toMin = (t) => {
    const [h, m] = String(t || '0:0').split(':').map(Number)
    return (h || 0) * 60 + (m || 0)
  }
  const totalMinutes = slots.reduce((sum, s) => sum + Math.max(0, toMin(s.end_time) - toMin(s.start_time)), 0)
  const totalWeeklyCells = DAYS.length * periods.length
  const freePeriods = Math.max(0, totalWeeklyCells - slots.length)

  const classesSet = new Set(slots.map((s) => s.class_label))
  const subjectMap = new Map()
  for (const s of slots) {
    subjectMap.set(s.subject_name, (subjectMap.get(s.subject_name) || 0) + 1)
  }
  const subjectBreakdown = [...subjectMap.entries()].map(([subject, count]) => ({ subject, count })).sort((a, b) => b.count - a.count)

  // Overlap detection within this teacher's timetable
  const overlaps = []
  for (let i = 0; i < slots.length; i++) {
    for (let j = i + 1; j < slots.length; j++) {
      const a = slots[i]
      const b = slots[j]
      if (a.day_of_week === b.day_of_week && !(a.end_time <= b.start_time || a.start_time >= b.end_time)) {
        overlaps.push({ day: a.day_of_week, a, b })
      }
    }
  }

  return res.json({
    teacher,
    days: DAYS,
    periods,
    slots,
    summary: {
      total_teaching_periods: slots.length,
      free_periods: freePeriods,
      weekly_hours: Math.round((totalMinutes / 60) * 10) / 10,
      assigned_classes: [...classesSet].sort(),
      subject_breakdown: subjectBreakdown,
      overlap_count: overlaps.length,
    },
    overlaps,
  })
})

// Full Class / Division Timetable (with breaks + changed/substituted periods)
router.get('/class/:divisionId', async (req, res) => {
  const divisionId = Number(req.params.divisionId)
  if (!Number.isInteger(divisionId)) return res.status(400).json({ error: 'Invalid division id.' })

  let division, periods, slots, subs
  if (isPgConfigured()) {
    division = await pgGet(
      `SELECT d.id, d.name AS division_name, st.id AS standard_id, st.std_number, st.label AS standard_label,
              st.label || '-' || d.name AS class_label
       FROM divisions d JOIN standards st ON st.id = d.standard_id WHERE d.id = $1`,
      [divisionId]
    )
    if (!division) return res.status(404).json({ error: 'Division not found.' })
    periods = await pgAll('SELECT * FROM timetable_periods ORDER BY period_no, start_time').catch(() => [])
    slots = await pgAll(
      `SELECT t.*, sub.name AS subject_name, st.label || '-' || d.name AS class_label,
              COALESCE(r.name, '') AS room_name, u.full_name AS teacher_name
       FROM timetables t
       JOIN subjects sub ON sub.id = t.subject_id
       JOIN divisions d ON d.id = t.division_id
       JOIN standards st ON st.id = d.standard_id
       LEFT JOIN rooms r ON r.id = t.room_id
       JOIN users u ON u.id = t.teacher_user_id
       WHERE t.division_id = $1 ORDER BY t.day_of_week, t.start_time`,
      [divisionId]
    ).catch(() => [])
    subs = await pgAll(
      `SELECT s.timetable_id, s.sub_date, s.reason, rep.full_name AS substitute_teacher_name
       FROM timetable_substitutions s JOIN users rep ON rep.id = s.substitute_teacher_id
       ORDER BY s.sub_date DESC, s.id DESC`
    ).catch(() => [])
  } else {
    division = db.prepare(`
      SELECT d.id, d.name AS division_name, st.id AS standard_id, st.std_number, st.label AS standard_label,
             st.label || '-' || d.name AS class_label
      FROM divisions d JOIN standards st ON st.id = d.standard_id
      WHERE d.id = ?
    `).get(divisionId)
    if (!division) return res.status(404).json({ error: 'Division not found.' })
    periods = db.prepare('SELECT * FROM timetable_periods ORDER BY period_no, start_time').all()
    slots = getAllSlots().filter((s) => s.division_id === divisionId)
    subs = db.prepare(`
      SELECT s.timetable_id, s.sub_date, s.reason, rep.full_name AS substitute_teacher_name
      FROM timetable_substitutions s
      JOIN users rep ON rep.id = s.substitute_teacher_id
      ORDER BY s.sub_date DESC, s.id DESC
    `).all()
  }
  const subBySlot = new Map()
  for (const sub of subs) {
    if (!subBySlot.has(sub.timetable_id)) subBySlot.set(sub.timetable_id, sub)
  }

  const enrichedSlots = slots.map((s) => ({
    ...s,
    changed_info: subBySlot.get(s.id) || null,
  }))

  return res.json({
    division,
    days: DAYS,
    periods,
    slots: enrichedSlots,
  })
})

// Root Admin Personal Teaching Profile (dual interface under ONE login account!)
router.get('/root-teacher/profile', requireRole('Admin'), async (req, res) => {
  let profile, mySlots
  if (isPgConfigured()) {
    profile = await pgGet('SELECT * FROM root_teacher_profile WHERE user_id = $1', [req.user.id]).catch(() => null)
    if (!profile) {
      await pgRun('INSERT INTO root_teacher_profile (user_id, teacher_role_enabled, availability_status) VALUES ($1, 0, $2) ON CONFLICT (user_id) DO NOTHING', [req.user.id, 'Available']).catch(() => {})
      profile = { user_id: req.user.id, teacher_role_enabled: 0, availability_status: 'Available', specialization: '' }
    }
    mySlots = (await getAllSlotsPg()).filter((s) => Number(s.teacher_user_id) === Number(req.user.id))
  } else {
    profile = db.prepare('SELECT * FROM root_teacher_profile WHERE user_id = ?').get(req.user.id)
    if (!profile) {
      db.prepare('INSERT INTO root_teacher_profile (user_id, teacher_role_enabled, availability_status) VALUES (?, 0, ?)').run(req.user.id, 'Available')
      profile = db.prepare('SELECT * FROM root_teacher_profile WHERE user_id = ?').get(req.user.id)
    }
    mySlots = getAllSlots().filter((s) => s.teacher_user_id === req.user.id)
  }
  const todayName = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][new Date().getDay()]
  const todayClasses = mySlots.filter((s) => s.day_of_week === todayName)
  const rooms = [...new Set(mySlots.map((s) => s.room_name).filter((r) => r && r !== '—'))]

  return res.json({
    profile: {
      ...profile,
      teacher_role_enabled: Number(profile.teacher_role_enabled) === 1,
    },
    today_name: todayName,
    today_classes: todayClasses,
    assigned_rooms: rooms,
  })
})

router.put('/root-teacher/profile', requireRole('Admin'), async (req, res) => {
  const enabled = req.body?.teacher_role_enabled ? 1 : 0
  const allowedAvail = new Set(['Available', 'Busy', 'In Meeting', 'On Leave'])
  const avail = allowedAvail.has(req.body?.availability_status) ? req.body.availability_status : 'Available'
  const spec = String(req.body?.specialization || '').trim().slice(0, 120)

  if (isPgConfigured()) {
    await pgRun(`
      INSERT INTO root_teacher_profile (user_id, teacher_role_enabled, availability_status, specialization, updated_at)
      VALUES ($1, $2, $3, $4, NOW()::TEXT)
      ON CONFLICT(user_id) DO UPDATE SET
        teacher_role_enabled = EXCLUDED.teacher_role_enabled,
        availability_status = EXCLUDED.availability_status,
        specialization = EXCLUDED.specialization,
        updated_at = NOW()::TEXT
    `, [req.user.id, enabled, avail, spec])
  } else {
    db.prepare(`
      INSERT INTO root_teacher_profile (user_id, teacher_role_enabled, availability_status, specialization, updated_at)
      VALUES (?, ?, ?, ?, datetime('now'))
      ON CONFLICT(user_id) DO UPDATE SET
        teacher_role_enabled = excluded.teacher_role_enabled,
        availability_status = excluded.availability_status,
        specialization = excluded.specialization,
        updated_at = datetime('now')
    `).run(req.user.id, enabled, avail, spec)
  }

  logAudit(req.user.id, 'ROOT_TEACHER_PROFILE_UPDATE', 'root_teacher_profile', req.user.id, `enabled=${enabled} avail=${avail}`)
  return res.json({
    ok: true,
    profile: {
      user_id: req.user.id,
      teacher_role_enabled: enabled === 1,
      availability_status: avail,
      specialization: spec,
    },
  })
})

// Notify a specific teacher directly about their timetable (in-app Teacher Bell ONLY)
router.post('/teacher/:id/notify', requireRole('Admin'), async (req, res) => {
  const teacherId = Number(req.params.id)
  const teacher = isPgConfigured()
    ? await pgGet('SELECT id, full_name FROM users WHERE id = $1', [teacherId])
    : db.prepare('SELECT id, full_name FROM users WHERE id = ?').get(teacherId)
  if (!teacher) return res.status(404).json({ error: 'Teacher not found.' })
  const count = isPgConfigured()
    ? Number((await pgGet('SELECT COUNT(*) AS c FROM timetables WHERE teacher_user_id = $1', [teacherId]))?.c || 0)
    : db.prepare('SELECT COUNT(*) AS c FROM timetables WHERE teacher_user_id = ?').get(teacherId).c
  const title = String(req.body?.title || 'Timetable Updated').trim().slice(0, 100)
  const body = String(req.body?.body || `Your teaching timetable has been updated (${count} weekly period(s)). Please review My Teaching Timetable.`).trim().slice(0, 300)

  if (isPgConfigured()) {
    await pgRun(`INSERT INTO teacher_notifications (teacher_user_id, title, body, is_read) VALUES ($1, $2, $3, 0)`, [teacherId, title, body])
  } else {
    db.prepare(`
      INSERT INTO teacher_notifications (teacher_user_id, title, body, is_read)
      VALUES (?, ?, ?, 0)
    `).run(teacherId, title, body)
  }
  logAudit(req.user.id, 'TEACHER_TIMETABLE_NOTIFY', 'teacher_notifications', teacherId, title)
  return res.status(201).json({ ok: true, message: `Notification sent directly to ${teacher.full_name}.` })
})

// Periods & Time Slots
router.get('/periods', async (req, res) => {
  const profile = req.query.profile ? String(req.query.profile) : ''
  const rows = isPgConfigured()
    ? (profile
        ? await pgAll('SELECT * FROM timetable_periods WHERE schedule_profile = $1 ORDER BY period_no, start_time', [profile]).catch(() => [])
        : await pgAll('SELECT * FROM timetable_periods ORDER BY schedule_profile, period_no, start_time').catch(() => []))
    : (profile
        ? db.prepare('SELECT * FROM timetable_periods WHERE schedule_profile = ? ORDER BY period_no, start_time').all(profile)
        : db.prepare('SELECT * FROM timetable_periods ORDER BY schedule_profile, period_no, start_time').all())
  return res.json({ periods: rows })
})

router.post('/periods', requireRole('Admin'), async (req, res) => {
  const periodNo = Number(req.body?.period_no || 1)
  const label = String(req.body?.label || '').trim().slice(0, 60)
  const startTime = String(req.body?.start_time || '')
  const endTime = String(req.body?.end_time || '')
  const slotType = String(req.body?.slot_type || (req.body?.is_break ? 'Short Break' : 'Class Period')).trim().slice(0, 30)
  const scheduleProfile = String(req.body?.schedule_profile || 'Regular').trim().slice(0, 40)
  const isBreak = ['Short Break', 'Lunch Break', 'Assembly'].includes(slotType) || req.body?.is_break ? 1 : 0

  if (!label || !/^\d{2}:\d{2}$/.test(startTime) || !/^\d{2}:\d{2}$/.test(endTime)) {
    return res.status(400).json({ error: 'Label, start time, and end time are required.' })
  }
  if (isPgConfigured()) {
    const exists = await pgGet('SELECT id FROM timetable_periods WHERE period_no = $1 AND label = $2', [periodNo, label])
    if (exists) {
      await pgRun(
        'UPDATE timetable_periods SET start_time = $1, end_time = $2, is_break = $3, slot_type = $4, schedule_profile = $5 WHERE id = $6',
        [startTime, endTime, isBreak, slotType, scheduleProfile, exists.id]
      )
    } else {
      await pgRun(
        'INSERT INTO timetable_periods (period_no, label, start_time, end_time, is_break, slot_type, schedule_profile) VALUES ($1, $2, $3, $4, $5, $6, $7)',
        [periodNo, label, startTime, endTime, isBreak, slotType, scheduleProfile]
      )
    }
    logAudit(req.user.id, 'TIMETABLE_PERIOD_SAVE', 'timetable_periods', null, `${scheduleProfile} | ${label} (${slotType}) ${startTime}-${endTime}`)
    return res.status(201).json({ periods: await pgAll('SELECT * FROM timetable_periods ORDER BY schedule_profile, period_no, start_time') })
  }
  db.prepare(`
    INSERT OR REPLACE INTO timetable_periods (period_no, label, start_time, end_time, is_break, slot_type, schedule_profile)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(periodNo, label, startTime, endTime, isBreak, slotType, scheduleProfile)
  logAudit(req.user.id, 'TIMETABLE_PERIOD_SAVE', 'timetable_periods', null, `${scheduleProfile} | ${label} (${slotType}) ${startTime}-${endTime}`)
  return res.status(201).json({ periods: db.prepare('SELECT * FROM timetable_periods ORDER BY schedule_profile, period_no, start_time').all() })
})

router.delete('/periods/:id', requireRole('Admin'), async (req, res) => {
  if (isPgConfigured()) {
    await pgRun('DELETE FROM timetable_periods WHERE id = $1', [Number(req.params.id)])
    return res.json({ periods: await pgAll('SELECT * FROM timetable_periods ORDER BY period_no, start_time') })
  }
  db.prepare('DELETE FROM timetable_periods WHERE id = ?').run(Number(req.params.id))
  return res.json({ periods: db.prepare('SELECT * FROM timetable_periods ORDER BY period_no, start_time').all() })
})

// Substitution Management — absent teachers + their scheduled periods + available substitutes
router.get('/substitutions/absent-plan', requireRole('Admin', 'Teacher'), async (req, res) => {
  const date = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.date || ''))
    ? String(req.query.date)
    : new Date().toISOString().slice(0, 10)
  const dayName = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][new Date(`${date}T12:00:00Z`).getUTCDay()]

  let absentTeachers, allSlots, allTeachers, existingSubs
  if (isPgConfigured()) {
    absentTeachers = await pgAll(`
      SELECT DISTINCT u.id, u.full_name, u.email,
             COALESCE(sa.status, 'Approved Leave') AS reason_status
      FROM users u
      JOIN roles r ON r.id = u.role_id
      LEFT JOIN staff_attendance sa ON sa.staff_user_id = u.id AND sa.date::text = $1
      LEFT JOIN staff_leaves sl ON sl.staff_user_id = u.id AND sl.leave_date::text = $2 AND sl.status = 'Approved'
      WHERE r.name = 'Teacher'
        AND (sa.status IN ('Absent', 'Approved Leave', 'On Leave') OR sl.id IS NOT NULL)
      ORDER BY u.full_name
    `, [date, date]).catch(() => [])
    allSlots = await getAllSlotsPg()
    allTeachers = await pgAll(`
      SELECT u.id, u.full_name FROM users u JOIN roles r ON r.id = u.role_id
      WHERE r.name IN ('Teacher', 'Admin') AND u.is_active = TRUE ORDER BY u.full_name
    `).catch(() => [])
    existingSubs = await pgAll('SELECT timetable_id, substitute_teacher_id FROM timetable_substitutions WHERE sub_date::text = $1', [date]).catch(() => [])
  } else {
    absentTeachers = db.prepare(`
      SELECT DISTINCT u.id, u.full_name, u.email,
             COALESCE(sa.status, 'Approved Leave') AS reason_status
      FROM users u
      JOIN roles r ON r.id = u.role_id
      LEFT JOIN staff_attendance sa ON sa.staff_user_id = u.id AND sa.date = ?
      LEFT JOIN staff_leaves sl ON sl.staff_user_id = u.id AND sl.leave_date = ? AND sl.status = 'Approved'
      WHERE r.name = 'Teacher'
        AND (sa.status IN ('Absent', 'Approved Leave', 'On Leave') OR sl.id IS NOT NULL)
      ORDER BY u.full_name
    `).all(date, date)
    allSlots = getAllSlots()
    allTeachers = db.prepare(`
      SELECT u.id, u.full_name
      FROM users u JOIN roles r ON r.id = u.role_id
      WHERE r.name IN ('Teacher', 'Admin') AND u.is_active = 1
      ORDER BY u.full_name
    `).all()
    existingSubs = db.prepare('SELECT timetable_id, substitute_teacher_id FROM timetable_substitutions WHERE sub_date = ?').all(date)
  }

  const absentIds = new Set(absentTeachers.map((t) => Number(t.id)))
  const daySlots = allSlots.filter((s) => s.day_of_week === dayName)
  const subBySlot = new Map(existingSubs.map((x) => [Number(x.timetable_id), x.substitute_teacher_id]))

  // Periods of absent teachers + available substitute teachers for each period
  const affectedPeriods = daySlots
    .filter((s) => absentIds.has(Number(s.teacher_user_id)))
    .map((s) => {
      const available = allTeachers.filter((t) => {
        if (Number(t.id) === Number(s.teacher_user_id) || absentIds.has(Number(t.id))) return false
        const busy = daySlots.some(
          (o) => Number(o.teacher_user_id) === Number(t.id) && !(o.end_time <= s.start_time || o.start_time >= s.end_time)
        )
        return !busy
      })
      return {
        ...s,
        assigned_substitute_id: subBySlot.get(Number(s.id)) || null,
        available_substitutes: available,
      }
    })

  return res.json({ date, day_name: dayName, absent_teachers: absentTeachers, affected_periods: affectedPeriods })
})

router.get('/substitutions', async (_req, res) => {
  const rows = isPgConfigured()
    ? await pgAll(`
        SELECT s.*, t.day_of_week, t.start_time, t.end_time,
               st.label || '-' || d.name AS class_label,
               sub.name AS subject_name,
               orig.full_name AS original_teacher_name,
               rep.full_name AS substitute_teacher_name
        FROM timetable_substitutions s
        JOIN timetables t ON t.id = s.timetable_id
        JOIN divisions d ON d.id = t.division_id
        JOIN standards st ON st.id = d.standard_id
        JOIN subjects sub ON sub.id = t.subject_id
        LEFT JOIN users orig ON orig.id = s.original_teacher_id
        JOIN users rep ON rep.id = s.substitute_teacher_id
        ORDER BY s.sub_date DESC, s.id DESC
      `).catch(() => [])
    : db.prepare(`
        SELECT s.*, t.day_of_week, t.start_time, t.end_time,
               st.label || '-' || d.name AS class_label,
               sub.name AS subject_name,
               orig.full_name AS original_teacher_name,
               rep.full_name AS substitute_teacher_name
        FROM timetable_substitutions s
        JOIN timetables t ON t.id = s.timetable_id
        JOIN divisions d ON d.id = t.division_id
        JOIN standards st ON st.id = d.standard_id
        JOIN subjects sub ON sub.id = t.subject_id
        LEFT JOIN users orig ON orig.id = s.original_teacher_id
        JOIN users rep ON rep.id = s.substitute_teacher_id
        ORDER BY s.sub_date DESC, s.id DESC
      `).all()
  return res.json({ substitutions: rows })
})

router.post('/substitutions', requireRole('Admin'), async (req, res) => {
  const timetableId = Number(req.body?.timetable_id)
  const subDate = String(req.body?.sub_date || new Date().toISOString().slice(0, 10))
  const subTeacherId = Number(req.body?.substitute_teacher_id)
  const reason = String(req.body?.reason || '').trim().slice(0, 200)
  if (isPgConfigured()) {
    const slot = await pgGet(`
      SELECT t.id, t.division_id, t.teacher_user_id, t.day_of_week, t.start_time, t.end_time,
             st.label || '-' || d.name AS class_label, sub.name AS subject_name
      FROM timetables t
      JOIN divisions d ON d.id = t.division_id JOIN standards st ON st.id = d.standard_id
      JOIN subjects sub ON sub.id = t.subject_id WHERE t.id = $1
    `, [timetableId])
    if (!slot || !Number.isInteger(subTeacherId) || !/^\d{4}-\d{2}-\d{2}$/.test(subDate)) {
      return res.status(400).json({ error: 'Valid timetable slot, date, and substitute teacher required.' })
    }
    const r = await pgGet(`
      INSERT INTO timetable_substitutions (timetable_id, sub_date, original_teacher_id, substitute_teacher_id, reason, status, created_by)
      VALUES ($1, $2, $3, $4, $5, 'Assigned', $6) RETURNING id
    `, [timetableId, subDate, slot.teacher_user_id, subTeacherId, reason, req.user.id])
    await pgRun(`
      INSERT INTO teacher_notifications (teacher_user_id, timetable_id, title, body, is_read) VALUES ($1, $2, $3, $4, 0)
    `, [subTeacherId, timetableId, `Substitution Assigned (${subDate})`, `Please cover ${slot.subject_name} for ${slot.class_label} (${slot.start_time}–${slot.end_time}).${reason ? ` Reason: ${reason}` : ''}`]).catch(() => {})
    const repTeacher = await pgGet('SELECT full_name FROM users WHERE id = $1', [subTeacherId]).catch(() => null)
    if (slot.teacher_user_id && Number(slot.teacher_user_id) !== subTeacherId) {
      await pgRun(`
        INSERT INTO teacher_notifications (teacher_user_id, timetable_id, title, body, is_read) VALUES ($1, $2, $3, $4, 0)
      `, [slot.teacher_user_id, timetableId, `Class Covered (${subDate})`, `${repTeacher?.full_name || 'Substitute'} will cover your ${slot.subject_name} class (${slot.class_label}, ${slot.start_time}–${slot.end_time}).`]).catch(() => {})
    }
    await pgRun(`
      INSERT INTO notices (title, body, scope, division_id, created_by, is_published) VALUES ($1, $2, 'Division', $3, $4, 1)
    `, [`Timetable Substitution (${subDate})`, `${repTeacher?.full_name || 'Substitute teacher'} will cover ${slot.subject_name} for ${slot.class_label} (${slot.start_time}–${slot.end_time}).`, slot.division_id, req.user.id]).catch(() => {})
    logAudit(req.user.id, 'TIMETABLE_SUBSTITUTION_ASSIGN', 'timetable_substitutions', r?.id, `${subDate} slot=${timetableId} notified=true`)
    return res.status(201).json({ ok: true, id: r?.id, notified: true })
  }
  const slot = db.prepare(`
    SELECT t.id, t.division_id, t.teacher_user_id, t.day_of_week, t.start_time, t.end_time,
           st.label || '-' || d.name AS class_label, sub.name AS subject_name
    FROM timetables t
    JOIN divisions d ON d.id = t.division_id JOIN standards st ON st.id = d.standard_id
    JOIN subjects sub ON sub.id = t.subject_id
    WHERE t.id = ?
  `).get(timetableId)
  if (!slot || !Number.isInteger(subTeacherId) || !/^\d{4}-\d{2}-\d{2}$/.test(subDate)) {
    return res.status(400).json({ error: 'Valid timetable slot, date, and substitute teacher required.' })
  }
  const r = db.prepare(`
    INSERT INTO timetable_substitutions (timetable_id, sub_date, original_teacher_id, substitute_teacher_id, reason, status, created_by)
    VALUES (?, ?, ?, ?, ?, 'Assigned', ?)
  `).run(timetableId, subDate, slot.teacher_user_id, subTeacherId, reason, req.user.id)

  // Notify affected substitute teacher (and original teacher) directly in Teacher Bell!
  db.prepare(`
    INSERT INTO teacher_notifications (teacher_user_id, timetable_id, title, body, is_read)
    VALUES (?, ?, ?, ?, 0)
  `).run(
    subTeacherId,
    timetableId,
    `Substitution Assigned (${subDate})`,
    `Please cover ${slot.subject_name} for ${slot.class_label} (${slot.start_time}–${slot.end_time}).${reason ? ` Reason: ${reason}` : ''}`
  )
  if (slot.teacher_user_id && slot.teacher_user_id !== subTeacherId) {
    const subTeacher = db.prepare('SELECT full_name FROM users WHERE id = ?').get(subTeacherId)
    db.prepare(`
      INSERT INTO teacher_notifications (teacher_user_id, timetable_id, title, body, is_read)
      VALUES (?, ?, ?, ?, 0)
    `).run(
      slot.teacher_user_id,
      timetableId,
      `Class Covered (${subDate})`,
      `${subTeacher?.full_name || 'Substitute'} will cover your ${slot.subject_name} class (${slot.class_label}, ${slot.start_time}–${slot.end_time}).`
    )
  }

  // Also notify students & parents of that division about the substitute change
  const repTeacher = db.prepare('SELECT full_name FROM users WHERE id = ?').get(subTeacherId)
  db.prepare(`
    INSERT INTO notices (title, body, scope, division_id, created_by, is_published)
    VALUES (?, ?, 'Division', ?, ?, 1)
  `).run(
    `Timetable Substitution (${subDate})`,
    `${repTeacher?.full_name || 'Substitute teacher'} will cover ${slot.subject_name} for ${slot.class_label} (${slot.start_time}–${slot.end_time}).`,
    slot.division_id,
    req.user.id
  )

  logAudit(req.user.id, 'TIMETABLE_SUBSTITUTION_ASSIGN', 'timetable_substitutions', r.lastInsertRowid, `${subDate} slot=${timetableId} notified=true`)
  return res.status(201).json({ ok: true, id: r.lastInsertRowid, notified: true })
})

// Publish Timetable: notify ALL scheduled teachers + publish school notice for students/parents
router.post('/publish', requireRole('Admin'), async (req, res) => {
  if (isPgConfigured()) {
    const slots = await getAllSlotsPg()
    const teacherIds = [...new Set(slots.map((s) => s.teacher_user_id))]
    for (const tid of teacherIds) {
      const count = slots.filter((s) => Number(s.teacher_user_id) === Number(tid)).length
      await pgRun(`INSERT INTO teacher_notifications (teacher_user_id, title, body, is_read) VALUES ($1, 'Timetable Published', $2, 0)`, [tid, `The updated school timetable has been published (${count} weekly period(s) assigned to you).`]).catch(() => {})
    }
    await pgRun(`INSERT INTO notices (title, body, scope, created_by, is_published) VALUES ('School Timetable Published', $1, 'School', $2, 1)`, [`The latest school timetable (${slots.length} weekly classes) is now live. Please check your class Timetable.`, req.user.id]).catch(() => {})
    logAudit(req.user.id, 'TIMETABLE_PUBLISHED', 'timetables', null, `notified_teachers=${teacherIds.length}`)
    return res.status(201).json({
      ok: true,
      notified_teachers: teacherIds.length,
      message: `Timetable published! Notified ${teacherIds.length} teacher(s) and posted a notice for students & parents.`,
    })
  }
  const slots = getAllSlots()
  const teacherIds = [...new Set(slots.map((s) => s.teacher_user_id))]
  const insNotif = db.prepare(`
    INSERT INTO teacher_notifications (teacher_user_id, title, body, is_read)
    VALUES (?, 'Timetable Published', ?, 0)
  `)
  for (const tid of teacherIds) {
    const count = slots.filter((s) => s.teacher_user_id === tid).length
    insNotif.run(tid, `The updated school timetable has been published (${count} weekly period(s) assigned to you).`)
  }
  db.prepare(`
    INSERT INTO notices (title, body, scope, created_by, is_published)
    VALUES ('School Timetable Published', ?, 'School', ?, 1)
  `).run(`The latest school timetable (${slots.length} weekly classes) is now live. Please check your class Timetable.`, req.user.id)

  logAudit(req.user.id, 'TIMETABLE_PUBLISHED', 'timetables', null, `notified_teachers=${teacherIds.length}`)
  return res.status(201).json({
    ok: true,
    notified_teachers: teacherIds.length,
    message: `Timetable published! Notified ${teacherIds.length} teacher(s) and posted a notice for students & parents.`,
  })
})

// Timetable Notifications (direct teacher alerts + recent parent/student timetable notices + conflict alerts)
router.get('/notifications', requireRole('Admin', 'Teacher'), async (req, res) => {
  let rows, parentNotices, conflictAlerts
  if (isPgConfigured()) {
    rows = req.user.role === 'Admin'
      ? await pgAll(`SELECT n.*, u.full_name AS teacher_name FROM teacher_notifications n JOIN users u ON u.id = n.teacher_user_id ORDER BY n.id DESC LIMIT 80`).catch(() => [])
      : await pgAll(`SELECT n.*, u.full_name AS teacher_name FROM teacher_notifications n JOIN users u ON u.id = n.teacher_user_id WHERE n.teacher_user_id = $1 ORDER BY n.id DESC LIMIT 50`, [req.user.id]).catch(() => [])
    parentNotices = await pgAll(`SELECT id, title, body, scope, division_id, created_at FROM notices WHERE title LIKE '%Timetable%' OR title LIKE '%Substitution%' ORDER BY id DESC LIMIT 20`).catch(() => [])
    conflictAlerts = await pgAll(`SELECT id, action, details, created_at FROM audit_logs WHERE action = 'TIMETABLE_CONFLICT_ALERT' ORDER BY id DESC LIMIT 20`).catch(() => [])
  } else {
    rows = req.user.role === 'Admin'
      ? db.prepare(`
          SELECT n.*, u.full_name AS teacher_name
          FROM teacher_notifications n JOIN users u ON u.id = n.teacher_user_id
          ORDER BY n.id DESC LIMIT 80
        `).all()
      : db.prepare(`
          SELECT n.*, u.full_name AS teacher_name
          FROM teacher_notifications n JOIN users u ON u.id = n.teacher_user_id
          WHERE n.teacher_user_id = ?
          ORDER BY n.id DESC LIMIT 50
        `).all(req.user.id)

    parentNotices = db.prepare(`
      SELECT id, title, body, scope, division_id, created_at
      FROM notices
      WHERE title LIKE '%Timetable%' OR title LIKE '%Substitution%'
      ORDER BY id DESC LIMIT 20
    `).all()

    conflictAlerts = db.prepare(`
      SELECT id, action, details, created_at
      FROM audit_logs
      WHERE action = 'TIMETABLE_CONFLICT_ALERT'
      ORDER BY id DESC LIMIT 20
    `).all()
  }

  return res.json({ notifications: rows, parent_notices: parentNotices, conflict_alerts: conflictAlerts })
})

// Reports — all 8 live database-driven reports
router.get('/reports', requireRole('Admin', 'Teacher'), async (_req, res) => {
  let slots, periods, maxLoad, teachers, rooms, substitutions, byTeacher, byClass, bySubject, byDay
  if (isPgConfigured()) {
    slots = await getAllSlotsPg()
    periods = await pgAll('SELECT * FROM timetable_periods WHERE is_break = 0 ORDER BY period_no, start_time').catch(() => [])
    maxLoad = Number((await pgGet("SELECT value FROM timetable_settings WHERE key = 'max_weekly_periods_per_teacher'").catch(() => null))?.value || 30)
    teachers = await pgAll(`SELECT u.id, u.full_name, u.email FROM users u JOIN roles r ON r.id = u.role_id WHERE r.name IN ('Teacher', 'Admin') AND u.is_active = TRUE ORDER BY u.full_name`).catch(() => [])
    rooms = await pgAll('SELECT id, name, capacity FROM rooms ORDER BY name').catch(() => [])
    substitutions = await pgAll(`
      SELECT s.sub_date, t.day_of_week, t.start_time, t.end_time,
             st.label || '-' || d.name AS class_label, sub.name AS subject_name,
             orig.full_name AS original_teacher_name, rep.full_name AS substitute_teacher_name,
             s.reason, s.status
      FROM timetable_substitutions s
      JOIN timetables t ON t.id = s.timetable_id
      JOIN divisions d ON d.id = t.division_id JOIN standards st ON st.id = d.standard_id
      JOIN subjects sub ON sub.id = t.subject_id
      LEFT JOIN users orig ON orig.id = s.original_teacher_id
      JOIN users rep ON rep.id = s.substitute_teacher_id
      ORDER BY s.sub_date DESC, s.id DESC
    `).catch(() => [])
    byTeacher = await pgAll(`SELECT u.full_name AS name, COUNT(t.id)::int AS count FROM timetables t JOIN users u ON u.id = t.teacher_user_id GROUP BY u.id, u.full_name ORDER BY count DESC`).catch(() => [])
    byClass = await pgAll(`SELECT st.label || '-' || d.name AS name, COUNT(t.id)::int AS count FROM timetables t JOIN divisions d ON d.id = t.division_id JOIN standards st ON st.id = d.standard_id GROUP BY d.id, st.std_number, st.label, d.name ORDER BY st.std_number, d.name`).catch(() => [])
    bySubject = await pgAll(`SELECT sub.name AS name, COUNT(t.id)::int AS count FROM timetables t JOIN subjects sub ON sub.id = t.subject_id GROUP BY sub.id, sub.name ORDER BY count DESC`).catch(() => [])
    byDay = await pgAll(`SELECT day_of_week AS name, COUNT(*)::int AS count FROM timetables GROUP BY day_of_week`).catch(() => [])
  } else {
    slots = getAllSlots()
    periods = db.prepare('SELECT * FROM timetable_periods WHERE is_break = 0 ORDER BY period_no, start_time').all()
    maxLoad = Number(db.prepare("SELECT value FROM timetable_settings WHERE key = 'max_weekly_periods_per_teacher'").get()?.value || 30)
    teachers = db.prepare(`SELECT u.id, u.full_name, u.email FROM users u JOIN roles r ON r.id = u.role_id WHERE r.name IN ('Teacher', 'Admin') AND u.is_active = 1 ORDER BY u.full_name`).all()
    rooms = db.prepare('SELECT id, name, capacity FROM rooms ORDER BY name').all()
    substitutions = db.prepare(`
      SELECT s.sub_date, t.day_of_week, t.start_time, t.end_time,
             st.label || '-' || d.name AS class_label, sub.name AS subject_name,
             orig.full_name AS original_teacher_name, rep.full_name AS substitute_teacher_name,
             s.reason, s.status
      FROM timetable_substitutions s
      JOIN timetables t ON t.id = s.timetable_id
      JOIN divisions d ON d.id = t.division_id JOIN standards st ON st.id = d.standard_id
      JOIN subjects sub ON sub.id = t.subject_id
      LEFT JOIN users orig ON orig.id = s.original_teacher_id
      JOIN users rep ON rep.id = s.substitute_teacher_id
      ORDER BY s.sub_date DESC, s.id DESC
    `).all()
    byTeacher = db.prepare(`SELECT u.full_name AS name, COUNT(t.id) AS count FROM timetables t JOIN users u ON u.id = t.teacher_user_id GROUP BY u.id ORDER BY count DESC`).all()
    byClass = db.prepare(`SELECT st.label || '-' || d.name AS name, COUNT(t.id) AS count FROM timetables t JOIN divisions d ON d.id = t.division_id JOIN standards st ON st.id = d.standard_id GROUP BY d.id ORDER BY st.std_number, d.name`).all()
    bySubject = db.prepare(`SELECT sub.name AS name, COUNT(t.id) AS count FROM timetables t JOIN subjects sub ON sub.id = t.subject_id GROUP BY sub.id ORDER BY count DESC`).all()
    byDay = db.prepare(`SELECT day_of_week AS name, COUNT(*) AS count FROM timetables GROUP BY day_of_week`).all()
  }
  const totalWeeklyPeriods = DAYS.length * periods.length

  const toMin = (t) => {
    const [h, m] = String(t || '0:0').split(':').map(Number)
    return (h || 0) * 60 + (m || 0)
  }

  // Workload & Free-period reports
  const workload = teachers.map((t) => {
    const tSlots = slots.filter((s) => Number(s.teacher_user_id) === Number(t.id))
    const mins = tSlots.reduce((sum, s) => sum + Math.max(0, toMin(s.end_time) - toMin(s.start_time)), 0)
    return {
      teacher_id: t.id,
      name: t.full_name,
      periods: tSlots.length,
      weekly_hours: Math.round((mins / 60) * 10) / 10,
      free_periods: Math.max(0, totalWeeklyPeriods - tSlots.length),
      max_periods: maxLoad,
      status: tSlots.length > maxLoad ? 'Overloaded' : 'Balanced',
    }
  })

  // Classroom utilisation report
  const roomUtilisation = rooms.map((rm) => {
    const used = slots.filter((s) => Number(s.room_id) === Number(rm.id)).length
    const pct = totalWeeklyPeriods > 0 ? Math.round((used / totalWeeklyPeriods) * 100) : 0
    return {
      room_id: rm.id,
      name: rm.name,
      capacity: rm.capacity,
      periods_used: used,
      total_slots: totalWeeklyPeriods,
      utilisation_pct: pct,
    }
  })

  // Live conflict report
  const conflicts = []
  for (let i = 0; i < slots.length; i++) {
    for (let j = i + 1; j < slots.length; j++) {
      const a = slots[i]
      const b = slots[j]
      if (a.day_of_week !== b.day_of_week) continue
      if (a.end_time <= b.start_time || a.start_time >= b.end_time) continue
      if (Number(a.teacher_user_id) === Number(b.teacher_user_id)) {
        conflicts.push({ type: 'Teacher Clash', day: a.day_of_week, detail: `${a.teacher_name}: ${a.class_label} (${a.start_time}–${a.end_time}) vs ${b.class_label} (${b.start_time}–${b.end_time})` })
      } else if (a.room_id && Number(a.room_id) === Number(b.room_id)) {
        conflicts.push({ type: 'Room Clash', day: a.day_of_week, detail: `${a.room_name}: ${a.class_label} (${a.start_time}–${a.end_time}) vs ${b.class_label} (${b.start_time}–${b.end_time})` })
      }
    }
  }

  return res.json({
    total_weekly_periods: totalWeeklyPeriods,
    by_teacher: byTeacher,
    by_class: byClass,
    by_subject: bySubject,
    by_day: byDay,
    workload,
    room_utilisation: roomUtilisation,
    substitutions,
    conflicts,
  })
})

// Settings
router.get('/settings', async (_req, res) => {
  const rows = isPgConfigured()
    ? await pgAll('SELECT key, value FROM timetable_settings').catch(() => [])
    : db.prepare('SELECT key, value FROM timetable_settings').all()
  const settings = {}
  for (const r of rows) settings[r.key] = r.value
  return res.json({ settings })
})

router.put('/settings', requireRole('Admin'), async (req, res) => {
  const allowed = new Set([
    'school_start_time',
    'school_end_time',
    'period_duration_minutes',
    'working_days',
    'notify_minutes_before',
    'prevent_clashes',
    'max_weekly_periods_per_teacher',
    'periods_per_day',
    'saturday_enabled',
    'saturday_end_time',
  ])
  const input = req.body?.settings || req.body || {}
  if (isPgConfigured()) {
    for (const [k, v] of Object.entries(input)) {
      if (!allowed.has(k)) continue
      await pgRun(`
        INSERT INTO timetable_settings (key, value, updated_at) VALUES ($1, $2, NOW()::TEXT)
        ON CONFLICT(key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()::TEXT
      `, [k, String(v).slice(0, 120)])
    }
    logAudit(req.user.id, 'TIMETABLE_SETTINGS_UPDATE', 'timetable_settings', null, JSON.stringify(input))
    const rows = await pgAll('SELECT key, value FROM timetable_settings').catch(() => [])
    const settings = {}
    for (const r of rows) settings[r.key] = r.value
    return res.json({ ok: true, settings })
  }
  const upsert = db.prepare(`
    INSERT INTO timetable_settings (key, value, updated_at) VALUES (?, ?, datetime('now'))
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')
  `)
  for (const [k, v] of Object.entries(input)) {
    if (!allowed.has(k)) continue
    upsert.run(k, String(v).slice(0, 120))
  }
  logAudit(req.user.id, 'TIMETABLE_SETTINGS_UPDATE', 'timetable_settings', null, JSON.stringify(input))
  const rows = db.prepare('SELECT key, value FROM timetable_settings').all()
  const settings = {}
  for (const r of rows) settings[r.key] = r.value
  return res.json({ ok: true, settings })
})

export default router
