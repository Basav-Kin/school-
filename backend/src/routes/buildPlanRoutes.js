import { Router } from 'express'
import { db } from '../db.js'
import { isPgConfigured, pgAll, pgGet, pgQuery } from '../pgDb.js'
import {
  canAccessStudent,
  canAccessStudentPg,
  getParentStudentIds,
  getParentStudentIdsPg,
  logAudit,
  requireAuth,
  requireRole,
  verifyPassword,
} from '../auth.js'
import { pinVerifyLimiter } from '../securityMiddleware.js'

const router = Router()
router.use(requireAuth)

function resolveSid(user, reqId) {
  if (reqId) {
    const sid = Number(reqId)
    return Number.isInteger(sid) && canAccessStudent(user, sid) ? sid : null
  }
  return user.role === 'Parent' ? getParentStudentIds(user.id)[0] || null : null
}

async function resolveSidPg(user, reqId) {
  if (reqId) {
    const sid = Number(reqId)
    return Number.isInteger(sid) && (await canAccessStudentPg(user, sid)) ? sid : null
  }
  return user.role === 'Parent' ? (await getParentStudentIdsPg(user.id))[0] || null : null
}

function addDays(dateStr, days) {
  const d = new Date(dateStr + 'T00:00:00Z')
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

// Verify child profile PIN (rate-limited against brute-force guessing)
router.post('/verify-pin', pinVerifyLimiter, async (req, res) => {
  const pin = String(req.body?.pin || '').trim()
  if (isPgConfigured()) {
    const sid = await resolveSidPg(req.user, req.body?.student_id)
    if (!sid) return res.status(403).json({ error: 'Valid linked child required.' })
    const row = await pgGet('SELECT pin_hash FROM student_pins WHERE student_id = $1', [sid])
    if (!row || !verifyPassword(pin, row.pin_hash)) {
      return res.status(401).json({ error: 'Incorrect PIN.' })
    }
    return res.json({ verified: true })
  }
  const sid = resolveSid(req.user, req.body?.student_id)
  if (!sid) return res.status(403).json({ error: 'Valid linked child required.' })
  const row = db.prepare('SELECT pin_hash FROM student_pins WHERE student_id = ?').get(sid)
  if (!row || !verifyPassword(pin, row.pin_hash)) {
    return res.status(401).json({ error: 'Incorrect PIN.' })
  }
  return res.json({ verified: true })
})

// Today Screen — ONE clear syllabus-linked daily lesson + due spaced-revision count
router.get('/today', async (req, res) => {
  const today = new Date().toISOString().slice(0, 10)

  if (isPgConfigured()) {
    const sid = await resolveSidPg(req.user, req.query.student_id)
    let stdNumber = 3
    if (sid) {
      const enr = await pgGet(
        `SELECT st.std_number FROM student_enrollments se
         JOIN divisions d ON d.id = se.division_id
         JOIN standards st ON st.id = d.standard_id
         WHERE se.student_id = $1 AND se.status = 'Active' LIMIT 1`,
        [sid]
      )
      stdNumber = enr?.std_number || 3
    }
    const targetStd = Number(req.query.standard) || (stdNumber <= 5 ? 3 : 7)
    const lessons = await pgAll(
      `SELECT id, standard_number, day_number, subject, chapter_title, title,
              duration_minutes, story_en, story_mr, story_hi, vedic_tip, writing_prompt, published_at
       FROM daily_lessons
       WHERE school_id = 1 AND standard_number = $1 AND is_approved = 1
       ORDER BY day_number`,
      [targetStd]
    )
    const completedRows = sid
      ? await pgAll('SELECT lesson_id, score, max_score, completed_date FROM daily_lesson_completions WHERE student_id = $1', [sid])
      : []
    const completedIds = new Set(completedRows.map((r) => Number(r.lesson_id)))
    const nextLesson = lessons.find((l) => !completedIds.has(Number(l.id))) || lessons[0] || null
    const questions = nextLesson
      ? await pgAll('SELECT id, prompt, visual_hint, hint_text, option_a, option_b, option_c FROM daily_lesson_questions WHERE lesson_id = $1 ORDER BY id', [Number(nextLesson.id)])
      : []
    const revisionDue = sid
      ? await pgAll(
          `SELECT rq.id AS queue_id, rq.stage_days, rq.next_due_date, rq.distinct_correct_days,
                  q.id AS question_id, q.prompt, q.visual_hint, q.hint_text, q.option_a, q.option_b, q.option_c,
                  l.id AS lesson_id, l.title AS lesson_title
           FROM revision_queue rq
           JOIN daily_lesson_questions q ON q.id = rq.question_id
           JOIN daily_lessons l ON l.id = rq.lesson_id
           WHERE rq.student_id = $1 AND rq.status = 'due' AND rq.next_due_date <= $2
           ORDER BY rq.next_due_date ASC LIMIT 5`,
          [sid, today]
        )
      : []
    const strongRow = sid
      ? await pgGet("SELECT COUNT(*)::int AS c FROM revision_queue WHERE student_id = $1 AND status = 'strong'", [sid])
      : { c: 0 }
    return res.json({
      target_standard: targetStd,
      available_standards: [3, 7],
      today,
      lesson: nextLesson,
      questions,
      all_lessons: lessons.map((l) => ({ id: l.id, day_number: l.day_number, title: l.title, chapter_title: l.chapter_title, completed: completedIds.has(Number(l.id)) })),
      revision_due: revisionDue,
      strong_topics_count: strongRow?.c || 0,
    })
  }

  const sid = resolveSid(req.user, req.query.student_id)
  let stdNumber = 3
  if (sid) {
    const enr = db.prepare(`
      SELECT st.std_number FROM student_enrollments se
      JOIN divisions d ON d.id = se.division_id
      JOIN standards st ON st.id = d.standard_id
      WHERE se.student_id = ? AND se.status = 'Active' LIMIT 1
    `).get(sid)
    stdNumber = enr?.std_number || 3
  }
  const targetStd = Number(req.query.standard) || (stdNumber <= 5 ? 3 : 7)

  const lessons = db.prepare(`
    SELECT id, standard_number, day_number, subject, chapter_title, title,
           duration_minutes, story_en, story_mr, story_hi, vedic_tip, writing_prompt, published_at
    FROM daily_lessons
    WHERE school_id = 1 AND standard_number = ? AND is_approved = 1
    ORDER BY day_number
  `).all(targetStd)

  const completedRows = sid
    ? db.prepare('SELECT lesson_id, score, max_score, completed_date FROM daily_lesson_completions WHERE student_id = ?').all(sid)
    : []
  const completedIds = new Set(completedRows.map((r) => r.lesson_id))

  const nextLesson = lessons.find((l) => !completedIds.has(l.id)) || lessons[0] || null
  const questions = nextLesson
    ? db.prepare('SELECT id, prompt, visual_hint, hint_text, option_a, option_b, option_c FROM daily_lesson_questions WHERE lesson_id = ? ORDER BY id').all(nextLesson.id)
    : []

  const revisionDue = sid
    ? db.prepare(`
        SELECT rq.id AS queue_id, rq.stage_days, rq.next_due_date, rq.distinct_correct_days,
               q.id AS question_id, q.prompt, q.visual_hint, q.hint_text, q.option_a, q.option_b, q.option_c,
               l.id AS lesson_id, l.title AS lesson_title
        FROM revision_queue rq
        JOIN daily_lesson_questions q ON q.id = rq.question_id
        JOIN daily_lessons l ON l.id = rq.lesson_id
        WHERE rq.student_id = ? AND rq.status = 'due' AND rq.next_due_date <= ?
        ORDER BY rq.next_due_date ASC LIMIT 5
      `).all(sid, today)
    : []

  const strongCount = sid
    ? db.prepare("SELECT COUNT(*) AS c FROM revision_queue WHERE student_id = ? AND status = 'strong'").get(sid).c
    : 0

  return res.json({
    target_standard: targetStd,
    available_standards: [3, 7],
    today,
    lesson: nextLesson,
    questions,
    all_lessons: lessons.map((l) => ({ id: l.id, day_number: l.day_number, title: l.title, chapter_title: l.chapter_title, completed: completedIds.has(l.id) })),
    revision_due: revisionDue,
    strong_topics_count: strongCount,
  })
})

// Check answer + schedule 1 → 3 → 7 day Smart Revision Queue
router.post('/check', async (req, res) => {
  const questionId = Number(req.body?.question_id)
  const choice = String(req.body?.choice || '').toUpperCase()
  if (!['A', 'B', 'C'].includes(choice) || !Number.isInteger(questionId)) {
    return res.status(400).json({ error: 'Valid question_id and choice (A/B/C) required.' })
  }
  const today = new Date().toISOString().slice(0, 10)

  if (isPgConfigured()) {
    const sid = await resolveSidPg(req.user, req.body?.student_id)
    const q = await pgGet('SELECT * FROM daily_lesson_questions WHERE id = $1', [questionId])
    if (!q) return res.status(404).json({ error: 'Question not found.' })
    const correct = q.correct_choice === choice
    let revisionStatus = null
    if (sid) {
      const existing = await pgGet('SELECT * FROM revision_queue WHERE student_id = $1 AND question_id = $2', [sid, questionId])
      if (correct) {
        await pgQuery(
          `INSERT INTO learning_progress (student_id, maths_stars, updated_at)
           VALUES ($1, 1, NOW()::TEXT)
           ON CONFLICT (student_id) DO UPDATE SET maths_stars = learning_progress.maths_stars + 1, updated_at = NOW()::TEXT`,
          [sid]
        )
        if (existing) {
          const isSeparateDay = existing.last_correct_date !== today
          const nextCorrectDays = Number(existing.distinct_correct_days || 0) + (isSeparateDay ? 1 : 0)
          const nextStatus = nextCorrectDays >= 2 ? 'strong' : 'due'
          const nextStage = Number(existing.stage_days) === 1 ? 3 : 7
          await pgQuery(
            `UPDATE revision_queue
             SET distinct_correct_days = $1, last_correct_date = $2, status = $3, stage_days = $4, next_due_date = $5
             WHERE id = $6`,
            [nextCorrectDays, today, nextStatus, nextStage, addDays(today, nextStage), Number(existing.id)]
          )
          revisionStatus = nextStatus === 'strong' ? 'Marked strong (solved on separate days)!' : `Will return in ${nextStage} days to confirm mastery.`
        }
      } else {
        if (!existing) {
          await pgQuery(
            `INSERT INTO revision_queue (student_id, lesson_id, question_id, stage_days, next_due_date, distinct_correct_days, status)
             VALUES ($1, $2, $3, 1, $4, 0, 'due')`,
            [sid, Number(q.lesson_id), questionId, addDays(today, 1)]
          )
        } else {
          await pgQuery(
            "UPDATE revision_queue SET stage_days = 1, next_due_date = $1, status = 'due' WHERE id = $2",
            [addDays(today, 1), Number(existing.id)]
          )
        }
        revisionStatus = 'Added to Smart Revision — comes back tomorrow (1 → 3 → 7 days).'
      }
    }
    return res.json({ correct, hint: q.hint_text, explanation: q.explanation, revision_status: revisionStatus })
  }

  const sid = resolveSid(req.user, req.body?.student_id)
  const q = db.prepare('SELECT * FROM daily_lesson_questions WHERE id = ?').get(questionId)
  if (!q) return res.status(404).json({ error: 'Question not found.' })

  const correct = q.correct_choice === choice
  let revisionStatus = null
  if (sid) {
    const existing = db.prepare('SELECT * FROM revision_queue WHERE student_id = ? AND question_id = ?').get(sid, questionId)
    if (correct) {
      db.prepare(`
        INSERT INTO learning_progress (student_id, maths_stars)
        VALUES (?, 1)
        ON CONFLICT(student_id) DO UPDATE SET maths_stars = maths_stars + 1, updated_at = datetime('now')
      `).run(sid)

      if (existing) {
        const isSeparateDay = existing.last_correct_date !== today
        const nextCorrectDays = existing.distinct_correct_days + (isSeparateDay ? 1 : 0)
        const nextStatus = nextCorrectDays >= 2 ? 'strong' : 'due'
        const nextStage = existing.stage_days === 1 ? 3 : 7
        db.prepare(`
          UPDATE revision_queue
          SET distinct_correct_days = ?, last_correct_date = ?, status = ?, stage_days = ?, next_due_date = ?
          WHERE id = ?
        `).run(nextCorrectDays, today, nextStatus, nextStage, addDays(today, nextStage), existing.id)
        revisionStatus = nextStatus === 'strong' ? 'Marked strong (solved on separate days)!' : `Will return in ${nextStage} days to confirm mastery.`
      }
    } else {
      if (!existing) {
        db.prepare(`
          INSERT INTO revision_queue (student_id, lesson_id, question_id, stage_days, next_due_date, distinct_correct_days, status)
          VALUES (?, ?, ?, 1, ?, 0, 'due')
        `).run(sid, q.lesson_id, questionId, addDays(today, 1))
      } else {
        db.prepare(`
          UPDATE revision_queue SET stage_days = 1, next_due_date = ?, status = 'due' WHERE id = ?
        `).run(addDays(today, 1), existing.id)
      }
      revisionStatus = 'Added to Smart Revision — comes back tomorrow (1 → 3 → 7 days).'
    }
  }

  return res.json({
    correct,
    hint: q.hint_text,
    explanation: q.explanation,
    revision_status: revisionStatus,
  })
})

router.post('/complete-lesson', async (req, res) => {
  const lessonId = Number(req.body?.lesson_id)
  const score = Math.max(0, Number(req.body?.score || 0))
  const maxScore = Math.max(1, Number(req.body?.max_score || 2))
  if (isPgConfigured()) {
    const sid = await resolveSidPg(req.user, req.body?.student_id)
    if (!sid) return res.status(403).json({ error: 'Valid linked student required.' })
    await pgQuery(
      `INSERT INTO daily_lesson_completions (student_id, lesson_id, score, max_score)
       VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING`,
      [sid, lessonId, Math.min(score, maxScore), maxScore]
    )
    return res.json({ ok: true })
  }
  const sid = resolveSid(req.user, req.body?.student_id)
  if (!sid) return res.status(403).json({ error: 'Valid linked student required.' })
  db.prepare(`
    INSERT OR IGNORE INTO daily_lesson_completions (student_id, lesson_id, score, max_score)
    VALUES (?, ?, ?, ?)
  `).run(sid, lessonId, Math.min(score, maxScore), maxScore)
  return res.json({ ok: true })
})

// "Report a mistake" button on every lesson
router.post('/report-mistake', async (req, res) => {
  const lessonId = Number(req.body?.lesson_id)
  const reason = String(req.body?.reason || '').trim().slice(0, 400)
  if (!Number.isInteger(lessonId) || !reason) return res.status(400).json({ error: 'lesson_id and reason required.' })
  if (isPgConfigured()) {
    const row = await pgGet(
      'INSERT INTO content_reports (lesson_id, reported_by, reason) VALUES ($1, $2, $3) RETURNING id',
      [lessonId, Number(req.user.id), reason]
    )
    logAudit(req.user.id, 'CONTENT_MISTAKE_REPORT', 'content_reports', row?.id, `lesson=${lessonId}: ${reason}`)
    return res.status(201).json({ ok: true, id: row?.id })
  }
  const r = db.prepare('INSERT INTO content_reports (lesson_id, reported_by, reason) VALUES (?, ?, ?)').run(lessonId, req.user.id, reason)
  logAudit(req.user.id, 'CONTENT_MISTAKE_REPORT', 'content_reports', r.lastInsertRowid, `lesson=${lessonId}: ${reason}`)
  return res.status(201).json({ ok: true, id: r.lastInsertRowid })
})

router.get('/content-reports', requireRole('Admin', 'Teacher'), async (_req, res) => {
  const reports = isPgConfigured()
    ? await pgAll(`
        SELECT cr.*, l.title AS lesson_title, u.full_name AS reporter_name
        FROM content_reports cr
        JOIN daily_lessons l ON l.id = cr.lesson_id
        JOIN users u ON u.id = cr.reported_by
        ORDER BY cr.id DESC
      `)
    : db.prepare(`
        SELECT cr.*, l.title AS lesson_title, u.full_name AS reporter_name
        FROM content_reports cr
        JOIN daily_lessons l ON l.id = cr.lesson_id
        JOIN users u ON u.id = cr.reported_by
        ORDER BY cr.id DESC
      `).all()
  return res.json({ reports })
})

export default router
