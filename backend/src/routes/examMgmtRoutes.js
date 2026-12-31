import { Router } from 'express'
import { db } from '../db.js'
import { isPgConfigured, pgAll, pgGet, pgQuery, pgTransaction } from '../pgDb.js'
import { canAccessStudent, canAccessStudentPg, getParentStudentIds, getParentStudentIdsPg, logAudit, requireAuth, requireParentMode, requireRole } from '../auth.js'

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

async function getTeacherAssignedPairsPg(userId) {
  const rows = await pgAll(`
    SELECT division_id, subject_id FROM teacher_assignments
    WHERE teacher_user_id = $1 AND COALESCE(is_active, TRUE) = TRUE
    UNION
    SELECT division_id, subject_id FROM timetables WHERE teacher_user_id = $1
  `, [Number(userId)])
  return rows.map((row) => ({
    division_id: Number(row.division_id),
    subject_id: Number(row.subject_id),
  }))
}

async function getParentStudentIdsForUser(user) {
  const studentIds = isPgConfigured()
    ? await getParentStudentIdsPg(user.id)
    : getParentStudentIds(user.id)
  if (user.session_mode !== 'child') return studentIds
  const lockedChildId = Number(user.locked_child_id)
  return studentIds.includes(lockedChildId) ? [lockedChildId] : []
}

async function teacherCanAccessClassSubject(userId, divisionId, subjectId) {
  const pairs = isPgConfigured()
    ? await getTeacherAssignedPairsPg(userId)
    : getTeacherAssignedPairs(userId)
  if (!pairs.length) return false
  return pairs.some((p) => p.division_id === Number(divisionId) && (!subjectId || p.subject_id === Number(subjectId)))
}

function deriveGrade(pct) {
  const row = db
    .prepare('SELECT grade_label FROM grade_scales WHERE ? >= min_pct AND ? <= max_pct ORDER BY min_pct DESC LIMIT 1')
    .get(pct, pct)
  return row?.grade_label || 'N/A'
}

function deriveGradeFromScales(pct, scales) {
  const row = scales.find((scale) => pct >= Number(scale.min_pct) && pct <= Number(scale.max_pct))
  return row?.grade_label || 'N/A'
}

function timesOverlap(aStart, aEnd, bStart, bEnd) {
  return aStart < bEnd && bStart < aEnd
}

const router = Router()
router.use(requireAuth)

function asyncHandler(handler) {
  return (req, res, next) => {
    Promise.resolve(handler(req, res, next)).catch(next)
  }
}

router.get('/meta', requireRole('Admin', 'Teacher', 'Parent'), asyncHandler(async (req, res) => {
  if (isPgConfigured()) {
    const academicYears = await pgAll('SELECT * FROM academic_years ORDER BY is_active DESC, start_date DESC')
    const examTypes = await pgAll('SELECT * FROM exam_types ORDER BY id')
    const exams = await pgAll(`
      SELECT e.*, et.name AS exam_type_name, ay.name AS academic_year_name
      FROM exams e LEFT JOIN exam_types et ON et.id = e.exam_type_id LEFT JOIN academic_years ay ON ay.id = e.academic_year_id
      ORDER BY e.start_date DESC, e.id DESC
    `)
    let divisions = await pgAll(`
      SELECT d.id, d.name, d.standard_id, st.std_number, st.label AS standard_label, st.label || '-' || d.name AS class_label
      FROM divisions d JOIN standards st ON st.id = d.standard_id ORDER BY st.std_number, d.name
    `)
    let subjects = await pgAll('SELECT * FROM subjects ORDER BY name')
    let rooms = await pgAll('SELECT * FROM rooms ORDER BY name')
    let teachers = await pgAll(`
      SELECT u.id, u.full_name, u.email FROM users u JOIN roles r ON r.id = u.role_id
      WHERE r.name IN ('Teacher', 'Admin') AND u.is_active = TRUE ORDER BY u.full_name
    `)
    const gradeScales = await pgAll('SELECT * FROM grade_scales ORDER BY min_pct DESC')
    let assignedPairs = null
    if (req.user.role === 'Teacher') {
      assignedPairs = await getTeacherAssignedPairsPg(req.user.id)
      const allowedDivisions = new Set(assignedPairs.map((pair) => pair.division_id))
      const allowedSubjects = new Set(assignedPairs.map((pair) => pair.subject_id))
      divisions = divisions.filter((division) => allowedDivisions.has(Number(division.id)))
      subjects = subjects.filter((subject) => allowedSubjects.has(Number(subject.id)))
      rooms = []
      teachers = []
    } else if (req.user.role === 'Parent') {
      const childIds = await getParentStudentIdsForUser(req.user)
      const enrollmentRows = childIds.length
        ? await pgAll('SELECT DISTINCT division_id FROM student_enrollments WHERE student_id = ANY($1::bigint[]) AND status = $2', [childIds, 'Active'])
        : []
      const allowedDivisions = new Set(enrollmentRows.map((row) => Number(row.division_id)))
      divisions = divisions.filter((division) => allowedDivisions.has(Number(division.id)))
      subjects = []
      rooms = []
      teachers = []
    }
    return res.json({ academic_years: academicYears, exam_types: examTypes, exams, divisions, subjects, rooms, teachers, grade_scales: gradeScales, assigned_pairs: assignedPairs })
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
    rooms.length = 0
    teachers.length = 0
  } else if (req.user.role === 'Parent') {
    const childIds = await getParentStudentIdsForUser(req.user)
    const divisionsForChildren = childIds.length
      ? db.prepare(`SELECT DISTINCT division_id FROM student_enrollments WHERE status = 'Active' AND student_id IN (${childIds.map(() => '?').join(',')})`).all(...childIds)
      : []
    const allowedDivIds = new Set(divisionsForChildren.map((row) => Number(row.division_id)))
    divisions = divisions.filter((division) => allowedDivIds.has(Number(division.id)))
    subjects = []
    rooms.length = 0
    teachers.length = 0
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
}))

router.get('/dashboard', requireRole('Admin', 'Teacher', 'Parent'), asyncHandler(async (req, res) => {
  const examId = req.query.exam_id ? Number(req.query.exam_id) : null
  const divisionId = req.query.division_id ? Number(req.query.division_id) : null

  const conds = []
  const params = []
  let rows
  let gradeScales
  let gradeFn = deriveGrade
  if (isPgConfigured()) {
    if (examId) { params.push(examId); conds.push(`m.exam_id = $${params.length}`) }
    if (divisionId) { params.push(divisionId); conds.push(`se.division_id = $${params.length}`) }
    if (req.user.role === 'Teacher') {
      const pairs = await getTeacherAssignedPairsPg(req.user.id)
      if (!pairs.length) return res.json({ kpis: { students_evaluated: 0, entries: 0, avg_pct: 0, pass_rate: 0, highest_pct: 0 }, by_subject: [], by_class: [], grade_distribution: [] })
      const pairConditions = pairs.map((pair) => {
        params.push(pair.division_id)
        const divisionParam = `$${params.length}`
        params.push(pair.subject_id)
        return `(se.division_id = ${divisionParam} AND m.subject_id = $${params.length})`
      })
      conds.push(`(${pairConditions.join(' OR ')})`)
    } else if (req.user.role === 'Parent') {
      const childIds = await getParentStudentIdsForUser(req.user)
      if (!childIds.length) return res.json({ kpis: { students_evaluated: 0, entries: 0, avg_pct: 0, pass_rate: 0, highest_pct: 0 }, by_subject: [], by_class: [], grade_distribution: [] })
      params.push(childIds)
      conds.push(`m.student_id = ANY($${params.length}::bigint[])`)
    }
    const where = conds.length ? `WHERE ${conds.join(' AND ')}` : ''
    rows = await pgAll(`
      SELECT m.*, sub.name AS subject_name,
             COALESCE(st.label || '-' || d.name, 'Unassigned') AS class_label
      FROM exam_marks m
      JOIN subjects sub ON sub.id = m.subject_id
      LEFT JOIN LATERAL (
        SELECT division_id FROM student_enrollments
        WHERE student_id = m.student_id AND status = 'Active'
        ORDER BY id DESC LIMIT 1
      ) se ON TRUE
      LEFT JOIN divisions d ON d.id = se.division_id
      LEFT JOIN standards st ON st.id = d.standard_id
      ${where}
    `, params)
    gradeScales = await pgAll('SELECT grade_label, min_pct, max_pct FROM grade_scales ORDER BY min_pct DESC')
    gradeFn = (pct) => deriveGradeFromScales(pct, gradeScales)
  } else {
    if (examId) { conds.push('m.exam_id = ?'); params.push(examId) }
    if (divisionId) {
      conds.push('se.division_id = ?')
      params.push(divisionId)
    }

    if (req.user.role === 'Teacher') {
      const pairs = getTeacherAssignedPairs(req.user.id)
      if (!pairs.length) {
        return res.json({
          kpis: { students_evaluated: 0, entries: 0, avg_pct: 0, pass_rate: 0, highest_pct: 0 },
          by_subject: [],
          by_class: [],
          grade_distribution: [],
        })
      }
      conds.push(`(${pairs.map(() => '(se.division_id = ? AND m.subject_id = ?)').join(' OR ')})`)
      params.push(...pairs.flatMap((pair) => [pair.division_id, pair.subject_id]))
    } else if (req.user.role === 'Parent') {
      const childIds = await getParentStudentIdsForUser(req.user)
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
    rows = db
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
    gradeScales = db.prepare('SELECT grade_label FROM grade_scales ORDER BY min_pct DESC').all()
  }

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

    const g = gradeFn(pct)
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
}))

// Admin-only exam creation & schedule management with clash checks
router.post('/exams', requireRole('Admin'), asyncHandler(async (req, res) => {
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
}))

router.delete('/exams/:id', requireRole('Admin'), asyncHandler(async (req, res) => {
  const id = Number(req.params.id)
  if (isPgConfigured()) await pgQuery('DELETE FROM exams WHERE id = $1', [id])
  else db.prepare('DELETE FROM exams WHERE id = ?').run(id)
  logAudit(req.user.id, 'EXAM_DELETE', 'exams', id, 'deleted')
  return res.json({ ok: true })
}))

router.get('/schedules', requireRole('Admin', 'Teacher', 'Parent'), asyncHandler(async (req, res) => {
  const examId = req.query.exam_id ? Number(req.query.exam_id) : null
  const divisionId = req.query.division_id ? Number(req.query.division_id) : null
  if (isPgConfigured()) {
    const conds = []
    const params = []
    if (examId) { params.push(examId); conds.push(`es.exam_id = $${params.length}`) }
    if (divisionId) { params.push(divisionId); conds.push(`es.division_id = $${params.length}`) }
    if (req.user.role === 'Parent') {
      const childIds = await getParentStudentIdsForUser(req.user)
      if (!childIds.length) return res.json({ schedules: [] })
      params.push(childIds)
      conds.push(`es.division_id IN (
        SELECT DISTINCT division_id FROM student_enrollments
        WHERE status = 'Active' AND student_id = ANY($${params.length}::bigint[])
      )`)
    } else if (req.user.role === 'Teacher') {
      const divisionIds = [...new Set((await getTeacherAssignedPairsPg(req.user.id)).map((pair) => pair.division_id))]
      if (!divisionIds.length) return res.json({ schedules: [] })
      params.push(divisionIds)
      conds.push(`es.division_id = ANY($${params.length}::bigint[])`)
    }
    const where = conds.length ? `WHERE ${conds.join(' AND ')}` : ''
    const rows = await pgAll(`
      SELECT es.*, e.name AS exam_name, sub.name AS subject_name, st.label || '-' || d.name AS class_label,
             r.name AS room_name, u.full_name AS invigilator_name
      FROM exam_schedules es JOIN exams e ON e.id = es.exam_id JOIN subjects sub ON sub.id = es.subject_id
      JOIN divisions d ON d.id = es.division_id JOIN standards st ON st.id = d.standard_id
      LEFT JOIN rooms r ON r.id = es.room_id LEFT JOIN users u ON u.id = es.invigilator_user_id
      ${where} ORDER BY es.exam_date ASC, es.start_time ASC
    `, params)
    return res.json({ schedules: rows })
  }
  const conds = []
  const params = []
  if (examId) { conds.push('es.exam_id = ?'); params.push(examId) }
  if (divisionId) { conds.push('es.division_id = ?'); params.push(divisionId) }
  if (req.user.role === 'Parent') {
    const childIds = await getParentStudentIdsForUser(req.user)
    if (!childIds.length) return res.json({ schedules: [] })
    const divs = db
      .prepare(`SELECT DISTINCT division_id FROM student_enrollments WHERE status = 'Active' AND student_id IN (${childIds.map(() => '?').join(',')})`)
      .all(...childIds)
      .map((r) => r.division_id)
    if (!divs.length) return res.json({ schedules: [] })
    conds.push(`es.division_id IN (${divs.map(() => '?').join(',')})`)
    params.push(...divs)
  } else if (req.user.role === 'Teacher') {
    const divs = [...new Set(getTeacherAssignedPairs(req.user.id).map((pair) => pair.division_id))]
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
}))

router.post('/schedules', requireRole('Admin'), asyncHandler(async (req, res) => {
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
  const maxMarks = Number(b.max_marks ?? 50)
  const minPassMarks = Number(b.min_pass_marks ?? 18)
  if (!Number.isFinite(maxMarks) || maxMarks <= 0 || !Number.isFinite(minPassMarks) || minPassMarks < 0 || minPassMarks > maxMarks) {
    return res.status(400).json({ error: 'Valid maximum and passing marks are required.' })
  }

  if (isPgConfigured()) {
    const result = await pgTransaction(async ({ all, get, query }) => {
      await query('SELECT pg_advisory_xact_lock(hashtext($1))', [examDate])
      const validRefs = await get(`
        SELECT 1 FROM exams e
        JOIN divisions d ON d.id = $2
        JOIN subjects sub ON sub.id = $3
        WHERE e.id = $1
      `, [examId, divId, subId])
      if (!validRefs) return { error: 'Exam, class, or subject not found.' }
      const sameDay = await all(`
        SELECT es.*, st.label || '-' || d.name AS class_label,
               r.name AS room_name, u.full_name AS invigilator_name
        FROM exam_schedules es
        JOIN divisions d ON d.id = es.division_id
        JOIN standards st ON st.id = d.standard_id
        LEFT JOIN rooms r ON r.id = es.room_id
        LEFT JOIN users u ON u.id = es.invigilator_user_id
        WHERE es.exam_date = $1
      `, [examDate])
      for (const schedule of sameDay) {
        if (!timesOverlap(startTime, endTime, schedule.start_time, schedule.end_time)) continue
        if (Number(schedule.division_id) === divId) {
          return { error: `Class clash: ${schedule.class_label} already has an exam at ${schedule.start_time}–${schedule.end_time}.` }
        }
        if (roomId && Number(schedule.room_id) === roomId) {
          return { error: `Room clash: ${schedule.room_name} is already booked at ${schedule.start_time}–${schedule.end_time}.` }
        }
        if (invigId && Number(schedule.invigilator_user_id) === invigId) {
          return { error: `Invigilator clash: ${schedule.invigilator_name} is assigned at ${schedule.start_time}–${schedule.end_time}.` }
        }
      }
      const inserted = await query(`
        INSERT INTO exam_schedules (
          exam_id, division_id, subject_id, exam_date, start_time, end_time,
          room_id, invigilator_user_id, max_marks, min_pass_marks, notes
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
        RETURNING id
      `, [examId, divId, subId, examDate, startTime, endTime, roomId, invigId, maxMarks, minPassMarks, String(b.notes || '').slice(0, 300)])
      return { id: Number(inserted.rows[0].id) }
    })
    if (result.error) return res.status(result.error.includes('clash:') ? 409 : 404).json({ error: result.error })
    logAudit(req.user.id, 'EXAM_SCHEDULE_CREATE', 'exam_schedules', result.id, `exam=${examId} div=${divId} date=${examDate}`)
    return res.status(201).json({ ok: true, id: result.id })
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
      maxMarks, minPassMarks, String(b.notes || '').slice(0, 300)
    )
  logAudit(req.user.id, 'EXAM_SCHEDULE_CREATE', 'exam_schedules', r.lastInsertRowid, `exam=${examId} div=${divId} date=${examDate}`)
  return res.status(201).json({ ok: true, id: Number(r.lastInsertRowid) })
}))

router.delete('/schedules/:id', requireRole('Admin'), asyncHandler(async (req, res) => {
  const id = Number(req.params.id)
  if (isPgConfigured()) await pgQuery('DELETE FROM exam_schedules WHERE id = $1', [id])
  else db.prepare('DELETE FROM exam_schedules WHERE id = ?').run(id)
  logAudit(req.user.id, 'EXAM_SCHEDULE_DELETE', 'exam_schedules', id, 'deleted')
  return res.json({ ok: true })
}))

// Marks sheet & bulk entry (strict Teacher class+subject RBAC!)
router.get('/marks/sheet', requireRole('Admin', 'Teacher'), asyncHandler(async (req, res) => {
  const examId = Number(req.query.exam_id)
  const divisionId = Number(req.query.division_id)
  const subjectId = Number(req.query.subject_id)
  if (!examId || !divisionId || !subjectId) {
    return res.status(400).json({ error: 'exam_id, division_id, and subject_id are required.' })
  }
  if (req.user.role === 'Teacher' && !(await teacherCanAccessClassSubject(req.user.id, divisionId, subjectId))) {
    return res.status(403).json({ error: 'Forbidden: you are only authorized to enter marks for your assigned classes and subjects.' })
  }

  if (isPgConfigured()) {
    const [students, gradeScales] = await Promise.all([
      pgAll(`
        SELECT s.id AS student_id, s.reg_no, s.full_name, se.roll_no,
               m.marks_obtained, m.max_marks, m.min_pass_marks
        FROM student_enrollments se
        JOIN students s ON s.id = se.student_id
        LEFT JOIN exam_marks m ON m.student_id = s.id AND m.exam_id = $1 AND m.subject_id = $2
        WHERE se.division_id = $3 AND se.status = 'Active'
        ORDER BY se.roll_no NULLS LAST, s.full_name
      `, [examId, subjectId, divisionId]),
      pgAll('SELECT grade_label, min_pct, max_pct FROM grade_scales ORDER BY min_pct DESC'),
    ])
    const rows = students.map((student) => {
      const maxMarks = Number(student.max_marks ?? 50)
      const marks = student.marks_obtained === null ? '' : Number(student.marks_obtained)
      const percentage = marks !== '' && maxMarks > 0 ? Math.round((marks / maxMarks) * 1000) / 10 : null
      return {
        student_id: student.student_id,
        reg_no: student.reg_no,
        full_name: student.full_name,
        roll_no: student.roll_no,
        marks_obtained: marks,
        max_marks: maxMarks,
        min_pass_marks: Number(student.min_pass_marks ?? 18),
        percentage,
        grade: percentage !== null ? deriveGradeFromScales(percentage, gradeScales) : '—',
      }
    })
    return res.json({ rows })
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
}))

router.post('/marks/bulk', requireRole('Admin', 'Teacher'), asyncHandler(async (req, res) => {
  const { exam_id, division_id, subject_id, max_marks = 50, min_pass_marks = 18, entries = [] } = req.body || {}
  const examId = Number(exam_id)
  const divId = Number(division_id)
  const subId = Number(subject_id)
  const mm = Number(max_marks)
  const mp = Number(min_pass_marks)
  if (!examId || !divId || !subId || !Number.isFinite(mm) || mm <= 0 || !Number.isFinite(mp) || mp < 0 || mp > mm || !Array.isArray(entries)) {
    return res.status(400).json({ error: 'Valid exam, class, subject, and max marks are required.' })
  }
  if (req.user.role === 'Teacher' && !(await teacherCanAccessClassSubject(req.user.id, divId, subId))) {
    return res.status(403).json({ error: 'Forbidden: you cannot update marks outside your assigned classes and subjects.' })
  }

  if (isPgConfigured()) {
    const validEntries = entries
      .filter((entry) => entry && typeof entry === 'object' && entry.marks_obtained !== '' && entry.marks_obtained !== null && entry.marks_obtained !== undefined)
      .map((entry) => ({
        studentId: Number(entry.student_id),
        marks: Number(entry.marks_obtained),
      }))
      .filter((entry) => Number.isInteger(entry.studentId) && entry.studentId > 0 && Number.isFinite(entry.marks) && entry.marks >= 0 && entry.marks <= mm)
    const saved = await pgTransaction(async ({ get, query }) => {
      const refs = await get(`
        SELECT 1 FROM exams e
        JOIN divisions d ON d.id = $2
        JOIN subjects sub ON sub.id = $3
        WHERE e.id = $1
      `, [examId, divId, subId])
      if (!refs) return null
      let count = 0
      for (const entry of validEntries) {
        await query('SELECT pg_advisory_xact_lock(hashtext($1))', [`${examId}:${entry.studentId}:${subId}`])
        const enrolled = await get(`
          SELECT 1 FROM student_enrollments
          WHERE student_id = $1 AND division_id = $2 AND status = 'Active'
        `, [entry.studentId, divId])
        if (!enrolled) continue
        const updated = await query(`
          UPDATE exam_marks
          SET marks_obtained = $4, max_marks = $5, min_pass_marks = $6, recorded_by = $7
          WHERE exam_id = $1 AND student_id = $2 AND subject_id = $3
        `, [examId, entry.studentId, subId, entry.marks, mm, mp, req.user.id])
        if (updated.rowCount === 0) {
          await query(`
            INSERT INTO exam_marks (exam_id, student_id, subject_id, marks_obtained, max_marks, min_pass_marks, recorded_by)
            VALUES ($1, $2, $3, $4, $5, $6, $7)
          `, [examId, entry.studentId, subId, entry.marks, mm, mp, req.user.id])
        }
        count += 1
      }
      return count
    })
    if (saved === null) return res.status(404).json({ error: 'Exam, class, or subject not found.' })
    logAudit(req.user.id, 'MARKS_BULK_SAVE', 'exam_marks', examId, `div=${divId} sub=${subId} saved=${saved}`)
    return res.json({ ok: true, saved })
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
}))

// Printable Report Card
router.get('/report-card/:studentId/:examId', asyncHandler(async (req, res) => {
  const sid = Number(req.params.studentId)
  const examId = Number(req.params.examId)
  if (!Number.isInteger(sid) || sid <= 0 || !Number.isInteger(examId) || examId <= 0) {
    return res.status(400).json({ error: 'Valid student and exam identifiers are required.' })
  }
  const hasAccess = isPgConfigured()
    ? await canAccessStudentPg(req.user, sid)
    : canAccessStudent(req.user, sid)
  if (!hasAccess) {
    return res.status(403).json({ error: 'Forbidden: you do not have access to this student report card.' })
  }
  if (isPgConfigured()) {
    const [student, exam, subjectRows, gradeScales, schoolSetting] = await Promise.all([
      pgGet(`
        SELECT s.id, s.full_name, s.reg_no, s.dob, se.roll_no,
               st.label || '-' || d.name AS class_label, m.name AS medium_name, ay.name AS academic_year
        FROM students s
        LEFT JOIN LATERAL (
          SELECT roll_no, division_id, academic_year_id
          FROM student_enrollments
          WHERE student_id = s.id AND status = 'Active'
          ORDER BY id DESC LIMIT 1
        ) se ON TRUE
        LEFT JOIN divisions d ON d.id = se.division_id
        LEFT JOIN standards st ON st.id = d.standard_id
        LEFT JOIN mediums m ON m.id = s.medium_id
        LEFT JOIN academic_years ay ON ay.id = se.academic_year_id
        WHERE s.id = $1
      `, [sid]),
      pgGet('SELECT e.*, et.name AS exam_type_name FROM exams e LEFT JOIN exam_types et ON et.id = e.exam_type_id WHERE e.id = $1', [examId]),
      pgAll(`
        SELECT sub.name AS subject_name, sub.code AS subject_code,
               m.marks_obtained, m.max_marks, m.min_pass_marks
        FROM exam_marks m JOIN subjects sub ON sub.id = m.subject_id
        WHERE m.student_id = $1 AND m.exam_id = $2
        ORDER BY sub.name
      `, [sid, examId]),
      pgAll('SELECT grade_label, min_pct, max_pct FROM grade_scales ORDER BY min_pct DESC'),
      pgGet("SELECT value FROM school_settings WHERE key = 'school_name'"),
    ])
    if (!student || !exam) return res.status(404).json({ error: 'Student or exam not found.' })
    const subjects = subjectRows.map((row) => {
      const marks = Number(row.marks_obtained)
      const maxMarks = Number(row.max_marks)
      const minPassMarks = Number(row.min_pass_marks)
      const percentage = maxMarks > 0 ? Math.round((marks / maxMarks) * 1000) / 10 : 0
      return {
        ...row,
        marks_obtained: marks,
        max_marks: maxMarks,
        min_pass_marks: minPassMarks,
        percentage,
        grade: deriveGradeFromScales(percentage, gradeScales),
        passed: marks >= minPassMarks,
      }
    })
    const totalObtained = subjects.reduce((total, subject) => total + subject.marks_obtained, 0)
    const totalMax = subjects.reduce((total, subject) => total + subject.max_marks, 0)
    const overallPct = totalMax > 0 ? Math.round((totalObtained / totalMax) * 1000) / 10 : 0
    return res.json({
      school_name: schoolSetting?.value || 'School ERP',
      student,
      exam,
      subjects,
      summary: {
        total_obtained: totalObtained,
        total_max: totalMax,
        percentage: overallPct,
        grade: deriveGradeFromScales(overallPct, gradeScales),
        result: subjects.length > 0 && subjects.every((subject) => subject.passed) ? 'PASS' : subjects.length === 0 ? 'PENDING' : 'NEEDS IMPROVEMENT',
      },
    })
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
}))

// Printable Hall Tickets
router.get('/hall-tickets/:examId', requireRole('Admin', 'Teacher', 'Parent'), asyncHandler(async (req, res) => {
  const examId = Number(req.params.examId)
  const divisionId = req.query.division_id ? Number(req.query.division_id) : null
  const studentId = req.query.student_id ? Number(req.query.student_id) : null
  if (!Number.isInteger(examId) || examId <= 0) return res.status(400).json({ error: 'Valid exam identifier is required.' })
  if (isPgConfigured()) {
    const exam = await pgGet('SELECT e.*, et.name AS exam_type_name FROM exams e LEFT JOIN exam_types et ON et.id = e.exam_type_id WHERE e.id = $1', [examId])
    if (!exam) return res.status(404).json({ error: 'Exam not found.' })
    const conds = ['se.status = $1']
    const params = ['Active']
    if (divisionId) { params.push(divisionId); conds.push(`se.division_id = $${params.length}`) }
    if (studentId) { params.push(studentId); conds.push(`s.id = $${params.length}`) }
    if (req.user.role === 'Parent') {
      const childIds = await getParentStudentIdsForUser(req.user)
      if (!childIds.length) return res.json({ tickets: [], exam })
      if (studentId && !childIds.includes(studentId)) return res.status(403).json({ error: 'Forbidden: you can only view linked children.' })
      params.push(childIds)
      conds.push(`s.id = ANY($${params.length}::bigint[])`)
    } else if (req.user.role === 'Teacher') {
      const divisionIds = [...new Set((await getTeacherAssignedPairsPg(req.user.id)).map((pair) => pair.division_id))]
      if (!divisionIds.length) return res.json({ tickets: [], exam })
      params.push(divisionIds)
      conds.push(`se.division_id = ANY($${params.length}::bigint[])`)
    }
    const students = await pgAll(`
      SELECT s.id, s.full_name, s.reg_no, se.roll_no, se.division_id,
             st.label || '-' || d.name AS class_label
      FROM students s
      JOIN student_enrollments se ON se.student_id = s.id
      JOIN divisions d ON d.id = se.division_id
      JOIN standards st ON st.id = d.standard_id
      WHERE ${conds.join(' AND ')}
      ORDER BY st.std_number, d.name, se.roll_no NULLS LAST, s.full_name
    `, params)
    const divisionIds = [...new Set(students.map((student) => Number(student.division_id)))]
    const [schoolSetting, schedules] = await Promise.all([
      pgGet("SELECT value FROM school_settings WHERE key = 'school_name'"),
      divisionIds.length
        ? pgAll(`
          SELECT es.division_id, es.exam_date, es.start_time, es.end_time,
                 sub.name AS subject_name, r.name AS room_name
          FROM exam_schedules es
          JOIN subjects sub ON sub.id = es.subject_id
          LEFT JOIN rooms r ON r.id = es.room_id
          WHERE es.exam_id = $1 AND es.division_id = ANY($2::bigint[])
          ORDER BY es.exam_date, es.start_time
        `, [examId, divisionIds])
        : Promise.resolve([]),
    ])
    const papersByDivision = new Map()
    for (const schedule of schedules) {
      const key = String(schedule.division_id)
      if (!papersByDivision.has(key)) papersByDivision.set(key, [])
      papersByDivision.get(key).push({
        exam_date: schedule.exam_date,
        start_time: schedule.start_time,
        end_time: schedule.end_time,
        subject_name: schedule.subject_name,
        room_name: schedule.room_name,
      })
    }
    const tickets = students.map((student) => ({
      ...student,
      seat_no: `HT-${exam.id}-${student.reg_no}`,
      papers: papersByDivision.get(String(student.division_id)) || [],
    }))
    return res.json({ school_name: schoolSetting?.value || 'School ERP', exam, tickets })
  }
  const exam = db
    .prepare('SELECT e.*, et.name AS exam_type_name FROM exams e JOIN exam_types et ON et.id = e.exam_type_id WHERE e.id = ?')
    .get(examId)
  if (!exam) return res.status(404).json({ error: 'Exam not found.' })

  let students = []
  if (req.user.role === 'Parent') {
    const childIds = await getParentStudentIdsForUser(req.user)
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
}))

// Tie-aware Rank List & Sync to School Toppers
router.get('/rank-list', requireRole('Admin', 'Teacher', 'Parent'), requireParentMode, asyncHandler(async (req, res) => {
  const examId = req.query.exam_id ? Number(req.query.exam_id) : null
  let divisionId = req.query.division_id ? Number(req.query.division_id) : null
  let parentStudentId = null

  if (req.user.role === 'Parent') {
    parentStudentId = Number(req.query.student_id)
    if (!Number.isInteger(parentStudentId) || parentStudentId <= 0) {
      return res.status(400).json({ error: 'Select a linked child to view their rank.' })
    }
    const canAccessChild = isPgConfigured()
      ? await canAccessStudentPg(req.user, parentStudentId)
      : canAccessStudent(req.user, parentStudentId)
    if (!canAccessChild) {
      return res.status(403).json({ error: 'You can only view ranks for your linked child.' })
    }

    const enrollment = isPgConfigured()
      ? await pgGet("SELECT division_id FROM student_enrollments WHERE student_id = $1 AND status = 'Active' ORDER BY id DESC LIMIT 1", [parentStudentId])
      : db.prepare("SELECT division_id FROM student_enrollments WHERE student_id = ? AND status = 'Active' ORDER BY id DESC LIMIT 1").get(parentStudentId)
    if (!enrollment?.division_id) return res.json({ ranks: [] })
    divisionId = Number(enrollment.division_id)
  }

  let rows
  let gradeFn = (pct) => deriveGrade(pct || 0)
  if (isPgConfigured()) {
    const scales = await pgAll('SELECT grade_label, min_pct, max_pct FROM grade_scales ORDER BY min_pct DESC').catch(() => [])
    gradeFn = (pct) => scales.find((s) => pct >= Number(s.min_pct) && pct <= Number(s.max_pct))?.grade_label || 'N/A'
    const conds = []
    const params = []
    if (examId) { params.push(examId); conds.push(`m.exam_id = $${params.length}`) }
    if (divisionId) { params.push(divisionId); conds.push(`se.division_id = $${params.length}`) }
    if (req.user.role === 'Teacher') {
      const pairs = await getTeacherAssignedPairsPg(req.user.id)
      if (!pairs.length) return res.json({ ranks: [] })
      const pairConditions = pairs.map((pair) => {
        params.push(pair.division_id)
        const divisionParam = `$${params.length}`
        params.push(pair.subject_id)
        return `(se.division_id = ${divisionParam} AND m.subject_id = $${params.length})`
      })
      conds.push(`(${pairConditions.join(' OR ')})`)
    }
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
    if (req.user.role === 'Teacher') {
      const pairs = getTeacherAssignedPairs(req.user.id)
      if (!pairs.length) return res.json({ ranks: [] })
      conds.push(`(${pairs.map(() => '(se.division_id = ? AND m.subject_id = ?)').join(' OR ')})`)
      params.push(...pairs.flatMap((pair) => [pair.division_id, pair.subject_id]))
    }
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

  const visibleRanks = parentStudentId === null
    ? ranked
    : ranked.filter((row) => Number(row.student_id) === parentStudentId)
  return res.json({ ranks: visibleRanks })
}))

router.post('/sync-toppers', requireRole('Admin'), asyncHandler(async (req, res) => {
  const examId = req.body?.exam_id ? Number(req.body.exam_id) : null
  if (examId !== null && (!Number.isInteger(examId) || examId <= 0)) {
    return res.status(400).json({ error: 'Valid exam identifier is required.' })
  }
  if (isPgConfigured()) {
    const [setting, activeYear] = await Promise.all([
      pgGet("SELECT value FROM topper_settings WHERE key = 'min_percentage'"),
      pgGet("SELECT id FROM academic_years WHERE is_active::text IN ('1', 'true') ORDER BY id DESC LIMIT 1"),
    ])
    const configuredThreshold = Number(setting?.value || 60)
    const minPct = Number.isFinite(configuredThreshold) ? configuredThreshold : 60
    const activeYearId = Number(activeYear?.id || 1)
    const rows = await pgAll(`
      WITH totals AS (
        SELECT m.student_id, se.division_id,
               SUM(m.marks_obtained)::float8 AS total_marks,
               SUM(m.max_marks)::float8 AS max_marks,
               ROUND((SUM(m.marks_obtained)::numeric / NULLIF(SUM(m.max_marks), 0)) * 100, 2)::float8 AS percentage
        FROM exam_marks m
        LEFT JOIN LATERAL (
          SELECT division_id FROM student_enrollments
          WHERE student_id = m.student_id AND status = 'Active'
          ORDER BY id DESC LIMIT 1
        ) se ON TRUE
        WHERE ($1::bigint IS NULL OR m.exam_id = $1)
        GROUP BY m.student_id, se.division_id
      )
      SELECT student_id, division_id, total_marks, max_marks, percentage
      FROM totals
      WHERE percentage >= $2
      ORDER BY percentage DESC, total_marks DESC
    `, [examId, minPct])
    const category = examId ? 'Examination' : 'Overall'
    let currentRank = 0
    let previousPercentage = null
    const candidates = rows.map((row, index) => {
      const percentage = Number(row.percentage)
      if (previousPercentage === null || percentage < previousPercentage) {
        currentRank = index + 1
        previousPercentage = percentage
      }
      return { ...row, rank_no: currentRank }
    })
    const created = await pgTransaction(async ({ get, query }) => {
      let count = 0
      for (const row of candidates) {
        await query('SELECT pg_advisory_xact_lock(hashtext($1))', [`${row.student_id}:${activeYearId}:${category}:${examId || 0}`])
        const duplicate = await get(`
          SELECT id FROM topper_records
          WHERE student_id = $1 AND academic_year_id = $2 AND category = $3
            AND COALESCE(exam_id, 0) = COALESCE($4, 0) AND review_status != 'Archived'
          LIMIT 1
        `, [row.student_id, activeYearId, category, examId])
        if (duplicate) continue
        await query(`
          INSERT INTO topper_records (
            student_id, academic_year_id, exam_id, division_id, category, rank_no,
            total_marks, max_marks, percentage, description, review_status, is_published_public
          )
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'Pending', 0)
        `, [
          row.student_id, activeYearId, examId, row.division_id || null, category,
          row.rank_no, row.total_marks, row.max_marks, row.percentage,
          `Synced ${category} Rank #${row.rank_no}`,
        ])
        count += 1
      }
      return count
    })
    logAudit(req.user.id, 'EXAMS_SYNC_TOPPERS', 'topper_records', examId, `created=${created}`)
    return res.json({ ok: true, created, evaluated: rows.length })
  }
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
}))

// Grade Scale & Rules (Admin only write)
router.get('/grade-scales', asyncHandler(async (_req, res) => {
  const scales = isPgConfigured()
    ? await pgAll('SELECT * FROM grade_scales ORDER BY min_pct DESC')
    : db.prepare('SELECT * FROM grade_scales ORDER BY min_pct DESC').all()
  return res.json({ grade_scales: scales })
}))

router.put('/grade-scales', requireRole('Admin'), asyncHandler(async (req, res) => {
  const scales = Array.isArray(req.body?.grade_scales) ? req.body.grade_scales : []
  if (!scales.length) return res.status(400).json({ error: 'Provide at least one grade rule.' })
  const normalizedScales = scales.map((scale) => ({
    grade_label: String(scale?.grade_label || '').trim(),
    min_pct: Number(scale?.min_pct),
    max_pct: Number(scale?.max_pct),
  }))
  if (normalizedScales.some((scale) => (
    !scale.grade_label
    || !Number.isFinite(scale.min_pct)
    || !Number.isFinite(scale.max_pct)
    || scale.min_pct < 0
    || scale.max_pct > 100
    || scale.min_pct > scale.max_pct
  ))) {
    return res.status(400).json({ error: 'Each grade rule must have a label and a valid percentage range from 0 to 100.' })
  }
  const ascendingScales = [...normalizedScales].sort((a, b) => a.min_pct - b.min_pct)
  if (ascendingScales.some((scale, index) => index > 0 && scale.min_pct <= ascendingScales[index - 1].max_pct)) {
    return res.status(400).json({ error: 'Grade percentage ranges cannot overlap.' })
  }
  if (isPgConfigured()) {
    const updatedScales = await pgTransaction(async ({ all, query }) => {
      await query('DELETE FROM grade_scales')
      for (const scale of normalizedScales) {
        await query('INSERT INTO grade_scales (min_pct, max_pct, grade_label) VALUES ($1, $2, $3)', [scale.min_pct, scale.max_pct, scale.grade_label])
      }
      return all('SELECT * FROM grade_scales ORDER BY min_pct DESC')
    })
    logAudit(req.user.id, 'GRADE_SCALES_UPDATE', 'grade_scales', null, `count=${scales.length}`)
    return res.json({ ok: true, grade_scales: updatedScales })
  }
  const replaceScales = db.transaction(() => {
    db.prepare('DELETE FROM grade_scales').run()
    const ins = db.prepare('INSERT INTO grade_scales (min_pct, max_pct, grade_label) VALUES (?, ?, ?)')
    for (const scale of normalizedScales) ins.run(scale.min_pct, scale.max_pct, scale.grade_label)
  })
  replaceScales()
  logAudit(req.user.id, 'GRADE_SCALES_UPDATE', 'grade_scales', null, `count=${scales.length}`)
  return res.json({ ok: true, grade_scales: db.prepare('SELECT * FROM grade_scales ORDER BY min_pct DESC').all() })
}))

export default router
