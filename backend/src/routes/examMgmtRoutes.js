import { Router } from 'express'
import { db } from '../db.js'
import { isPgConfigured, pgAll, pgGet, pgQuery } from '../pgDb.js'
import { canAccessStudent, getParentStudentIds, logAudit, requireAuth, requireRole } from '../auth.js'

export function initExamMgmt() {
  if (isPgConfigured()) return
  db.exec(`
    CREATE TABLE IF NOT EXISTS exam_schedules (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      exam_id INTEGER NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
      division_id INTEGER NOT NULL REFERENCES divisions(id),
      subject_id INTEGER NOT NULL REFERENCES subjects(id),
      exam_date TEXT NOT NULL,
      start_time TEXT NOT NULL,
      end_time TEXT NOT NULL,
      room_id INTEGER REFERENCES rooms(id),
      invigilator_user_id INTEGER REFERENCES users(id),
      max_marks REAL NOT NULL DEFAULT 50,
      min_pass_marks REAL NOT NULL DEFAULT 18,
      notes TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `)
}

function getTeacherAssignedPairs(userId) {
  const tt = db
    .prepare('SELECT DISTINCT division_id, subject_id FROM timetables WHERE teacher_user_id = ?')
    .all(userId)
  const ta = db
    .prepare('SELECT DISTINCT division_id, subject_id FROM teacher_assignments WHERE teacher_user_id = ?')
    .all(userId)
  const map = new Map()
  for (const r of [...tt, ...ta]) {
    map.set(`${r.division_id}:${r.subject_id}`, {
      division_id: Number(r.division_id),
      subject_id: Number(r.subject_id),
    })
  }
  return [...map.values()]
}

function teacherCanAccessClassSubject(userId, divisionId, subjectId) {
  const pairs = getTeacherAssignedPairs(userId)
  if (!pairs.length) return false
  return pairs.some((p) => p.division_id === Number(divisionId) && (!subjectId || p.subject_id === Number(subjectId)))
}

function deriveGrade(pct) {
  const row = db
    .prepare('SELECT grade_label FROM grade_scales WHERE ? >= min_pct AND ? <= max_pct ORDER BY min_pct DESC LIMIT 1')
    .get(pct, pct)
  return row?.grade_label || 'N/A'
}

function timesOverlap(aStart, aEnd, bStart, bEnd) {
  return aStart < bEnd && bStart < aEnd
}

const router = Router()
router.use(requireAuth)

router.get('/meta', async (req, res) => {
  if (isPgConfigured()) {
    const academicYears = await pgAll('SELECT * FROM academic_years ORDER BY is_active DESC, start_date DESC').catch(() => [])
    const examTypes = await pgAll('SELECT * FROM exam_types ORDER BY id').catch(() => [])
    const exams = await pgAll(`
      SELECT e.*, et.name AS exam_type_name, ay.name AS academic_year_name
      FROM exams e LEFT JOIN exam_types et ON et.id = e.exam_type_id LEFT JOIN academic_years ay ON ay.id = e.academic_year_id
      ORDER BY e.start_date DESC, e.id DESC
    `).catch(() => [])
    const divisions = await pgAll(`
      SELECT d.id, d.name, d.standard_id, st.std_number, st.label AS standard_label, st.label || '-' || d.name AS class_label
      FROM divisions d JOIN standards st ON st.id = d.standard_id ORDER BY st.std_number, d.name
    `).catch(() => [])
    const subjects = await pgAll('SELECT * FROM subjects ORDER BY name').catch(() => [])
    const rooms = await pgAll('SELECT * FROM rooms ORDER BY name').catch(() => [])
    const teachers = await pgAll(`
      SELECT u.id, u.full_name, u.email FROM users u JOIN roles r ON r.id = u.role_id
      WHERE r.name IN ('Teacher', 'Admin') AND u.is_active = TRUE ORDER BY u.full_name
    `).catch(() => [])
    const gradeScales = await pgAll('SELECT * FROM grade_scales ORDER BY min_pct DESC').catch(() => [])
    return res.json({ academic_years: academicYears, exam_types: examTypes, exams, divisions, subjects, rooms, teachers, grade_scales: gradeScales, assigned_pairs: null })
  }
  const academicYears = db.prepare('SELECT * FROM academic_years ORDER BY is_active DESC, start_date DESC').all()
  const examTypes = db.prepare('SELECT * FROM exam_types ORDER BY id').all()
  const exams = db
    .prepare(`
      SELECT e.*, et.name AS exam_type_name, ay.name AS academic_year_name
      FROM exams e
      JOIN exam_types et ON et.id = e.exam_type_id
      LEFT JOIN academic_years ay ON ay.id = e.academic_year_id
      ORDER BY e.start_date DESC, e.id DESC
    `)
    .all()
  let divisions = db
    .prepare(`
      SELECT d.id, d.name, d.standard_id, st.std_number, st.label AS standard_label,
             st.label || '-' || d.name AS class_label
      FROM divisions d
      JOIN standards st ON st.id = d.standard_id
      ORDER BY st.std_number, d.name
    `)
    .all()
  let subjects = db.prepare('SELECT * FROM subjects ORDER BY name').all()
  const rooms = db.prepare('SELECT * FROM rooms ORDER BY name').all()
  const teachers = db
    .prepare(`
      SELECT u.id, u.full_name, u.email
      FROM users u JOIN roles r ON r.id = u.role_id
      WHERE r.name IN ('Teacher', 'Admin') AND u.is_active = 1
      ORDER BY u.full_name
    `)
    .all()
  const gradeScales = db.prepare('SELECT * FROM grade_scales ORDER BY min_pct DESC').all()

  let assignedPairs = null
  if (req.user.role === 'Teacher') {
    assignedPairs = getTeacherAssignedPairs(req.user.id)
    const allowedDivIds = new Set(assignedPairs.map((p) => p.division_id))
    const allowedSubIds = new Set(assignedPairs.map((p) => p.subject_id))
    divisions = divisions.filter((d) => allowedDivIds.has(d.id))
    subjects = subjects.filter((s) => allowedSubIds.has(s.id))
  }

  return res.json({
    academic_years: academicYears,
    exam_types: examTypes,
    exams,
    divisions,
    subjects,
    rooms,
    teachers,
    grade_scales: gradeScales,
    assigned_pairs: assignedPairs,
  })
})

router.get('/dashboard', (req, res) => {
  const examId = req.query.exam_id ? Number(req.query.exam_id) : null
  const divisionId = req.query.division_id ? Number(req.query.division_id) : null

  const conds = []
  const params = []
  if (examId) { conds.push('m.exam_id = ?'); params.push(examId) }
  if (divisionId) {
    conds.push('se.division_id = ?')
    params.push(divisionId)
  }

  if (req.user.role === 'Teacher') {
    const pairs = getTeacherAssignedPairs(req.user.id)
    const divIds = [...new Set(pairs.map((p) => p.division_id))]
    if (!divIds.length) {
      return res.json({
        kpis: { students_evaluated: 0, entries: 0, avg_pct: 0, pass_rate: 0, highest_pct: 0 },
        by_subject: [],
        by_class: [],
        grade_distribution: [],
      })
    }
    conds.push(`se.division_id IN (${divIds.map(() => '?').join(',')})`)
    params.push(...divIds)
  } else if (req.user.role === 'Parent') {
    const childIds = getParentStudentIds(req.user.id)
    if (!childIds.length) {
      return res.json({
        kpis: { students_evaluated: 0, entries: 0, avg_pct: 0, pass_rate: 0, highest_pct: 0 },
        by_subject: [],
        by_class: [],
        grade_distribution: [],
      })
    }
    conds.push(`m.student_id IN (${childIds.map(() => '?').join(',')})`)
    params.push(...childIds)
  }

  const where = conds.length ? `WHERE ${conds.join(' AND ')}` : ''
  const rows = db
    .prepare(`
      SELECT m.*, sub.name AS subject_name,
             COALESCE(st.label || '-' || d.name, 'Unassigned') AS class_label
      FROM exam_marks m
      JOIN subjects sub ON sub.id = m.subject_id
      LEFT JOIN student_enrollments se ON se.student_id = m.student_id AND se.status = 'Active'
      LEFT JOIN divisions d ON d.id = se.division_id
      LEFT JOIN standards st ON st.id = d.standard_id
      ${where}
    `)
    .all(...params)

  const studentSet = new Set()
  const subMap = new Map()
  const classMap = new Map()
  const gradeMap = new Map()
  let totalPct = 0
  let passCount = 0
  let highestPct = 0

  for (const r of rows) {
    studentSet.add(r.student_id)
    const pct = r.max_marks > 0 ? (r.marks_obtained / r.max_marks) * 100 : 0
    totalPct += pct
    if (pct > highestPct) highestPct = pct
    if (r.marks_obtained >= r.min_pass_marks) passCount += 1

    const g = deriveGrade(pct)
    gradeMap.set(g, (gradeMap.get(g) || 0) + 1)

    if (!subMap.has(r.subject_name)) subMap.set(r.subject_name, { sum: 0, count: 0 })
    const s = subMap.get(r.subject_name)
    s.sum += pct
    s.count += 1

    if (!classMap.has(r.class_label)) classMap.set(r.class_label, { sum: 0, count: 0 })
    const c = classMap.get(r.class_label)
    c.sum += pct
    c.count += 1
  }

  const gradeScales = db.prepare('SELECT grade_label FROM grade_scales ORDER BY min_pct DESC').all()
  const gradeDistribution = gradeScales.map((gs) => ({
    grade: gs.grade_label,
    count: gradeMap.get(gs.grade_label) || 0,
  }))

  return res.json({
    kpis: {
      students_evaluated: studentSet.size,
      entries: rows.length,
      avg_pct: rows.length ? Math.round((totalPct / rows.length) * 10) / 10 : 0,
      pass_rate: rows.length ? Math.round((passCount / rows.length) * 1000) / 10 : 0,
      highest_pct: Math.round(highestPct * 10) / 10,
    },
    by_subject: [...subMap.entries()]
      .map(([subject, v]) => ({ subject, avg_pct: Math.round((v.sum / v.count) * 10) / 10, count: v.count }))
      .sort((a, b) => b.avg_pct - a.avg_pct),
    by_class: [...classMap.entries()]
      .map(([class_label, v]) => ({ class_label, avg_pct: Math.round((v.sum / v.count) * 10) / 10, count: v.count }))
      .sort((a, b) => b.avg_pct - a.avg_pct),
    grade_distribution: gradeDistribution,
  })
})

// Admin-only exam creation & schedule management with clash checks
router.post('/exams', requireRole('Admin'), async (req, res) => {
  const { name, exam_type_id, academic_year_id, start_date } = req.body || {}
  if (!String(name || '').trim() || !exam_type_id || !start_date) {
    return res.status(400).json({ error: 'Exam name, type, and start date are required.' })
  }
  if (isPgConfigured()) {
    const ayId = Number(academic_year_id) || (await pgGet('SELECT id FROM academic_years WHERE is_active = TRUE ORDER BY id DESC LIMIT 1').catch(() => null))?.id || 1
    const r = await pgGet(
      'INSERT INTO exams (academic_year_id, exam_type_id, name, start_date) VALUES ($1, $2, $3, $4) RETURNING id',
      [ayId, Number(exam_type_id), String(name).trim(), String(start_date).trim()]
    )
    logAudit(req.user.id, 'EXAM_CREATE', 'exams', r?.id, String(name).trim())
    return res.status(201).json({ ok: true, id: Number(r?.id) })
  }
  const ayId = Number(academic_year_id) || db.prepare('SELECT id FROM academic_years WHERE is_active = 1 ORDER BY id DESC LIMIT 1').get()?.id || 1
  const r = db
    .prepare('INSERT INTO exams (academic_year_id, exam_type_id, name, start_date) VALUES (?, ?, ?, ?)')
    .run(ayId, Number(exam_type_id), String(name).trim(), String(start_date).trim())
  logAudit(req.user.id, 'EXAM_CREATE', 'exams', r.lastInsertRowid, String(name).trim())
  return res.status(201).json({ ok: true, id: Number(r.lastInsertRowid) })
})

router.delete('/exams/:id', requireRole('Admin'), async (req, res) => {
  const id = Number(req.params.id)
  if (isPgConfigured()) await pgQuery('DELETE FROM exams WHERE id = $1', [id])
  else db.prepare('DELETE FROM exams WHERE id = ?').run(id)
  logAudit(req.user.id, 'EXAM_DELETE', 'exams', id, 'deleted')
  return res.json({ ok: true })
})

router.get('/schedules', async (req, res) => {
  const examId = req.query.exam_id ? Number(req.query.exam_id) : null
  const divisionId = req.query.division_id ? Number(req.query.division_id) : null
  if (isPgConfigured()) {
    const conds = []
    const params = []
    if (examId) { params.push(examId); conds.push(`es.exam_id = $${params.length}`) }
    if (divisionId) { params.push(divisionId); conds.push(`es.division_id = $${params.length}`) }
    const where = conds.length ? `WHERE ${conds.join(' AND ')}` : ''
    const rows = await pgAll(`
      SELECT es.*, e.name AS exam_name, sub.name AS subject_name, st.label || '-' || d.name AS class_label,
             r.name AS room_name, u.full_name AS invigilator_name
      FROM exam_schedules es JOIN exams e ON e.id = es.exam_id JOIN subjects sub ON sub.id = es.subject_id
      JOIN divisions d ON d.id = es.division_id JOIN standards st ON st.id = d.standard_id
      LEFT JOIN rooms r ON r.id = es.room_id LEFT JOIN users u ON u.id = es.invigilator_user_id
      ${where} ORDER BY es.exam_date ASC, es.start_time ASC
    `, params).catch(() => [])
    return res.json({ schedules: rows })
  }
  const conds = []
  const params = []
  if (examId) { conds.push('es.exam_id = ?'); params.push(examId) }
  if (divisionId) { conds.push('es.division_id = ?'); params.push(divisionId) }
  if (req.user.role === 'Parent') {
    const childIds = getParentStudentIds(req.user.id)
    if (!childIds.length) return res.json({ schedules: [] })
    const divs = db
      .prepare(`SELECT DISTINCT division_id FROM student_enrollments WHERE status = 'Active' AND student_id IN (${childIds.map(() => '?').join(',')})`)
      .all(...childIds)
      .map((r) => r.division_id)
    if (!divs.length) return res.json({ schedules: [] })
    conds.push(`es.division_id IN (${divs.map(() => '?').join(',')})`)
    params.push(...divs)
  }
  const where = conds.length ? `WHERE ${conds.join(' AND ')}` : ''
  const rows = db
    .prepare(`
      SELECT es.*, e.name AS exam_name, sub.name AS subject_name,
             st.label || '-' || d.name AS class_label,
             r.name AS room_name, u.full_name AS invigilator_name
      FROM exam_schedules es
      JOIN exams e ON e.id = es.exam_id
      JOIN subjects sub ON sub.id = es.subject_id
      JOIN divisions d ON d.id = es.division_id
      JOIN standards st ON st.id = d.standard_id
      LEFT JOIN rooms r ON r.id = es.room_id
      LEFT JOIN users u ON u.id = es.invigilator_user_id
      ${where}
      ORDER BY es.exam_date ASC, es.start_time ASC
    `)
    .all(...params)
  return res.json({ schedules: rows })
})

router.post('/schedules', requireRole('Admin'), (req, res) => {
  const b = req.body || {}
  const examId = Number(b.exam_id)
  const divId = Number(b.division_id)
  const subId = Number(b.subject_id)
  const examDate = String(b.exam_date || '').trim()
  const startTime = String(b.start_time || '').trim()
  const endTime = String(b.end_time || '').trim()
  const roomId = b.room_id ? Number(b.room_id) : null
  const invigId = b.invigilator_user_id ? Number(b.invigilator_user_id) : null
  if (!examId || !divId || !subId || !/^\d{4}-\d{2}-\d{2}$/.test(examDate) || !startTime || !endTime || startTime >= endTime) {
    return res.status(400).json({ error: 'Valid exam, class, subject, date, and time window are required.' })
  }

  // Room, division & invigilator clash checks
  const sameDay = db
    .prepare(`
      SELECT es.*, st.label || '-' || d.name AS class_label, r.name AS room_name, u.full_name AS invigilator_name
      FROM exam_schedules es
      JOIN divisions d ON d.id = es.division_id
      JOIN standards st ON st.id = d.standard_id
      LEFT JOIN rooms r ON r.id = es.room_id
      LEFT JOIN users u ON u.id = es.invigilator_user_id
      WHERE es.exam_date = ?
    `)
    .all(examDate)

  for (const s of sameDay) {
    if (!timesOverlap(startTime, endTime, s.start_time, s.end_time)) continue
    if (s.division_id === divId) {
      return res.status(409).json({ error: `Class clash: ${s.class_label} already has an exam at ${s.start_time}–${s.end_time}.` })
    }
    if (roomId && s.room_id === roomId) {
      return res.status(409).json({ error: `Room clash: ${s.room_name} is already booked at ${s.start_time}–${s.end_time}.` })
    }
    if (invigId && s.invigilator_user_id === invigId) {
      return res.status(409).json({ error: `Invigilator clash: ${s.invigilator_name} is assigned at ${s.start_time}–${s.end_time}.` })
    }
  }

  const r = db
    .prepare(`
      INSERT INTO exam_schedules (exam_id, division_id, subject_id, exam_date, start_time, end_time, room_id, invigilator_user_id, max_marks, min_pass_marks, notes)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    .run(
      examId, divId, subId, examDate, startTime, endTime, roomId, invigId,
      Number(b.max_marks || 50), Number(b.min_pass_marks || 18), String(b.notes || '').slice(0, 300)
    )
  logAudit(req.user.id, 'EXAM_SCHEDULE_CREATE', 'exam_schedules', r.lastInsertRowid, `exam=${examId} div=${divId} date=${examDate}`)
  return res.status(201).json({ ok: true, id: Number(r.lastInsertRowid) })
})

router.delete('/schedules/:id', requireRole('Admin'), async (req, res) => {
  const id = Number(req.params.id)
  if (isPgConfigured()) await pgQuery('DELETE FROM exam_schedules WHERE id = $1', [id])
  else db.prepare('DELETE FROM exam_schedules WHERE id = ?').run(id)
  logAudit(req.user.id, 'EXAM_SCHEDULE_DELETE', 'exam_schedules', id, 'deleted')
  return res.json({ ok: true })
})

// Marks sheet & bulk entry (strict Teacher class+subject RBAC!)
router.get('/marks/sheet', requireRole('Admin', 'Teacher'), (req, res) => {
  const examId = Number(req.query.exam_id)
  const divisionId = Number(req.query.division_id)
  const subjectId = Number(req.query.subject_id)
  if (!examId || !divisionId || !subjectId) {
    return res.status(400).json({ error: 'exam_id, division_id, and subject_id are required.' })
  }
  if (req.user.role === 'Teacher' && !teacherCanAccessClassSubject(req.user.id, divisionId, subjectId)) {
    return res.status(403).json({ error: 'Forbidden: you are only authorized to enter marks for your assigned classes and subjects.' })
  }

  const students = db
    .prepare(`
      SELECT s.id AS student_id, s.reg_no, s.full_name, se.roll_no,
             m.marks_obtained, m.max_marks, m.min_pass_marks
      FROM student_enrollments se
      JOIN students s ON s.id = se.student_id
      LEFT JOIN exam_marks m ON m.student_id = s.id AND m.exam_id = ? AND m.subject_id = ?
      WHERE se.division_id = ? AND se.status = 'Active'
      ORDER BY se.roll_no NULLS LAST, s.full_name
    `)
    .all(examId, subjectId, divisionId)

  const rows = students.map((r) => {
    const mm = r.max_marks ?? 50
    const mo = r.marks_obtained ?? ''
    const pct = mo !== '' && mm > 0 ? Math.round((mo / mm) * 1000) / 10 : null
    return {
      student_id: r.student_id,
      reg_no: r.reg_no,
      full_name: r.full_name,
      roll_no: r.roll_no,
      marks_obtained: mo,
      max_marks: mm,
      min_pass_marks: r.min_pass_marks ?? 18,
      percentage: pct,
      grade: pct !== null ? deriveGrade(pct) : '—',
    }
  })

  return res.json({ rows })
})

router.post('/marks/bulk', requireRole('Admin', 'Teacher'), (req, res) => {
  const { exam_id, division_id, subject_id, max_marks = 50, min_pass_marks = 18, entries = [] } = req.body || {}
  const examId = Number(exam_id)
  const divId = Number(division_id)
  const subId = Number(subject_id)
  const mm = Number(max_marks)
  const mp = Number(min_pass_marks)
  if (!examId || !divId || !subId || !Number.isFinite(mm) || mm <= 0) {
    return res.status(400).json({ error: 'Valid exam, class, subject, and max marks are required.' })
  }
  if (req.user.role === 'Teacher' && !teacherCanAccessClassSubject(req.user.id, divId, subId)) {
    return res.status(403).json({ error: 'Forbidden: you cannot update marks outside your assigned classes and subjects.' })
  }

  const upsert = db.prepare(`
    INSERT INTO exam_marks (exam_id, student_id, subject_id, marks_obtained, max_marks, min_pass_marks, recorded_by)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(exam_id, student_id, subject_id) DO UPDATE SET
      marks_obtained = excluded.marks_obtained,
      max_marks = excluded.max_marks,
      min_pass_marks = excluded.min_pass_marks,
      recorded_by = excluded.recorded_by
  `)

  let saved = 0
  for (const e of entries) {
    const sid = Number(e.student_id)
    if (e.marks_obtained === '' || e.marks_obtained === null || e.marks_obtained === undefined) continue
    const mo = Number(e.marks_obtained)
    if (!Number.isInteger(sid) || !Number.isFinite(mo) || mo < 0 || mo > mm) continue
    const enr = db.prepare("SELECT 1 FROM student_enrollments WHERE student_id = ? AND division_id = ? AND status = 'Active'").get(sid, divId)
    if (!enr) continue
    upsert.run(examId, sid, subId, mo, mm, mp, req.user.id)
    saved += 1
  }
  logAudit(req.user.id, 'MARKS_BULK_SAVE', 'exam_marks', examId, `div=${divId} sub=${subId} saved=${saved}`)
  return res.json({ ok: true, saved })
})

// Printable Report Card
router.get('/report-card/:studentId/:examId', (req, res) => {
  const sid = Number(req.params.studentId)
  const examId = Number(req.params.examId)
  if (!canAccessStudent(req.user, sid)) {
    return res.status(403).json({ error: 'Forbidden: you do not have access to this student report card.' })
  }
  const student = db
    .prepare(`
      SELECT s.id, s.full_name, s.reg_no, s.dob, se.roll_no,
             st.label || '-' || d.name AS class_label, m.name AS medium_name, ay.name AS academic_year
      FROM students s
      LEFT JOIN student_enrollments se ON se.student_id = s.id AND se.status = 'Active'
      LEFT JOIN divisions d ON d.id = se.division_id
      LEFT JOIN standards st ON st.id = d.standard_id
      LEFT JOIN mediums m ON m.id = s.medium_id
      LEFT JOIN academic_years ay ON ay.id = se.academic_year_id
      WHERE s.id = ?
    `)
    .get(sid)
  const exam = db
    .prepare('SELECT e.*, et.name AS exam_type_name FROM exams e JOIN exam_types et ON et.id = e.exam_type_id WHERE e.id = ?')
    .get(examId)
  if (!student || !exam) return res.status(404).json({ error: 'Student or exam not found.' })

  const subjects = db
    .prepare(`
      SELECT sub.name AS subject_name, sub.code AS subject_code,
             m.marks_obtained, m.max_marks, m.min_pass_marks
      FROM exam_marks m
      JOIN subjects sub ON sub.id = m.subject_id
      WHERE m.student_id = ? AND m.exam_id = ?
      ORDER BY sub.name
    `)
    .all(sid, examId)
    .map((r) => {
      const pct = r.max_marks > 0 ? Math.round((r.marks_obtained / r.max_marks) * 1000) / 10 : 0
      return { ...r, percentage: pct, grade: deriveGrade(pct), passed: r.marks_obtained >= r.min_pass_marks }
    })

  const totalObtained = subjects.reduce((a, b) => a + b.marks_obtained, 0)
  const totalMax = subjects.reduce((a, b) => a + b.max_marks, 0)
  const overallPct = totalMax > 0 ? Math.round((totalObtained / totalMax) * 1000) / 10 : 0
  const schoolName = db.prepare("SELECT value FROM school_settings WHERE key = 'school_name'").get()?.value || 'School ERP'

  return res.json({
    school_name: schoolName,
    student,
    exam,
    subjects,
    summary: {
      total_obtained: totalObtained,
      total_max: totalMax,
      percentage: overallPct,
      grade: deriveGrade(overallPct),
      result: subjects.length > 0 && subjects.every((s) => s.passed) ? 'PASS' : subjects.length === 0 ? 'PENDING' : 'NEEDS IMPROVEMENT',
    },
  })
})

// Printable Hall Tickets
router.get('/hall-tickets/:examId', (req, res) => {
  const examId = Number(req.params.examId)
  const divisionId = req.query.division_id ? Number(req.query.division_id) : null
  const studentId = req.query.student_id ? Number(req.query.student_id) : null
  const exam = db
    .prepare('SELECT e.*, et.name AS exam_type_name FROM exams e JOIN exam_types et ON et.id = e.exam_type_id WHERE e.id = ?')
    .get(examId)
  if (!exam) return res.status(404).json({ error: 'Exam not found.' })

  let students = []
  if (req.user.role === 'Parent') {
    const childIds = getParentStudentIds(req.user.id)
    const targetIds = studentId ? (childIds.includes(studentId) ? [studentId] : []) : childIds
    if (!targetIds.length) return res.json({ tickets: [], exam })
    students = db
      .prepare(`
        SELECT s.id, s.full_name, s.reg_no, se.roll_no, se.division_id,
               st.label || '-' || d.name AS class_label
        FROM students s
        JOIN student_enrollments se ON se.student_id = s.id AND se.status = 'Active'
        JOIN divisions d ON d.id = se.division_id
        JOIN standards st ON st.id = d.standard_id
        WHERE s.id IN (${targetIds.map(() => '?').join(',')})
      `)
      .all(...targetIds)
  } else {
    const conds = ["se.status = 'Active'"]
    const params = []
    if (divisionId) { conds.push('se.division_id = ?'); params.push(divisionId) }
    if (studentId) { conds.push('s.id = ?'); params.push(studentId) }
    if (req.user.role === 'Teacher') {
      const divIds = [...new Set(getTeacherAssignedPairs(req.user.id).map((p) => p.division_id))]
      if (!divIds.length) return res.json({ tickets: [], exam })
      conds.push(`se.division_id IN (${divIds.map(() => '?').join(',')})`)
      params.push(...divIds)
    }
    students = db
      .prepare(`
        SELECT s.id, s.full_name, s.reg_no, se.roll_no, se.division_id,
               st.label || '-' || d.name AS class_label
        FROM students s
        JOIN student_enrollments se ON se.student_id = s.id AND se.status = 'Active'
        JOIN divisions d ON d.id = se.division_id
        JOIN standards st ON st.id = d.standard_id
        WHERE ${conds.join(' AND ')}
        ORDER BY st.std_number, d.name, se.roll_no NULLS LAST, s.full_name
      `)
      .all(...params)
  }

  const schoolName = db.prepare("SELECT value FROM school_settings WHERE key = 'school_name'").get()?.value || 'School ERP'
  const tickets = students.map((st) => {
    const papers = db
      .prepare(`
        SELECT es.exam_date, es.start_time, es.end_time, sub.name AS subject_name, r.name AS room_name
        FROM exam_schedules es
        JOIN subjects sub ON sub.id = es.subject_id
        LEFT JOIN rooms r ON r.id = es.room_id
        WHERE es.exam_id = ? AND es.division_id = ?
        ORDER BY es.exam_date ASC, es.start_time ASC
      `)
      .all(examId, st.division_id)
    return { ...st, seat_no: `HT-${exam.id}-${st.reg_no}`, papers }
  })

  return res.json({ school_name: schoolName, exam, tickets })
})

// Tie-aware Rank List & Sync to School Toppers
router.get('/rank-list', requireRole('Admin', 'Teacher'), async (req, res) => {
  const examId = req.query.exam_id ? Number(req.query.exam_id) : null
  const divisionId = req.query.division_id ? Number(req.query.division_id) : null

  let rows
  let gradeFn = (pct) => deriveGrade(pct || 0)
  if (isPgConfigured()) {
    const scales = await pgAll('SELECT grade_label, min_pct, max_pct FROM grade_scales ORDER BY min_pct DESC').catch(() => [])
    gradeFn = (pct) => scales.find((s) => pct >= Number(s.min_pct) && pct <= Number(s.max_pct))?.grade_label || 'N/A'
    const conds = []
    const params = []
    if (examId) { params.push(examId); conds.push(`m.exam_id = $${params.length}`) }
    if (divisionId) { params.push(divisionId); conds.push(`se.division_id = $${params.length}`) }
    const where = conds.length ? `WHERE ${conds.join(' AND ')}` : ''
    rows = await pgAll(
      `SELECT m.student_id, s.full_name AS student_name, s.reg_no,
              se.division_id, COALESCE(st.label || '-' || d.name, '—') AS class_label,
              SUM(m.marks_obtained)::float8 AS total_marks,
              SUM(m.max_marks)::float8 AS max_marks,
              ROUND((SUM(m.marks_obtained)::numeric / NULLIF(SUM(m.max_marks), 0)) * 100, 2)::float8 AS percentage
       FROM exam_marks m
       JOIN students s ON s.id = m.student_id
       LEFT JOIN student_enrollments se ON se.student_id = m.student_id AND se.status = 'Active'
       LEFT JOIN divisions d ON d.id = se.division_id
       LEFT JOIN standards st ON st.id = d.standard_id
       ${where}
       GROUP BY m.student_id, s.full_name, s.reg_no, se.division_id, st.label, d.name
       ORDER BY percentage DESC, total_marks DESC, s.full_name ASC`,
      params
    )
  } else {
    const conds = []
    const params = []
    if (examId) { conds.push('m.exam_id = ?'); params.push(examId) }
    if (divisionId) { conds.push('se.division_id = ?'); params.push(divisionId) }
    const where = conds.length ? `WHERE ${conds.join(' AND ')}` : ''
    rows = db
      .prepare(`
        SELECT m.student_id, s.full_name AS student_name, s.reg_no,
               se.division_id, COALESCE(st.label || '-' || d.name, '—') AS class_label,
               SUM(m.marks_obtained) AS total_marks,
               SUM(m.max_marks) AS max_marks,
               ROUND(SUM(CAST(m.marks_obtained AS REAL)) / NULLIF(SUM(m.max_marks), 0) * 100, 2) AS percentage
        FROM exam_marks m
        JOIN students s ON s.id = m.student_id
        LEFT JOIN student_enrollments se ON se.student_id = m.student_id AND se.status = 'Active'
        LEFT JOIN divisions d ON d.id = se.division_id
        LEFT JOIN standards st ON st.id = d.standard_id
        ${where}
        GROUP BY m.student_id
        ORDER BY percentage DESC, total_marks DESC, s.full_name ASC
      `)
      .all(...params)
  }

  let currentRank = 0
  let prevPct = null
  const ranked = rows.map((r, idx) => {
    if (prevPct === null || r.percentage < prevPct) {
      currentRank = idx + 1
      prevPct = r.percentage
    }
    return {
      ...r,
      rank_no: currentRank,
      grade: gradeFn(r.percentage || 0),
    }
  })

  return res.json({ ranks: ranked })
})

router.post('/sync-toppers', requireRole('Admin'), (req, res) => {
  const examId = req.body?.exam_id ? Number(req.body.exam_id) : null
  const minPct = Number(db.prepare("SELECT value FROM topper_settings WHERE key = 'min_percentage'").get()?.value || 60)
  const activeYearId = db.prepare('SELECT id FROM academic_years WHERE is_active = 1 ORDER BY id DESC LIMIT 1').get()?.id || 1
  const conds = []
  const params = []
  if (examId) { conds.push('m.exam_id = ?'); params.push(examId) }
  const where = conds.length ? `WHERE ${conds.join(' AND ')}` : ''

  const rows = db
    .prepare(`
      SELECT m.student_id, se.division_id,
             SUM(m.marks_obtained) AS total_marks,
             SUM(m.max_marks) AS max_marks,
             ROUND(SUM(CAST(m.marks_obtained AS REAL)) / NULLIF(SUM(m.max_marks), 0) * 100, 2) AS percentage
      FROM exam_marks m
      LEFT JOIN student_enrollments se ON se.student_id = m.student_id AND se.status = 'Active'
      ${where}
      GROUP BY m.student_id
      HAVING percentage >= ?
      ORDER BY percentage DESC
    `)
    .all(...params, minPct)

  const category = examId ? 'Examination' : 'Overall'
  const ins = db.prepare(`
    INSERT INTO topper_records (
      student_id, academic_year_id, exam_id, division_id, category, rank_no,
      total_marks, max_marks, percentage, description, review_status, is_published_public
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Pending', 0)
  `)
  let created = 0
  let currentRank = 0
  let prevPct = null
  for (let i = 0; i < rows.length; i += 1) {
    const r = rows[i]
    if (prevPct === null || r.percentage < prevPct) {
      currentRank = i + 1
      prevPct = r.percentage
    }
    const dup = db
      .prepare("SELECT id FROM topper_records WHERE student_id = ? AND academic_year_id = ? AND category = ? AND COALESCE(exam_id, 0) = COALESCE(?, 0) AND review_status != 'Archived' LIMIT 1")
      .get(r.student_id, activeYearId, category, examId)
    if (dup) continue
    ins.run(
      r.student_id, activeYearId, examId, r.division_id || null, category,
      currentRank, r.total_marks, r.max_marks, r.percentage,
      `Synced ${category} Rank #${currentRank}`
    )
    created += 1
  }
  logAudit(req.user.id, 'EXAMS_SYNC_TOPPERS', 'topper_records', examId, `created=${created}`)
  return res.json({ ok: true, created, evaluated: rows.length })
})

// Grade Scale & Rules (Admin only write)
router.get('/grade-scales', async (_req, res) => {
  const scales = isPgConfigured()
    ? await pgAll('SELECT * FROM grade_scales ORDER BY min_pct DESC')
    : db.prepare('SELECT * FROM grade_scales ORDER BY min_pct DESC').all()
  return res.json({ grade_scales: scales })
})

router.put('/grade-scales', requireRole('Admin'), async (req, res) => {
  const scales = Array.isArray(req.body?.grade_scales) ? req.body.grade_scales : []
  if (!scales.length) return res.status(400).json({ error: 'Provide at least one grade rule.' })
  if (isPgConfigured()) {
    await pgQuery('DELETE FROM grade_scales')
    for (const s of scales) {
      const label = String(s.grade_label || '').trim()
      const min = Number(s.min_pct)
      const max = Number(s.max_pct)
      if (!label || !Number.isFinite(min) || !Number.isFinite(max)) continue
      await pgQuery('INSERT INTO grade_scales (min_pct, max_pct, grade_label) VALUES ($1, $2, $3)', [min, max, label])
    }
    logAudit(req.user.id, 'GRADE_SCALES_UPDATE', 'grade_scales', null, `count=${scales.length}`)
    return res.json({ ok: true, grade_scales: await pgAll('SELECT * FROM grade_scales ORDER BY min_pct DESC') })
  }
  const del = db.prepare('DELETE FROM grade_scales')
  const ins = db.prepare('INSERT INTO grade_scales (min_pct, max_pct, grade_label) VALUES (?, ?, ?)')
  del.run()
  for (const s of scales) {
    const label = String(s.grade_label || '').trim()
    const min = Number(s.min_pct)
    const max = Number(s.max_pct)
    if (!label || !Number.isFinite(min) || !Number.isFinite(max)) continue
    ins.run(min, max, label)
  }
  logAudit(req.user.id, 'GRADE_SCALES_UPDATE', 'grade_scales', null, `count=${scales.length}`)
  return res.json({ ok: true, grade_scales: db.prepare('SELECT * FROM grade_scales ORDER BY min_pct DESC').all() })
})

export default router
