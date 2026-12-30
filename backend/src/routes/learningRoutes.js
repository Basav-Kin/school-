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
} from '../auth.js'

const router = Router()
router.use(requireAuth)

function resolveStudentId(user, requestedId) {
  if (requestedId) {
    const sid = Number(requestedId)
    if (!Number.isInteger(sid) || !canAccessStudent(user, sid)) return null
    return sid
  }
  if (user.role === 'Parent') {
    const ids = getParentStudentIds(user.id)
    return ids[0] || null
  }
  return null
}

async function resolveStudentIdPg(user, requestedId) {
  if (requestedId) {
    const sid = Number(requestedId)
    if (!Number.isInteger(sid) || !(await canAccessStudentPg(user, sid))) return null
    return sid
  }
  if (user.role === 'Parent') {
    const ids = await getParentStudentIdsPg(user.id)
    return ids[0] || null
  }
  return null
}

// Public-to-authenticated learners: ONLY approved + published items; NEVER leaks is_correct!
router.get('/items', async (req, res) => {
  const stdNumber = Number(req.query.standard || 5)
  const langCode = String(req.query.language || 'en')
  if (!Number.isInteger(stdNumber) || stdNumber < 1 || stdNumber > 12) {
    return res.status(400).json({ error: 'Invalid standard.' })
  }

  if (isPgConfigured()) {
    const items = await pgAll(
      `SELECT li.id, li.title, li.item_type, li.body, li.source, li.news_date,
              st.std_number, l.code AS language_code, l.name AS language_name
       FROM learning_items li
       JOIN standards st ON st.id = li.standard_id
       JOIN languages l ON l.id = li.language_id
       WHERE li.is_approved = 1 AND li.is_published = 1
         AND st.std_number = $1 AND (l.code = $2 OR l.name = $2)
       ORDER BY li.created_at DESC
       LIMIT 20`,
      [stdNumber, langCode]
    )
    const enriched = []
    for (const item of items) {
      const options = item.item_type === 'GK Question'
        ? await pgAll('SELECT id, option_text FROM learning_item_options WHERE learning_item_id = $1 ORDER BY id', [Number(item.id)])
        : []
      enriched.push({ ...item, options })
    }
    return res.json({ items: enriched })
  }

  const items = db
    .prepare(`
      SELECT li.id, li.title, li.item_type, li.body, li.source, li.news_date,
             st.std_number, l.code AS language_code, l.name AS language_name
      FROM learning_items li
      JOIN standards st ON st.id = li.standard_id
      JOIN languages l ON l.id = li.language_id
      WHERE li.is_approved = 1 AND li.is_published = 1
        AND st.std_number = ? AND (l.code = ? OR l.name = ?)
      ORDER BY li.created_at DESC
      LIMIT 20
    `)
    .all(stdNumber, langCode, langCode)

  const getOpts = db.prepare('SELECT id, option_text FROM learning_item_options WHERE learning_item_id = ? ORDER BY id')
  const enriched = items.map((item) => ({
    ...item,
    options: item.item_type === 'GK Question' ? getOpts.all(item.id) : [],
  }))
  return res.json({ items: enriched })
})

// Server-side answer check via normalized learning_item_options table
router.post('/check-answer', async (req, res) => {
  const itemId = Number(req.body?.item_id)
  const optionId = Number(req.body?.option_id)
  if (!Number.isInteger(itemId) || !Number.isInteger(optionId)) {
    return res.status(400).json({ error: 'item_id and option_id are required.' })
  }

  if (isPgConfigured()) {
    const sid = await resolveStudentIdPg(req.user, req.body?.student_id)
    const opt = await pgGet(
      `SELECT o.is_correct
       FROM learning_item_options o
       JOIN learning_items li ON li.id = o.learning_item_id
       WHERE o.id = $1 AND o.learning_item_id = $2 AND li.is_approved = 1 AND li.is_published = 1`,
      [optionId, itemId]
    )
    if (!opt) return res.status(404).json({ error: 'Option not found.' })
    const correct = opt.is_correct === 1 || opt.is_correct === true
    if (correct && sid) {
      await pgQuery(
        `INSERT INTO learning_progress (student_id, gk_correct, updated_at)
         VALUES ($1, 1, NOW()::TEXT)
         ON CONFLICT (student_id) DO UPDATE SET gk_correct = learning_progress.gk_correct + 1, updated_at = NOW()::TEXT`,
        [sid]
      )
    }
    return res.json({ correct })
  }

  const sid = resolveStudentId(req.user, req.body?.student_id)
  const opt = db
    .prepare(`
      SELECT o.is_correct
      FROM learning_item_options o
      JOIN learning_items li ON li.id = o.learning_item_id
      WHERE o.id = ? AND o.learning_item_id = ? AND li.is_approved = 1 AND li.is_published = 1
    `)
    .get(optionId, itemId)
  if (!opt) return res.status(404).json({ error: 'Option not found.' })

  const correct = opt.is_correct === 1
  if (correct && sid) {
    db.prepare(`
      INSERT INTO learning_progress (student_id, gk_correct)
      VALUES (?, 1)
      ON CONFLICT(student_id) DO UPDATE SET gk_correct = gk_correct + 1, updated_at = datetime('now')
    `).run(sid)
  }
  return res.json({ correct })
})

// Abacus Academy (8 progressive levels + accuracy & improvement tracking)
router.get('/abacus/levels', async (_req, res) => {
  if (isPgConfigured()) {
    return res.json({ levels: await pgAll('SELECT * FROM abacus_levels ORDER BY level_no') })
  }
  return res.json({ levels: db.prepare('SELECT * FROM abacus_levels ORDER BY level_no').all() })
})

router.post('/abacus/attempts', async (req, res) => {
  const levelNo = Number(req.body?.level_no || 1)
  const attempted = Math.max(1, Math.min(200, Number(req.body?.questions_attempted || 1)))
  const correct = Math.max(0, Math.min(attempted, Number(req.body?.correct_answers || 0)))
  const incorrect = attempted - correct
  const duration = Math.max(1, Math.min(3600, Number(req.body?.duration_seconds || 1)))

  if (isPgConfigured()) {
    const sid = await resolveStudentIdPg(req.user, req.body?.student_id)
    if (!sid) return res.status(403).json({ error: 'Valid linked student required.' })
    const lvl = await pgGet('SELECT id FROM abacus_levels WHERE level_no = $1', [levelNo])
    if (!lvl) return res.status(400).json({ error: 'Invalid abacus level.' })
    await pgQuery(
      `INSERT INTO abacus_attempts (student_id, level_id, questions_attempted, correct_answers, incorrect_answers, duration_seconds)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [sid, Number(lvl.id), attempted, correct, incorrect, duration]
    )
    if (correct > 0) {
      await pgQuery(
        `INSERT INTO learning_progress (student_id, maths_stars, updated_at)
         VALUES ($1, $2, NOW()::TEXT)
         ON CONFLICT (student_id) DO UPDATE SET maths_stars = learning_progress.maths_stars + $2, updated_at = NOW()::TEXT`,
        [sid, correct]
      )
    }
    return res.status(201).json({ ok: true, accuracy: Math.round((correct / attempted) * 100) })
  }

  const sid = resolveStudentId(req.user, req.body?.student_id)
  if (!sid) return res.status(403).json({ error: 'Valid linked student required.' })
  const lvl = db.prepare('SELECT id FROM abacus_levels WHERE level_no = ?').get(levelNo)
  if (!lvl) return res.status(400).json({ error: 'Invalid abacus level.' })

  db.prepare(`
    INSERT INTO abacus_attempts (student_id, level_id, questions_attempted, correct_answers, incorrect_answers, duration_seconds)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(sid, lvl.id, attempted, correct, incorrect, duration)

  if (correct > 0) {
    db.prepare(`
      INSERT INTO learning_progress (student_id, maths_stars)
      VALUES (?, ?)
      ON CONFLICT(student_id) DO UPDATE SET maths_stars = maths_stars + ?, updated_at = datetime('now')
    `).run(sid, correct, correct)
  }

  return res.status(201).json({ ok: true, accuracy: Math.round((correct / attempted) * 100) })
})

router.get('/abacus/history', async (req, res) => {
  if (isPgConfigured()) {
    const sid = await resolveStudentIdPg(req.user, req.query.student_id)
    if (!sid) return res.json({ history: [] })
    const rows = await pgAll(
      `SELECT a.*, l.level_no, l.title AS level_title,
              ROUND((a.correct_answers::numeric / NULLIF(a.questions_attempted, 0)) * 100, 1)::float8 AS accuracy_pct
       FROM abacus_attempts a
       JOIN abacus_levels l ON l.id = a.level_id
       WHERE a.student_id = $1
       ORDER BY a.created_at DESC
       LIMIT 20`,
      [sid]
    )
    return res.json({ history: rows })
  }

  const sid = resolveStudentId(req.user, req.query.student_id)
  if (!sid) return res.json({ history: [] })
  const rows = db
    .prepare(`
      SELECT a.*, l.level_no, l.title AS level_title,
             ROUND((CAST(a.correct_answers AS REAL) / a.questions_attempted) * 100, 1) AS accuracy_pct
      FROM abacus_attempts a
      JOIN abacus_levels l ON l.id = a.level_id
      WHERE a.student_id = ?
      ORDER BY a.created_at DESC
      LIMIT 20
    `)
    .all(sid)
  return res.json({ history: rows })
})

// Student Progress & Writing Submissions
router.get('/progress', async (req, res) => {
  if (isPgConfigured()) {
    const sid = await resolveStudentIdPg(req.user, req.query.student_id)
    if (!sid) return res.json({ progress: { maths_stars: 0, gk_correct: 0, writing_draft: '' } })
    const row = await pgGet('SELECT maths_stars, gk_correct, writing_draft FROM learning_progress WHERE student_id = $1', [sid])
    return res.json({ progress: row || { maths_stars: 0, gk_correct: 0, writing_draft: '' } })
  }
  const sid = resolveStudentId(req.user, req.query.student_id)
  if (!sid) return res.json({ progress: { maths_stars: 0, gk_correct: 0, writing_draft: '' } })
  const row = db.prepare('SELECT maths_stars, gk_correct, writing_draft FROM learning_progress WHERE student_id = ?').get(sid)
  return res.json({ progress: row || { maths_stars: 0, gk_correct: 0, writing_draft: '' } })
})

router.put('/progress', async (req, res) => {
  const addStars = Math.min(Math.max(Number(req.body?.add_stars || 0), 0), 5)
  const draft = typeof req.body?.writing_draft === 'string' ? req.body.writing_draft.slice(0, 4000) : null

  if (isPgConfigured()) {
    const sid = await resolveStudentIdPg(req.user, req.body?.student_id)
    if (!sid) return res.status(403).json({ error: 'Valid linked student required.' })
    const existing = await pgGet('SELECT 1 FROM learning_progress WHERE student_id = $1', [sid])
    if (!existing) {
      await pgQuery('INSERT INTO learning_progress (student_id, maths_stars, writing_draft, updated_at) VALUES ($1, $2, $3, NOW()::TEXT)', [sid, addStars, draft ?? ''])
    } else {
      await pgQuery(
        `UPDATE learning_progress
         SET maths_stars = maths_stars + $1,
             writing_draft = COALESCE($2, writing_draft),
             updated_at = NOW()::TEXT
         WHERE student_id = $3`,
        [addStars, draft, sid]
      )
    }
    const updated = await pgGet('SELECT maths_stars, gk_correct, writing_draft FROM learning_progress WHERE student_id = $1', [sid])
    return res.json({ progress: updated })
  }

  const sid = resolveStudentId(req.user, req.body?.student_id)
  if (!sid) return res.status(403).json({ error: 'Valid linked student required.' })
  const existing = db.prepare('SELECT 1 FROM learning_progress WHERE student_id = ?').get(sid)
  if (!existing) {
    db.prepare('INSERT INTO learning_progress (student_id, maths_stars, writing_draft) VALUES (?, ?, ?)').run(sid, addStars, draft ?? '')
  } else {
    db.prepare(`
      UPDATE learning_progress
      SET maths_stars = maths_stars + ?,
          writing_draft = COALESCE(?, writing_draft),
          updated_at = datetime('now')
      WHERE student_id = ?
    `).run(addStars, draft, sid)
  }
  const updated = db.prepare('SELECT maths_stars, gk_correct, writing_draft FROM learning_progress WHERE student_id = ?').get(sid)
  return res.json({ progress: updated })
})

router.post('/writing', async (req, res) => {
  const langCode = String(req.body?.language_code || 'en')
  const prompt = String(req.body?.prompt || '').trim().slice(0, 300)
  const content = String(req.body?.content || '').trim().slice(0, 4000)
  const wordCount = content.split(/\s+/).filter(Boolean).length

  if (isPgConfigured()) {
    const sid = await resolveStudentIdPg(req.user, req.body?.student_id)
    if (!sid) return res.status(403).json({ error: 'Valid linked student required.' })
    const lang = await pgGet('SELECT id FROM languages WHERE code = $1', [langCode])
    if (!lang || !content) return res.status(400).json({ error: 'Content and language required.' })
    const row = await pgGet(
      'INSERT INTO writing_submissions (student_id, language_id, prompt, content, word_count) VALUES ($1, $2, $3, $4, $5) RETURNING id',
      [sid, lang.id, prompt, content, wordCount]
    )
    return res.status(201).json({ id: row?.id, word_count: wordCount })
  }

  const sid = resolveStudentId(req.user, req.body?.student_id)
  if (!sid) return res.status(403).json({ error: 'Valid linked student required.' })
  const lang = db.prepare('SELECT id FROM languages WHERE code = ?').get(langCode)
  if (!lang || !content) return res.status(400).json({ error: 'Content and language required.' })
  const r = db
    .prepare('INSERT INTO writing_submissions (student_id, language_id, prompt, content, word_count) VALUES (?, ?, ?, ?, ?)')
    .run(sid, lang.id, prompt, content, wordCount)
  return res.status(201).json({ id: r.lastInsertRowid, word_count: wordCount })
})

router.get('/writing', async (req, res) => {
  if (isPgConfigured()) {
    if (req.user.role === 'Admin' || req.user.role === 'Teacher') {
      const rows = await pgAll(`
        SELECT w.*, s.full_name AS student_name, l.name AS language_name
        FROM writing_submissions w
        JOIN students s ON s.id = w.student_id
        JOIN languages l ON l.id = w.language_id
        ORDER BY w.created_at DESC LIMIT 50
      `)
      return res.json({ submissions: rows })
    }
    const sid = await resolveStudentIdPg(req.user, req.query.student_id)
    if (!sid) return res.json({ submissions: [] })
    const rows = await pgAll(
      `SELECT w.*, l.name AS language_name
       FROM writing_submissions w JOIN languages l ON l.id = w.language_id
       WHERE w.student_id = $1 ORDER BY w.created_at DESC`,
      [sid]
    )
    return res.json({ submissions: rows })
  }

  const sid = resolveStudentId(req.user, req.query.student_id)
  if (req.user.role === 'Admin' || req.user.role === 'Teacher') {
    const rows = db
      .prepare(`
        SELECT w.*, s.full_name AS student_name, l.name AS language_name
        FROM writing_submissions w
        JOIN students s ON s.id = w.student_id
        JOIN languages l ON l.id = w.language_id
        ORDER BY w.created_at DESC LIMIT 50
      `)
      .all()
    return res.json({ submissions: rows })
  }
  if (!sid) return res.json({ submissions: [] })
  const rows = db
    .prepare(`
      SELECT w.*, l.name AS language_name
      FROM writing_submissions w JOIN languages l ON l.id = w.language_id
      WHERE w.student_id = ? ORDER BY w.created_at DESC
    `)
    .all(sid)
  return res.json({ submissions: rows })
})

// Admin & Teacher content management (Teacher creates drafts; ONLY Admin approves/publishes!)
router.get('/manage', requireRole('Admin', 'Teacher'), async (_req, res) => {
  if (isPgConfigured()) {
    const items = await pgAll(`
      SELECT li.*, st.std_number, l.name AS language_name, u.full_name AS author_name
      FROM learning_items li
      JOIN standards st ON st.id = li.standard_id
      JOIN languages l ON l.id = li.language_id
      JOIN users u ON u.id = li.created_by
      ORDER BY li.created_at DESC
    `)
    return res.json({ items })
  }
  const items = db
    .prepare(`
      SELECT li.*, st.std_number, l.name AS language_name, u.full_name AS author_name
      FROM learning_items li
      JOIN standards st ON st.id = li.standard_id
      JOIN languages l ON l.id = li.language_id
      JOIN users u ON u.id = li.created_by
      ORDER BY li.created_at DESC
    `)
    .all()
  return res.json({ items })
})

router.post('/manage', requireRole('Admin', 'Teacher'), async (req, res) => {
  const b = req.body || {}
  const title = String(b.title || '').trim()
  const itemType = String(b.item_type || '')

  if (isPgConfigured()) {
    const stdRow = await pgGet('SELECT id FROM standards WHERE std_number = $1', [Number(b.standard)])
    const langRow = await pgGet('SELECT id FROM languages WHERE name = $1 OR code = $1', [String(b.language || '')])
    if (!title || !['News', 'GK Question'].includes(itemType) || !stdRow || !langRow) {
      return res.status(400).json({ error: 'Title, item_type, standard (1–12), and language are required.' })
    }
    const isApproved = req.user.role === 'Admin' ? 1 : 0
    const isPublished = req.user.role === 'Admin' ? 1 : 0
    const approvedBy = req.user.role === 'Admin' ? Number(req.user.id) : null
    const row = await pgGet(
      `INSERT INTO learning_items (title, item_type, standard_id, language_id, body, source, news_date, is_approved, is_published, created_by, approved_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id`,
      [
        title, itemType, stdRow.id, langRow.id,
        itemType === 'News' ? String(b.body || '').trim() : null,
        itemType === 'News' ? String(b.source || '').trim() : null,
        itemType === 'News' ? String(b.news_date || '').trim() : null,
        isApproved, isPublished, Number(req.user.id), approvedBy,
      ]
    )
    if (itemType === 'GK Question') {
      const opts = Array.isArray(b.options) ? b.options : []
      const correctIdx = Number(b.correct_index ?? 0)
      for (let i = 0; i < opts.length; i++) {
        const txt = String(opts[i] || '').trim()
        if (txt) {
          await pgQuery(
            'INSERT INTO learning_item_options (learning_item_id, option_text, is_correct) VALUES ($1, $2, $3)',
            [Number(row.id), txt, i === correctIdx ? 1 : 0]
          )
        }
      }
    }
    logAudit(req.user.id, 'LEARNING_ITEM_CREATE', 'learning_items', row.id, `${itemType}: ${title}`)
    return res.status(201).json({ id: row.id, is_approved: Boolean(isApproved) })
  }

  const stdRow = db.prepare('SELECT id FROM standards WHERE std_number = ?').get(Number(b.standard))
  const langRow = db.prepare('SELECT id FROM languages WHERE name = ? OR code = ?').get(String(b.language || ''), String(b.language || ''))
  if (!title || !['News', 'GK Question'].includes(itemType) || !stdRow || !langRow) {
    return res.status(400).json({ error: 'Title, item_type, standard (1–12), and language are required.' })
  }

  const isApproved = req.user.role === 'Admin' ? 1 : 0
  const isPublished = req.user.role === 'Admin' ? 1 : 0
  const approvedBy = req.user.role === 'Admin' ? req.user.id : null

  const r = db
    .prepare(`
      INSERT INTO learning_items (title, item_type, standard_id, language_id, body, source, news_date, is_approved, is_published, created_by, approved_by)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    .run(
      title,
      itemType,
      stdRow.id,
      langRow.id,
      itemType === 'News' ? String(b.body || '').trim() : null,
      itemType === 'News' ? String(b.source || '').trim() : null,
      itemType === 'News' ? String(b.news_date || '').trim() : null,
      isApproved,
      isPublished,
      req.user.id,
      approvedBy
    )

  if (itemType === 'GK Question') {
    const opts = Array.isArray(b.options) ? b.options : []
    const correctIdx = Number(b.correct_index ?? 0)
    const addOpt = db.prepare('INSERT INTO learning_item_options (learning_item_id, option_text, is_correct) VALUES (?, ?, ?)')
    for (let i = 0; i < opts.length; i++) {
      const txt = String(opts[i] || '').trim()
      if (txt) addOpt.run(r.lastInsertRowid, txt, i === correctIdx ? 1 : 0)
    }
  }

  logAudit(req.user.id, 'LEARNING_ITEM_CREATE', 'learning_items', r.lastInsertRowid, `${itemType}: ${title}`)
  return res.status(201).json({ id: r.lastInsertRowid, is_approved: Boolean(isApproved) })
})

router.patch('/manage/:id/approve', requireRole('Admin'), async (req, res) => {
  const id = Number(req.params.id)
  if (isPgConfigured()) {
    await pgQuery('UPDATE learning_items SET is_approved = 1, is_published = 1, approved_by = $1 WHERE id = $2', [Number(req.user.id), id])
    logAudit(req.user.id, 'LEARNING_ITEM_APPROVE', 'learning_items', id, 'Approved & published')
    return res.json({ ok: true })
  }
  db.prepare('UPDATE learning_items SET is_approved = 1, is_published = 1, approved_by = ? WHERE id = ?').run(req.user.id, id)
  logAudit(req.user.id, 'LEARNING_ITEM_APPROVE', 'learning_items', id, 'Approved & published')
  return res.json({ ok: true })
})

router.delete('/manage/:id', requireRole('Admin'), async (req, res) => {
  const id = Number(req.params.id)
  if (isPgConfigured()) {
    await pgQuery('DELETE FROM learning_items WHERE id = $1', [id])
    logAudit(req.user.id, 'LEARNING_ITEM_DELETE', 'learning_items', id, '')
    return res.json({ ok: true })
  }
  db.prepare('DELETE FROM learning_items WHERE id = ?').run(id)
  logAudit(req.user.id, 'LEARNING_ITEM_DELETE', 'learning_items', id, '')
  return res.json({ ok: true })
})

export default router
