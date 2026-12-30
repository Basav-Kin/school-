import { Router } from 'express'
import { db } from '../db.js'
import { isPgConfigured, pgAll, pgGet, pgQuery } from '../pgDb.js'
import { logAudit, requireAuth, requireRole } from '../auth.js'
import { sanitizeSafeUrl } from '../securityMiddleware.js'

export function initToppersModule() {
  if (isPgConfigured()) return
  db.exec(`
    CREATE TABLE IF NOT EXISTS topper_records (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      student_id INTEGER NOT NULL,
      academic_year_id INTEGER,
      exam_id INTEGER,
      subject_id INTEGER,
      division_id INTEGER,
      category TEXT NOT NULL CHECK (category IN ('Overall', 'Standard', 'Division', 'Subject', 'Examination', 'Improvement', 'Perfect Attendance', 'Achievement')),
      rank_no INTEGER NOT NULL DEFAULT 1,
      total_marks REAL NOT NULL DEFAULT 0,
      max_marks REAL NOT NULL DEFAULT 0,
      percentage REAL NOT NULL DEFAULT 0,
      description TEXT DEFAULT '',
      photo_url TEXT DEFAULT '',
      parent_consent INTEGER NOT NULL DEFAULT 0,
      review_status TEXT NOT NULL DEFAULT 'Pending' CHECK (review_status IN ('Pending', 'Approved', 'Archived')),
      is_published_public INTEGER NOT NULL DEFAULT 0,
      approved_by INTEGER,
      approved_at TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE,
      FOREIGN KEY (academic_year_id) REFERENCES academic_years(id) ON DELETE SET NULL,
      FOREIGN KEY (exam_id) REFERENCES exams(id) ON DELETE SET NULL,
      FOREIGN KEY (subject_id) REFERENCES subjects(id) ON DELETE SET NULL,
      FOREIGN KEY (division_id) REFERENCES divisions(id) ON DELETE SET NULL,
      FOREIGN KEY (approved_by) REFERENCES users(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS topper_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `)

  // Safe migration for per-topper banner toggle
  try {
    db.exec('ALTER TABLE topper_records ADD COLUMN show_in_public_banner INTEGER NOT NULL DEFAULT 1;')
  } catch {}

  const ins = db.prepare('INSERT OR IGNORE INTO topper_settings (key, value) VALUES (?, ?)')
  // Public visibility enabled for now (can be disabled anytime by Root Admin)
  ins.run('public_toppers_enabled', 'true')
  ins.run('public_banner_toppers_enabled', 'true')
  ins.run('internal_visible_to_teachers', 'true')
  ins.run('internal_visible_to_parents', 'true')
  ins.run('min_percentage', '60')
  ins.run('public_show_percentage', 'false')
  ins.run('public_show_photo', 'true')
  ins.run('public_show_class', 'true')
  ins.run('tie_handling', 'shared')
}

function getSettings() {
  const rows = db.prepare('SELECT key, value FROM topper_settings').all()
  const out = {}
  for (const r of rows) out[r.key] = r.value
  return out
}

async function getSettingsPg() {
  const rows = await pgAll('SELECT key, value FROM topper_settings').catch(() => [])
  const out = {}
  for (const r of rows) out[r.key] = r.value
  return out
}

const router = Router()

// ========== PUBLIC WEBSITE ENDPOINT (STRICTLY GATED!) ==========
router.get('/public', async (req, res) => {
  const settings = isPgConfigured() ? await getSettingsPg() : getSettings()
  if (settings.public_toppers_enabled !== 'true') {
    return res.json({ enabled: false, toppers: [], settings: {} })
  }

  const yearId = req.query.academic_year_id ? Number(req.query.academic_year_id) : null
  const category = String(req.query.category || '').trim()
  const showPct = settings.public_show_percentage === 'true'
  const showPhoto = settings.public_show_photo === 'true'
  const showClass = settings.public_show_class === 'true'

  let rawRows
  if (isPgConfigured()) {
    const conds = ["t.review_status = 'Approved'", 't.is_published_public = TRUE', 't.parent_consent = TRUE']
    const params = []
    if (yearId) { params.push(yearId); conds.push(`t.academic_year_id = $${params.length}`) }
    if (category) { params.push(category); conds.push(`t.category = $${params.length}`) }
    rawRows = await pgAll(
      `SELECT t.id, t.category, t.rank_no, t.percentage, t.description, t.photo_url,
              s.full_name AS student_name,
              st.label || '-' || d.name AS class_label,
              ay.name AS academic_year
       FROM topper_records t
       JOIN students s ON s.id = t.student_id
       LEFT JOIN divisions d ON d.id = t.division_id
       LEFT JOIN standards st ON st.id = d.standard_id
       LEFT JOIN academic_years ay ON ay.id = t.academic_year_id
       WHERE ${conds.join(' AND ')}
       ORDER BY t.rank_no ASC, t.percentage DESC`,
      params
    ).catch(() => [])
  } else {
    const conds = ["t.review_status = 'Approved'", 't.is_published_public = 1', 't.parent_consent = 1']
    const params = []
    if (yearId) { conds.push('t.academic_year_id = ?'); params.push(yearId) }
    if (category) { conds.push('t.category = ?'); params.push(category) }
    rawRows = db.prepare(`
      SELECT t.id, t.category, t.rank_no, t.percentage, t.description, t.photo_url,
             t.show_in_public_banner,
             s.full_name AS student_name,
             st.label || '-' || d.name AS class_label,
             ay.name AS academic_year,
             e.name AS exam_name,
             sub.name AS subject_name
      FROM topper_records t
      JOIN students s ON s.id = t.student_id
      LEFT JOIN divisions d ON d.id = t.division_id
      LEFT JOIN standards st ON st.id = d.standard_id
      LEFT JOIN academic_years ay ON ay.id = t.academic_year_id
      LEFT JOIN exams e ON e.id = t.exam_id
      LEFT JOIN subjects sub ON sub.id = t.subject_id
      WHERE ${conds.join(' AND ')}
      ORDER BY t.rank_no ASC, t.percentage DESC
    `).all(...params)
  }

  const rows = rawRows.map((r) => ({
    id: r.id,
    student_name: r.student_name,
    category: r.category,
    rank_no: r.rank_no,
    description: r.description,
    academic_year: r.academic_year,
    exam_name: r.exam_name || null,
    subject_name: r.subject_name || null,
    class_label: showClass ? r.class_label : null,
    percentage: showPct ? r.percentage : null,
    photo_url: showPhoto ? r.photo_url : '',
    show_in_public_banner: Number(r.show_in_public_banner ?? 1) === 1,
  }))

  const bannerEnabled = settings.public_banner_toppers_enabled !== 'false'
  const bannerToppers = bannerEnabled ? rows.filter((r) => r.show_in_public_banner).slice(0, 5) : []

  return res.json({
    enabled: true,
    banner_enabled: bannerEnabled,
    banner_toppers: bannerToppers,
    toppers: rows,
    settings: { show_pct: showPct, show_photo: showPhoto, show_class: showClass, banner_enabled: bannerEnabled },
  })
})

// ========== INTERNAL LOGGED-IN ENDPOINT (All Authorised Roles) ==========
router.use(requireAuth)

router.get('/internal', async (req, res) => {
  const settings = isPgConfigured() ? await getSettingsPg() : getSettings()
  if (req.user.role === 'Teacher' && settings.internal_visible_to_teachers !== 'true') {
    return res.json({ toppers: [], hidden: true })
  }
  if (req.user.role === 'Parent' && settings.internal_visible_to_parents !== 'true') {
    return res.json({ toppers: [], hidden: true })
  }
  const rows = isPgConfigured()
    ? await pgAll(`
        SELECT t.id, t.category, t.rank_no, t.percentage, t.description, t.photo_url,
               s.full_name AS student_name,
               st.label || '-' || d.name AS class_label,
               ay.name AS academic_year
        FROM topper_records t
        JOIN students s ON s.id = t.student_id
        LEFT JOIN divisions d ON d.id = t.division_id
        LEFT JOIN standards st ON st.id = d.standard_id
        LEFT JOIN academic_years ay ON ay.id = t.academic_year_id
        WHERE t.review_status = 'Approved'
        ORDER BY t.rank_no ASC, t.percentage DESC
      `).catch(() => [])
    : db.prepare(`
        SELECT t.id, t.category, t.rank_no, t.percentage, t.total_marks, t.max_marks, t.description, t.photo_url,
               s.full_name AS student_name,
               st.label || '-' || d.name AS class_label,
               ay.name AS academic_year,
               e.name AS exam_name,
               sub.name AS subject_name
        FROM topper_records t
        JOIN students s ON s.id = t.student_id
        LEFT JOIN divisions d ON d.id = t.division_id
        LEFT JOIN standards st ON st.id = d.standard_id
        LEFT JOIN academic_years ay ON ay.id = t.academic_year_id
        LEFT JOIN exams e ON e.id = t.exam_id
        LEFT JOIN subjects sub ON sub.id = t.subject_id
        WHERE t.review_status = 'Approved'
        ORDER BY t.rank_no ASC, t.percentage DESC
      `).all()
  return res.json({ toppers: rows, hidden: false })
})

// ========== ROOT ADMIN / ADMIN MANAGEMENT ENDPOINTS ==========
router.use(requireRole('Admin'))

router.get('/admin/all', async (req, res) => {
  const category = String(req.query.category || '').trim()
  const reviewStatus = String(req.query.review_status || '').trim()
  let rows, settings
  if (isPgConfigured()) {
    const conds = []
    const params = []
    if (category) { params.push(category); conds.push(`t.category = $${params.length}`) }
    if (reviewStatus) { params.push(reviewStatus); conds.push(`t.review_status = $${params.length}`) }
    rows = await pgAll(`
      SELECT t.*, s.full_name AS student_name, s.reg_no, st.label || '-' || d.name AS class_label,
             ay.name AS academic_year, e.name AS exam_name, sub.name AS subject_name
      FROM topper_records t
      JOIN students s ON s.id = t.student_id
      LEFT JOIN divisions d ON d.id = t.division_id LEFT JOIN standards st ON st.id = d.standard_id
      LEFT JOIN academic_years ay ON ay.id = t.academic_year_id LEFT JOIN exams e ON e.id = t.exam_id
      LEFT JOIN subjects sub ON sub.id = t.subject_id
      ${conds.length ? `WHERE ${conds.join(' AND ')}` : ''}
      ORDER BY t.rank_no ASC, t.percentage DESC, t.id DESC
    `, params).catch(() => [])
    settings = await getSettingsPg()
  } else {
    const conds = []
    const params = []
    if (category) { conds.push('t.category = ?'); params.push(category) }
    if (reviewStatus) { conds.push('t.review_status = ?'); params.push(reviewStatus) }
    rows = db.prepare(`
      SELECT t.*, s.full_name AS student_name, s.reg_no,
             st.label || '-' || d.name AS class_label, ay.name AS academic_year,
             e.name AS exam_name, sub.name AS subject_name
      FROM topper_records t
      JOIN students s ON s.id = t.student_id
      LEFT JOIN divisions d ON d.id = t.division_id LEFT JOIN standards st ON st.id = d.standard_id
      LEFT JOIN academic_years ay ON ay.id = t.academic_year_id LEFT JOIN exams e ON e.id = t.exam_id
      LEFT JOIN subjects sub ON sub.id = t.subject_id
      ${conds.length ? `WHERE ${conds.join(' AND ')}` : ''}
      ORDER BY t.rank_no ASC, t.percentage DESC, t.id DESC
    `).all(...params)
    settings = getSettings()
  }

  const publicEnabled = settings.public_toppers_enabled === 'true'
  const bannerEnabled = settings.public_banner_toppers_enabled !== 'false'
  const approvedRows = rows.filter((r) => r.review_status === 'Approved')
  const isTrue = (v) => v === true || Number(v) === 1
  const liveBannerCount = (publicEnabled && bannerEnabled)
    ? approvedRows.filter((r) => isTrue(r.parent_consent) && isTrue(r.is_published_public) && Number(r.show_in_public_banner ?? 1) === 1).length
    : 0
  const missingConsentCount = approvedRows.filter((r) => !isTrue(r.parent_consent)).length
  const missingPublishCount = approvedRows.filter((r) => isTrue(r.parent_consent) && !isTrue(r.is_published_public)).length

  return res.json({
    toppers: rows,
    settings,
    hero_readiness: {
      public_enabled: publicEnabled, banner_enabled: bannerEnabled, approved_count: approvedRows.length,
      live_banner_count: liveBannerCount, missing_consent_count: missingConsentCount, missing_publish_count: missingPublishCount,
    },
  })
})

// Automatic Topper Calculation from verified exam_marks (supports shared ranks for ties!)
router.post('/admin/calculate', async (req, res) => {
  if (isPgConfigured()) {
    const settings = await getSettingsPg()
    const minPct = Number(settings.min_percentage || 60)
    const activeYearId = (await pgGet('SELECT id FROM academic_years WHERE is_active = TRUE ORDER BY id DESC LIMIT 1').catch(() => null))?.id || 1
    const totals = await pgAll(`
      SELECT em.student_id, MAX(se.division_id) AS division_id,
             SUM(em.marks_obtained) AS total_marks, SUM(em.max_marks) AS max_marks,
             ROUND((SUM(em.marks_obtained::numeric) / NULLIF(SUM(em.max_marks::numeric), 0) * 100), 2) AS percentage
      FROM exam_marks em
      LEFT JOIN student_enrollments se ON se.student_id = em.student_id AND se.status = 'Active'
      GROUP BY em.student_id
      HAVING ROUND((SUM(em.marks_obtained::numeric) / NULLIF(SUM(em.max_marks::numeric), 0) * 100), 2) >= $1
      ORDER BY percentage DESC
    `, [minPct]).catch(() => [])
    let created = 0, currentRank = 0, prevPct = null
    for (let i = 0; i < totals.length; i += 1) {
      const row = totals[i]
      if (prevPct === null || Number(row.percentage) < prevPct) { currentRank = i + 1; prevPct = Number(row.percentage) }
      const dup = await pgGet("SELECT id FROM topper_records WHERE student_id = $1 AND academic_year_id = $2 AND category = 'Overall' AND review_status != 'Archived' LIMIT 1", [row.student_id, activeYearId])
      if (dup) continue
      await pgQuery(`
        INSERT INTO topper_records (student_id, academic_year_id, division_id, category, rank_no, percentage, description, review_status, is_published_public)
        VALUES ($1, $2, $3, 'Overall', $4, $5, $6, 'Pending', FALSE)
      `, [row.student_id, activeYearId, row.division_id || null, currentRank, Number(row.percentage), `Auto-calculated Overall Rank #${currentRank}`])
      created += 1
    }
    logAudit(req.user.id, 'TOPPERS_CALCULATE', 'topper_records', null, `created=${created} min_pct=${minPct}`)
    return res.json({ ok: true, created, evaluated: totals.length })
  }
  const settings = getSettings()
  const minPct = Number(settings.min_percentage || 60)
  const activeYearId = db.prepare('SELECT id FROM academic_years WHERE is_active = 1 ORDER BY id DESC LIMIT 1').get()?.id || 1

  const totals = db.prepare(`
    SELECT em.student_id, se.division_id,
           SUM(em.marks_obtained) AS total_marks,
           SUM(em.max_marks) AS max_marks,
           ROUND(SUM(CAST(em.marks_obtained AS REAL)) / NULLIF(SUM(em.max_marks), 0) * 100, 2) AS percentage
    FROM exam_marks em
    LEFT JOIN student_enrollments se ON se.student_id = em.student_id AND se.status = 'Active'
    GROUP BY em.student_id
    HAVING percentage >= ?
    ORDER BY percentage DESC
  `).all(minPct)

  let created = 0
  let currentRank = 0
  let prevPct = null
  const ins = db.prepare(`
    INSERT INTO topper_records (
      student_id, academic_year_id, division_id, category, rank_no,
      total_marks, max_marks, percentage, description, review_status, is_published_public
    ) VALUES (?, ?, ?, 'Overall', ?, ?, ?, ?, ?, 'Pending', 0)
  `)
  for (let i = 0; i < totals.length; i += 1) {
    const row = totals[i]
    // Shared rank on tie!
    if (prevPct === null || row.percentage < prevPct) {
      currentRank = i + 1
      prevPct = row.percentage
    }
    const dup = db.prepare("SELECT id FROM topper_records WHERE student_id = ? AND academic_year_id = ? AND category = 'Overall' AND review_status != 'Archived' LIMIT 1")
      .get(row.student_id, activeYearId)
    if (dup) continue
    ins.run(row.student_id, activeYearId, row.division_id || null, currentRank, row.total_marks, row.max_marks, row.percentage, `Auto-calculated Overall Rank #${currentRank}`)
    created += 1
  }

  logAudit(req.user.id, 'TOPPERS_CALCULATE', 'topper_records', null, `created=${created} min_pct=${minPct}`)
  return res.json({ ok: true, created, evaluated: totals.length })
})

// Manual Achievement / Topper creation
router.post('/admin/add', async (req, res) => {
  const b = req.body || {}
  const sid = Number(b.student_id)
  if (!Number.isInteger(sid)) return res.status(400).json({ error: 'Valid student required.' })
  const allowedCats = ['Overall', 'Standard', 'Division', 'Subject', 'Examination', 'Improvement', 'Perfect Attendance', 'Achievement']
  const cat = allowedCats.includes(b.category) ? b.category : 'Achievement'
  const safePhotoUrl = sanitizeSafeUrl(b.photo_url, { allowEmpty: true, maxLength: 400 })
  if (safePhotoUrl === null) {
    return res.status(400).json({ error: 'Invalid photo URL. Use https://, http://, or a relative / path.' })
  }
  if (isPgConfigured()) {
    const enrollment = await pgGet("SELECT division_id, academic_year_id FROM student_enrollments WHERE student_id = $1 AND status = 'Active' LIMIT 1", [sid]).catch(() => null)
    const r = await pgGet(`
      INSERT INTO topper_records (student_id, academic_year_id, division_id, category, rank_no, percentage, description, photo_url, parent_consent, review_status, is_published_public)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'Pending', FALSE) RETURNING id
    `, [sid, enrollment?.academic_year_id || 1, enrollment?.division_id || null, cat, Number(b.rank_no || 1), Number(b.percentage || 0), String(b.description || '').slice(0, 300), safePhotoUrl, Boolean(b.parent_consent)])
    logAudit(req.user.id, 'TOPPER_ADD', 'topper_records', r?.id, `student=${sid} cat=${cat}`)
    return res.status(201).json({ ok: true, id: Number(r?.id) })
  }
  const enrollment = db.prepare("SELECT division_id, academic_year_id FROM student_enrollments WHERE student_id = ? AND status = 'Active' LIMIT 1").get(sid)
  const r = db.prepare(`
    INSERT INTO topper_records (
      student_id, academic_year_id, division_id, category, rank_no, percentage,
      description, photo_url, parent_consent, review_status, is_published_public
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'Pending', 0)
  `).run(
    sid,
    enrollment?.academic_year_id || 1,
    enrollment?.division_id || null,
    cat,
    Number(b.rank_no || 1),
    Number(b.percentage || 0),
    String(b.description || '').slice(0, 300),
    safePhotoUrl,
    b.parent_consent ? 1 : 0
  )
  logAudit(req.user.id, 'TOPPER_ADD', 'topper_records', r.lastInsertRowid, `student=${sid} cat=${cat}`)
  return res.status(201).json({ ok: true, id: Number(r.lastInsertRowid) })
})

// Approve / Archive / Toggle Parent Consent / Publish Publicly (STRICT Root Admin check for public publishing!)
router.patch('/admin/:id', async (req, res) => {
  const id = Number(req.params.id)
  if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'Invalid topper record id.' })
  if (isPgConfigured()) {
    const row = await pgGet('SELECT * FROM topper_records WHERE id = $1', [id])
    if (!row) return res.status(404).json({ error: 'Topper record not found.' })
    const reviewStatus = ['Pending', 'Approved', 'Archived'].includes(req.body?.review_status) ? req.body.review_status : row.review_status
    const parentConsent = req.body?.parent_consent !== undefined ? Boolean(req.body.parent_consent) : Boolean(row.parent_consent)
    let isPub = req.body?.is_published_public !== undefined ? Boolean(req.body.is_published_public) : Boolean(row.is_published_public)
    if ((isPub || req.body?.show_in_public_banner !== undefined) && !req.user.is_root_admin) {
      return res.status(403).json({ error: 'Only Root Admin can change public website topper settings.' })
    }
    if (req.body?.is_published_public === true && !parentConsent) {
      return res.status(400).json({ error: 'Parent/guardian consent must be confirmed before publishing a minor publicly.' })
    }
    if (reviewStatus !== 'Approved' || !parentConsent) isPub = false
    const allowedCats = ['Overall', 'Standard', 'Division', 'Subject', 'Examination', 'Improvement', 'Perfect Attendance', 'Achievement']
    const nextCategory = req.body?.category !== undefined && allowedCats.includes(req.body.category) ? req.body.category : row.category
    const nextRank = req.body?.rank_no !== undefined && Number.isFinite(Number(req.body.rank_no)) && Number(req.body.rank_no) >= 1 ? Math.floor(Number(req.body.rank_no)) : Number(row.rank_no)
    const nextPct = req.body?.percentage !== undefined && Number.isFinite(Number(req.body.percentage)) ? Math.min(100, Math.max(0, Number(req.body.percentage))) : Number(row.percentage)
    const nextDesc = req.body?.description !== undefined ? String(req.body.description).slice(0, 300) : row.description
    let nextPhoto = row.photo_url
    if (req.body?.photo_url !== undefined) {
      const safe = sanitizeSafeUrl(req.body.photo_url, { allowEmpty: true, maxLength: 400 })
      if (safe === null) return res.status(400).json({ error: 'Invalid photo URL.' })
      nextPhoto = safe
    }
    await pgQuery(
      `UPDATE topper_records SET review_status = $1, parent_consent = $2, is_published_public = $3, category = $4, rank_no = $5, percentage = $6, description = $7, photo_url = $8 WHERE id = $9`,
      [reviewStatus, parentConsent, isPub, nextCategory, nextRank, nextPct, nextDesc, nextPhoto, id]
    )
    logAudit(req.user.id, 'TOPPER_UPDATE', 'topper_records', id, `status=${reviewStatus} consent=${parentConsent} public=${isPub}`)
    return res.json({ ok: true, id, review_status: reviewStatus, parent_consent: parentConsent ? 1 : 0, is_published_public: isPub ? 1 : 0, category: nextCategory, rank_no: nextRank, percentage: nextPct })
  }
  const row = db.prepare('SELECT * FROM topper_records WHERE id = ?').get(id)
  if (!row) return res.status(404).json({ error: 'Topper record not found.' })

  const reviewStatus = ['Pending', 'Approved', 'Archived'].includes(req.body?.review_status) ? req.body.review_status : row.review_status
  const parentConsent = req.body?.parent_consent !== undefined ? (req.body.parent_consent ? 1 : 0) : row.parent_consent
  let isPub = req.body?.is_published_public !== undefined ? (req.body.is_published_public ? 1 : 0) : row.is_published_public
  const showBanner = req.body?.show_in_public_banner !== undefined
    ? (req.body.show_in_public_banner ? 1 : 0)
    : Number(row.show_in_public_banner ?? 1)

  if ((isPub === 1 || req.body?.show_in_public_banner !== undefined) && !req.user.is_root_admin) {
    return res.status(403).json({ error: 'Only Root Admin can change public website topper settings.' })
  }
  if (req.body?.is_published_public === true && parentConsent !== 1) {
    return res.status(400).json({ error: 'Parent/guardian consent must be confirmed before publishing a minor publicly.' })
  }
  if (reviewStatus !== 'Approved' || parentConsent !== 1) isPub = 0

  let safePatchPhoto = null
  if (req.body?.photo_url !== undefined) {
    safePatchPhoto = sanitizeSafeUrl(req.body.photo_url, { allowEmpty: true, maxLength: 400 })
    if (safePatchPhoto === null) {
      return res.status(400).json({ error: 'Invalid photo URL. Use https://, http://, or a relative / path.' })
    }
  }

  const allowedCats = ['Overall', 'Standard', 'Division', 'Subject', 'Examination', 'Improvement', 'Perfect Attendance', 'Achievement']
  const nextCategory = req.body?.category !== undefined && allowedCats.includes(req.body.category)
    ? req.body.category
    : row.category
  const nextRank = req.body?.rank_no !== undefined && Number.isFinite(Number(req.body.rank_no)) && Number(req.body.rank_no) >= 1
    ? Math.floor(Number(req.body.rank_no))
    : row.rank_no
  const nextPct = req.body?.percentage !== undefined && Number.isFinite(Number(req.body.percentage))
    ? Math.min(100, Math.max(0, Number(req.body.percentage)))
    : row.percentage

  db.prepare(`
    UPDATE topper_records
    SET review_status = ?, parent_consent = ?, is_published_public = ?, show_in_public_banner = ?,
        category = ?, rank_no = ?, percentage = ?,
        description = COALESCE(?, description),
        photo_url = COALESCE(?, photo_url),
        approved_by = CASE WHEN ? = 'Approved' THEN ? ELSE approved_by END,
        approved_at = CASE WHEN ? = 'Approved' THEN datetime('now') ELSE approved_at END
    WHERE id = ?
  `).run(
    reviewStatus, parentConsent, isPub, showBanner,
    nextCategory, nextRank, nextPct,
    req.body?.description !== undefined ? String(req.body.description).slice(0, 300) : null,
    safePatchPhoto,
    reviewStatus, req.user.id,
    reviewStatus, id
  )

  logAudit(req.user.id, 'TOPPER_UPDATE', 'topper_records', id, `status=${reviewStatus} consent=${parentConsent} public=${isPub} banner=${showBanner} rank=${nextRank} pct=${nextPct}`)
  return res.json({
    ok: true, id,
    review_status: reviewStatus,
    parent_consent: parentConsent,
    is_published_public: isPub,
    show_in_public_banner: showBanner,
    category: nextCategory,
    rank_no: nextRank,
    percentage: nextPct,
  })
})

// Settings (Root Admin ONLY!)
router.put('/admin/settings', async (req, res) => {
  if (!req.user.is_root_admin) {
    return res.status(403).json({ error: 'Only Root Admin can change public publication settings.' })
  }
  const input = req.body?.settings || req.body || {}
  if (isPgConfigured()) {
    for (const [k, v] of Object.entries(input)) {
      await pgQuery(
        `INSERT INTO topper_settings (key, value, updated_at) VALUES ($1, $2, NOW()::TEXT)
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()::TEXT`,
        [String(k).slice(0, 60), String(v).slice(0, 120)]
      )
    }
    logAudit(req.user.id, 'TOPPERS_SETTINGS_UPDATE', 'topper_settings', null, JSON.stringify(input))
    return res.json({ ok: true, settings: await getSettingsPg() })
  }
  const upsert = db.prepare(`
    INSERT INTO topper_settings (key, value, updated_at) VALUES (?, ?, datetime('now'))
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')
  `)
  for (const [k, v] of Object.entries(input)) {
    upsert.run(String(k).slice(0, 60), String(v).slice(0, 120))
  }
  logAudit(req.user.id, 'TOPPERS_SETTINGS_UPDATE', 'topper_settings', null, JSON.stringify(input))
  return res.json({ ok: true, settings: getSettings() })
})

export default router
