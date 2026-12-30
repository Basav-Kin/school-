import crypto from 'node:crypto'
import path from 'node:path'
import { Router } from 'express'
import { db } from '../db.js'
import { isPgConfigured, pgAll, pgGet, pgQuery } from '../pgDb.js'
import { logAudit, requireAuth, requireRole } from '../auth.js'
import { publicLookupLimiter, publicWriteLimiter, sanitizeSafeUrl, uploadLimiter } from '../securityMiddleware.js'

const MAX_IMAGE_BYTES = 5 * 1024 * 1024   // 5 MB
const MAX_VIDEO_BYTES = 15 * 1024 * 1024  // 15 MB

const MEDIA_MIME_MAP = new Map([
  ['image/jpeg', { mediaType: 'image', ext: '.jpg', maxBytes: MAX_IMAGE_BYTES }],
  ['image/png', { mediaType: 'image', ext: '.png', maxBytes: MAX_IMAGE_BYTES }],
  ['image/webp', { mediaType: 'image', ext: '.webp', maxBytes: MAX_IMAGE_BYTES }],
  ['image/gif', { mediaType: 'image', ext: '.gif', maxBytes: MAX_IMAGE_BYTES }],
  ['video/mp4', { mediaType: 'video', ext: '.mp4', maxBytes: MAX_VIDEO_BYTES }],
  ['video/webm', { mediaType: 'video', ext: '.webm', maxBytes: MAX_VIDEO_BYTES }],
])

function detectMediaMagic(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return null
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg'
  if (
    buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47 &&
    buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a
  ) return 'image/png'
  if (
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) return 'image/webp'
  const gifHead = buf.subarray(0, 6).toString('ascii')
  if (gifHead === 'GIF87a' || gifHead === 'GIF89a') return 'image/gif'
  if (buf.subarray(4, 8).toString('ascii') === 'ftyp') return 'video/mp4'
  if (buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) return 'video/webm'
  return null
}

function sanitizeCtaUrl(raw, fallback = '#admissions') {
  const val = String(raw ?? '').trim()
  if (!val) return fallback
  if (/^#[a-zA-Z0-9_-]{1,40}$/.test(val)) return val
  const safe = sanitizeSafeUrl(val, { allowEmpty: false, maxLength: 300 })
  return safe || fallback
}

function ensureColumn(table, column, defSql) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name)
  if (!cols.includes(column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${defSql}`)
  }
}

function requireRootAdmin(req, res, next) {
  if (!req.user) return res.status(401).json({ error: 'Authentication required.' })
  if (!req.user.is_root_admin) {
    logAudit(req.user.id, 'ROOT_ONLY_DENIED', 'website_hero', null, `role=${req.user.role}`)
    return res.status(403).json({ error: 'Only the Root Admin can manage hero banner content and media.' })
  }
  return next()
}

export function initWebsiteModule() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS website_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS website_media (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sha256 TEXT NOT NULL,
      original_name TEXT NOT NULL,
      media_type TEXT NOT NULL CHECK (media_type IN ('image', 'video')),
      mime_type TEXT NOT NULL,
      size_bytes INTEGER NOT NULL,
      content_blob BLOB NOT NULL,
      uploaded_by INTEGER,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS website_banners (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      subtitle TEXT DEFAULT '',
      cta_text TEXT DEFAULT 'Apply for Admission',
      image_url TEXT DEFAULT '',
      is_active INTEGER NOT NULL DEFAULT 1,
      sort_order INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS website_announcements (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      body TEXT DEFAULT '',
      category TEXT DEFAULT 'Announcement',
      is_public INTEGER NOT NULL DEFAULT 1,
      created_by INTEGER,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS website_gallery (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      album TEXT DEFAULT 'Campus Life',
      image_url TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS website_enquiries (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ref_no TEXT UNIQUE NOT NULL,
      student_name TEXT NOT NULL,
      parent_name TEXT NOT NULL,
      phone TEXT NOT NULL,
      email TEXT DEFAULT '',
      standard_label TEXT DEFAULT 'Standard 1',
      message TEXT DEFAULT '',
      status TEXT NOT NULL DEFAULT 'New' CHECK (status IN ('New', 'Contacted', 'Interested', 'Application Submitted', 'Approved', 'Rejected')),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `)

  // Safe idempotent schema upgrade for full Root Admin hero control
  ensureColumn('website_banners', 'media_type', "TEXT NOT NULL DEFAULT 'image'")
  ensureColumn('website_banners', 'media_file_id', 'INTEGER')
  ensureColumn('website_banners', 'eyebrow', "TEXT NOT NULL DEFAULT ''")
  ensureColumn('website_banners', 'cta_url', "TEXT NOT NULL DEFAULT '#admissions'")
  ensureColumn('website_banners', 'secondary_cta_text', "TEXT NOT NULL DEFAULT 'Explore Campus'")
  ensureColumn('website_banners', 'secondary_cta_url', "TEXT NOT NULL DEFAULT '#campus'")
  ensureColumn('website_banners', 'duration_sec', 'INTEGER NOT NULL DEFAULT 6')
  ensureColumn('website_banners', 'updated_at', "TEXT NOT NULL DEFAULT ''")
  ensureColumn('website_gallery', 'media_file_id', 'INTEGER')

  const defaults = {
    school_name: 'School ERP',
    slogan: 'Learn Today. Lead Tomorrow.',
    admission_status: 'Open',
    admissions_open: 'true',
    academic_year: '2027–28',
    standards_offered: 'Co-educational English-Medium Primary School (Classes 1–7)',
    mediums_offered: 'English Medium',
    about_text: 'A co-educational English-medium primary school (Classes 1–7) in Pune, Maharashtra, dedicated to strong foundational learning, discipline, creativity and values.',
    principal_message: 'Welcome to our school portal. Our dedicated teachers nurture every child from Class 1 to 7 with curiosity, kindness and excellence.',
    address: '774 Bhawani Peth / Harka Nagar, Rajewadi, Pune, Maharashtra 411042',
    phone: '+91 98765 43210',
    email: 'office@school.edu.in',
    whatsapp: '919876543210',
    office_timings: 'Mon–Sat · 8:00 AM – 2:30 PM',
    maps_url: 'https://maps.google.com/?q=774+Bhawani+Peth+Harka+Nagar+Rajewadi+Pune+411042',
    seo_title: 'School ERP — Pune (411042)',
    seo_description: 'Co-educational English-medium primary school (Classes 1–7) located at 774 Bhawani Peth / Harka Nagar, Rajewadi, Pune, Maharashtra 411042.',
    published: 'true',
    hero_autoplay: 'true',
    hero_slide_seconds: '6',
    hero_video_muted: 'true',
    hero_video_loop: 'true',
    hero_show_toppers_strip: 'true',
    hero_overlay_label: 'Admissions Open for Academic Session',
    hero_default_eyebrow: 'Maharashtra State Board · Academic Year 2027–28',
  }
  const ins = db.prepare('INSERT OR IGNORE INTO website_settings (key, value) VALUES (?, ?)')
  for (const [k, v] of Object.entries(defaults)) ins.run(k, v)

  const bannerCnt = db.prepare('SELECT COUNT(*) AS c FROM website_banners').get().c
  if (bannerCnt === 0) {
    db.prepare(`
      INSERT INTO website_banners (title, subtitle, cta_text, image_url, is_active, sort_order, media_type, cta_url, secondary_cta_text, secondary_cta_url, duration_sec)
      VALUES (?, ?, ?, ?, 1, 1, 'image', '#admissions', 'Explore Campus', '#campus', 6)
    `).run(
      'Admissions Open 2027–28',
      'Co-educational English-Medium Primary School (Classes 1–7) · Bhawani Peth, Pune',
      'Apply for Admission',
      ''
    )
    db.prepare(`
      INSERT INTO website_banners (title, subtitle, cta_text, image_url, is_active, sort_order, media_type, cta_url, secondary_cta_text, secondary_cta_url, duration_sec)
      VALUES (?, ?, ?, ?, 1, 2, 'image', '#admissions', 'Explore Campus', '#campus', 6)
    `).run(
      'Modern Classrooms & Holistic Growth',
      'Abacus, Vedic Maths, Brain Gym, Science Labs, Sports & Cultural Activities',
      'Enquire Now',
      ''
    )
  }

  const annCnt = db.prepare('SELECT COUNT(*) AS c FROM website_announcements').get().c
  if (annCnt === 0) {
    db.prepare('INSERT INTO website_announcements (title, body, category, is_public) VALUES (?, ?, ?, 1)')
      .run('Admission registration started for 2027–28', 'Online admission enquiries are now open for Classes 1 to 7.', 'Admissions')
    db.prepare('INSERT INTO website_announcements (title, body, category, is_public) VALUES (?, ?, ?, 1)')
      .run('Parent orientation programme', 'Parents are warmly invited to our upcoming campus orientation session.', 'Events')
    db.prepare('INSERT INTO website_announcements (title, body, category, is_public) VALUES (?, ?, ?, 1)')
      .run('Annual sports day announcement', 'Preparations have begun for our Annual Sports & Cultural Meet.', 'Activities')
  }
}

function getSettingsMap() {
  const rows = db.prepare('SELECT key, value FROM website_settings').all()
  const out = {}
  for (const r of rows) out[r.key] = r.value
  return out
}

function mapBannerRow(row) {
  const mediaUrl = row.media_file_id ? `/api/website/media/${row.media_file_id}` : (sanitizeSafeUrl(row.image_url, { allowEmpty: true, maxLength: 400 }) || '')
  return {
    id: row.id,
    title: row.title,
    subtitle: row.subtitle || '',
    eyebrow: row.eyebrow || '',
    cta_text: row.cta_text || 'Apply for Admission',
    cta_url: sanitizeCtaUrl(row.cta_url, '#admissions'),
    secondary_cta_text: row.secondary_cta_text ?? 'Explore Campus',
    secondary_cta_url: sanitizeCtaUrl(row.secondary_cta_url, '#campus'),
    media_type: row.media_type === 'video' ? 'video' : 'image',
    media_file_id: row.media_file_id || null,
    image_url: mediaUrl,
    is_active: row.is_active === 1,
    sort_order: Number(row.sort_order || 1),
    duration_sec: Math.min(20, Math.max(3, Number(row.duration_sec || 6))),
    created_at: row.created_at,
  }
}

const router = Router()

// ========== PUBLIC ENDPOINTS (NO LOGIN — ZERO PRIVATE DATA EXPOSED!) ==========

// Stream safe public website photos & videos stored as validated BLOBs
router.get('/media/:id', async (req, res) => {
  const id = Number(req.params.id)
  if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'Invalid media id.' })

  const row = isPgConfigured()
    ? await pgGet('SELECT id, sha256, mime_type, size_bytes, content_blob FROM website_media WHERE id = $1 LIMIT 1', [id]).catch(() => null)
    : db.prepare('SELECT id, sha256, mime_type, size_bytes, content_blob FROM website_media WHERE id = ? LIMIT 1').get(id)
  if (!row || !row.content_blob) return res.status(404).json({ error: 'Media not found.' })

  const mimeMeta = MEDIA_MIME_MAP.get(row.mime_type)
  if (!mimeMeta) return res.status(415).json({ error: 'Unsupported stored media type.' })

  const etag = `"${row.sha256}"`
  if (req.header('If-None-Match') === etag) {
    return res.status(304).end()
  }

  const buf = Buffer.isBuffer(row.content_blob) ? row.content_blob : Buffer.from(row.content_blob)
  const total = buf.length

  res.setHeader('Content-Type', row.mime_type)
  res.setHeader('Content-Disposition', `inline; filename="school-media-${id}${mimeMeta.ext}"`)
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
  res.setHeader('Accept-Ranges', 'bytes')
  res.setHeader('ETag', etag)
  res.setHeader('Cache-Control', 'public, max-age=86400')

  const range = req.header('Range')
  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range.trim())
    if (!match) {
      res.setHeader('Content-Range', `bytes */${total}`)
      return res.status(416).end()
    }
    const start = match[1] ? Number(match[1]) : 0
    const end = match[2] ? Number(match[2]) : total - 1
    if (!Number.isInteger(start) || !Number.isInteger(end) || start > end || start >= total) {
      res.setHeader('Content-Range', `bytes */${total}`)
      return res.status(416).end()
    }
    const safeEnd = Math.min(end, total - 1)
    const chunk = buf.subarray(start, safeEnd + 1)
    res.status(206)
    res.setHeader('Content-Range', `bytes ${start}-${safeEnd}/${total}`)
    res.setHeader('Content-Length', String(chunk.length))
    return res.end(chunk)
  }

  res.setHeader('Content-Length', String(total))
  return res.end(buf)
})

router.get('/public', async (_req, res) => {
  if (isPgConfigured()) {
    const sRows = await pgAll('SELECT key, value FROM website_settings').catch(() => [])
    const settings = {}
    for (const r of sRows) settings[r.key] = r.value
    const banners = (await pgAll('SELECT * FROM website_banners WHERE is_active = TRUE ORDER BY sort_order ASC, id ASC').catch(() => [])).map(mapBannerRow)
    const announcements = await pgAll('SELECT id, title, body, category, created_at FROM website_announcements WHERE is_public = TRUE ORDER BY id DESC LIMIT 10').catch(() => [])
    const gallery = (await pgAll('SELECT id, title, album, image_url, media_file_id, created_at FROM website_gallery ORDER BY id DESC LIMIT 24').catch(() => [])).map((g) => ({
      id: g.id, title: g.title, album: g.album,
      image_url: g.media_file_id ? `/api/website/media/${g.media_file_id}` : (sanitizeSafeUrl(g.image_url, { allowEmpty: true, maxLength: 400 }) || ''),
      created_at: g.created_at,
    }))
    const counts = await pgGet(`
      SELECT
        (SELECT COUNT(*)::int FROM students WHERE status = 'Active') AS students,
        (SELECT COUNT(*)::int FROM users u JOIN roles r ON r.id = u.role_id WHERE r.name = 'Teacher' AND u.is_active = TRUE) AS teachers,
        (SELECT COUNT(*)::int FROM divisions) AS classes,
        (SELECT COALESCE(SUM(total_copies), 0)::int FROM library_books) AS library_books
    `).catch(() => ({ students: 0, teachers: 0, classes: 0, library_books: 0 }))
    const upcomingEvents = await pgAll(
      `SELECT id, title, event_type, event_date, COALESCE(description, '') AS description
       FROM school_events WHERE event_date >= CURRENT_DATE - INTERVAL '1 day'
       ORDER BY event_date ASC LIMIT 6`
    ).catch(() => [])
    return res.json({ settings, banners, announcements, gallery, stats: counts, upcoming_events: upcomingEvents })
  }
  const settings = getSettingsMap()
  const banners = db
    .prepare('SELECT * FROM website_banners WHERE is_active = 1 ORDER BY sort_order ASC, id ASC')
    .all()
    .map(mapBannerRow)
  const announcements = db.prepare('SELECT id, title, body, category, created_at FROM website_announcements WHERE is_public = 1 ORDER BY id DESC LIMIT 10').all()
  const gallery = db
    .prepare('SELECT id, title, album, image_url, media_file_id, created_at FROM website_gallery ORDER BY id DESC LIMIT 24')
    .all()
    .map((g) => ({
      id: g.id,
      title: g.title,
      album: g.album,
      image_url: g.media_file_id ? `/api/website/media/${g.media_file_id}` : (sanitizeSafeUrl(g.image_url, { allowEmpty: true, maxLength: 400 }) || ''),
      created_at: g.created_at,
    }))

  const safeCount = (sql) => {
    try { return Number(db.prepare(sql).get()?.c || 0) } catch { return 0 }
  }
  const stats = {
    students: safeCount("SELECT COUNT(*) AS c FROM students WHERE status = 'Active'"),
    teachers: safeCount("SELECT COUNT(*) AS c FROM users u JOIN roles r ON r.id = u.role_id WHERE r.name = 'Teacher' AND u.is_active = 1"),
    classes: safeCount('SELECT COUNT(*) AS c FROM divisions'),
    library_books: safeCount('SELECT COALESCE(SUM(total_copies), 0) AS c FROM library_books'),
  }

  let upcomingEvents = []
  try {
    upcomingEvents = db
      .prepare(`
        SELECT id, title, event_type, event_date, COALESCE(description, '') AS description
        FROM school_events
        WHERE event_date >= date('now', '-1 day')
        ORDER BY event_date ASC
        LIMIT 6
      `)
      .all()
  } catch { upcomingEvents = [] }

  return res.json({ settings, banners, announcements, gallery, stats, upcoming_events: upcomingEvents })
})

// Public admission enquiry status lookup by reference number (no personal contact info leaked)
router.get('/enquiry/:refNo', publicLookupLimiter, async (req, res) => {
  const refNo = String(req.params.refNo || '').trim().toUpperCase().slice(0, 32)
  if (!/^ENQ-\d{4}-\d{4}$/.test(refNo)) {
    return res.status(400).json({ error: 'Enter a valid reference number (e.g. ENQ-2026-1234).' })
  }
  const row = isPgConfigured()
    ? await pgGet('SELECT ref_no, standard_label, status, created_at FROM website_enquiries WHERE UPPER(ref_no) = $1 LIMIT 1', [refNo])
    : db.prepare('SELECT ref_no, standard_label, status, created_at FROM website_enquiries WHERE UPPER(ref_no) = ? LIMIT 1').get(refNo)
  if (!row) return res.status(404).json({ error: 'No admission enquiry found with that reference number.' })
  return res.json({ enquiry: row })
})

router.post('/enquiry', publicWriteLimiter, async (req, res) => {
  // Silent honeypot blocks automated form-spam bots without alerting them
  if (String(req.body?.website_url || '').trim().length > 0) {
    return res.status(201).json({
      ok: true,
      ref_no: `ENQ-${new Date().getFullYear()}-0000`,
      message: 'Thank you! Your admission enquiry has been received.',
    })
  }
  const studentName = String(req.body?.student_name || '').trim().slice(0, 120)
  const parentName = String(req.body?.parent_name || '').trim().slice(0, 120)
  const phone = String(req.body?.phone || '').trim().slice(0, 24)
  const email = String(req.body?.email || '').trim().slice(0, 120)
  const standardLabel = String(req.body?.standard_label || 'Standard 1').trim().slice(0, 40)
  const message = String(req.body?.message || '').trim().slice(0, 400)

  const phoneDigits = phone.replace(/\D/g, '')
  if (!studentName || !parentName || phoneDigits.length < 7 || phoneDigits.length > 15) {
    return res.status(400).json({ error: 'Student name, parent name, and valid phone number are required.' })
  }
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return res.status(400).json({ error: 'Please enter a valid email address.' })
  }

  const refNo = `ENQ-${new Date().getFullYear()}-${crypto.randomInt(1000, 9999)}`
  let id
  if (isPgConfigured()) {
    const row = await pgGet(
      `INSERT INTO website_enquiries (ref_no, student_name, parent_name, phone, email, standard_label, message, status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'New') RETURNING id`,
      [refNo, studentName, parentName, phone, email, standardLabel, message]
    )
    id = Number(row?.id)
  } else {
    const r = db.prepare(`
      INSERT INTO website_enquiries (ref_no, student_name, parent_name, phone, email, standard_label, message, status)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'New')
    `).run(refNo, studentName, parentName, phone, email, standardLabel, message)
    id = Number(r.lastInsertRowid)
  }

  return res.status(201).json({
    ok: true,
    id,
    ref_no: refNo,
    message: `Thank you! Your admission enquiry reference number is ${refNo}. Our school office will contact you shortly.`,
  })
})

// ========== ADMIN / ROOT ADMIN CMS ENDPOINTS ==========
router.use(requireAuth, requireRole('Admin'))

// Upload verified photo/video BLOB directly into database (Root Admin only)
router.post('/media/upload', requireRootAdmin, uploadLimiter, async (req, res) => {
  const rawBuf = req.body
  if (!Buffer.isBuffer(rawBuf) || rawBuf.length === 0) {
    return res.status(400).json({ error: 'Unsupported or empty media file. Allowed: JPG, PNG, WebP, GIF (max 5 MB) or MP4, WebM (max 15 MB).' })
  }

  const declaredMime = String(req.header('Content-Type') || '').split(';')[0].trim().toLowerCase()
  const detectedMime = detectMediaMagic(rawBuf)
  if (!detectedMime || !MEDIA_MIME_MAP.has(detectedMime)) {
    logAudit(req.user.id, 'WEBSITE_MEDIA_REJECTED', 'website_media', null, `invalid signature declared=${declaredMime}`)
    return res.status(400).json({ error: 'Invalid file signature. Only genuine JPG, PNG, WebP, GIF, MP4, and WebM files are allowed.' })
  }
  if (declaredMime && declaredMime !== detectedMime) {
    logAudit(req.user.id, 'WEBSITE_MEDIA_REJECTED', 'website_media', null, `mime mismatch declared=${declaredMime} detected=${detectedMime}`)
    return res.status(400).json({ error: 'File content does not match the declared file type.' })
  }

  const meta = MEDIA_MIME_MAP.get(detectedMime)
  if (rawBuf.length > meta.maxBytes) {
    const mb = Math.round(meta.maxBytes / (1024 * 1024))
    return res.status(413).json({ error: `${meta.mediaType === 'video' ? 'Video' : 'Photo'} must be ${mb} MB or smaller.` })
  }

  let originalName = 'media'
  try {
    originalName = decodeURIComponent(String(req.header('X-File-Name') || 'media'))
  } catch {}
  originalName = path.basename(originalName).replace(/[^\w.\- ]/g, '_').slice(0, 120) || `media${meta.ext}`

  const sha256 = crypto.createHash('sha256').update(rawBuf).digest('hex')

  // Deduplicate identical uploads safely
  const existing = isPgConfigured()
    ? await pgGet('SELECT id, original_name, media_type, mime_type, size_bytes, created_at FROM website_media WHERE sha256 = $1 AND mime_type = $2 LIMIT 1', [sha256, detectedMime]).catch(() => null)
    : db.prepare('SELECT id, original_name, media_type, mime_type, size_bytes, created_at FROM website_media WHERE sha256 = ? AND mime_type = ? LIMIT 1').get(sha256, detectedMime)
  if (existing) {
    return res.status(200).json({
      ok: true,
      reused: true,
      media: {
        ...existing,
        url: `/api/website/media/${existing.id}`,
      },
    })
  }

  let id
  if (isPgConfigured()) {
    const r = await pgGet(
      `INSERT INTO website_media (sha256, original_name, media_type, mime_type, size_bytes, content_blob, uploaded_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
      [sha256, originalName, meta.mediaType, detectedMime, rawBuf.length, rawBuf, req.user.id]
    )
    id = Number(r?.id)
  } else {
    const r = db
      .prepare(`
        INSERT INTO website_media (sha256, original_name, media_type, mime_type, size_bytes, content_blob, uploaded_by)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `)
      .run(sha256, originalName, meta.mediaType, detectedMime, rawBuf.length, rawBuf, req.user.id)
    id = Number(r.lastInsertRowid)
  }
  logAudit(req.user.id, 'WEBSITE_MEDIA_UPLOAD', 'website_media', id, `${meta.mediaType} ${detectedMime} ${rawBuf.length}B`)
  return res.status(201).json({
    ok: true,
    media: {
      id,
      original_name: originalName,
      media_type: meta.mediaType,
      mime_type: detectedMime,
      size_bytes: rawBuf.length,
      url: `/api/website/media/${id}`,
    },
  })
})

router.get('/media', requireRootAdmin, async (_req, res) => {
  const rows = (isPgConfigured()
    ? await pgAll('SELECT id, original_name, media_type, mime_type, size_bytes, sha256, created_at FROM website_media ORDER BY id DESC LIMIT 100').catch(() => [])
    : db.prepare('SELECT id, original_name, media_type, mime_type, size_bytes, sha256, created_at FROM website_media ORDER BY id DESC LIMIT 100').all()
  ).map((m) => ({ ...m, url: `/api/website/media/${m.id}` }))
  return res.json({ media: rows })
})

router.delete('/media/:id', requireRootAdmin, async (req, res) => {
  const id = Number(req.params.id)
  if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'Invalid media id.' })
  if (isPgConfigured()) {
    await pgQuery("UPDATE website_banners SET media_file_id = NULL, media_type = 'image' WHERE media_file_id = $1", [id]).catch(() => {})
    await pgQuery('UPDATE website_gallery SET media_file_id = NULL WHERE media_file_id = $1', [id]).catch(() => {})
    await pgQuery('DELETE FROM website_media WHERE id = $1', [id]).catch(() => {})
  } else {
    db.prepare("UPDATE website_banners SET media_file_id = NULL, media_type = 'image' WHERE media_file_id = ?").run(id)
    db.prepare('UPDATE website_gallery SET media_file_id = NULL WHERE media_file_id = ?').run(id)
    db.prepare('DELETE FROM website_media WHERE id = ?').run(id)
  }
  logAudit(req.user.id, 'WEBSITE_MEDIA_DELETE', 'website_media', id, 'deleted')
  return res.json({ ok: true })
})

router.get('/settings', async (_req, res) => {
  if (isPgConfigured()) {
    const rows = await pgAll('SELECT key, value FROM website_settings').catch(() => [])
    const settings = {}
    for (const r of rows) settings[r.key] = r.value
    return res.json({ settings })
  }
  return res.json({ settings: getSettingsMap() })
})

router.put('/settings', requireRootAdmin, async (req, res) => {
  const input = req.body?.settings || req.body || {}
  if (isPgConfigured()) {
    for (const [k, v] of Object.entries(input)) {
      const key = String(k).slice(0, 60)
      const val = key === 'maps_url'
        ? (sanitizeSafeUrl(v, { allowEmpty: true, maxLength: 400 }) ?? '')
        : String(v ?? '').slice(0, 2000)
      await pgQuery(
        `INSERT INTO website_settings (key, value, updated_at) VALUES ($1, $2, NOW()::TEXT)
         ON CONFLICT(key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()::TEXT`,
        [key, val]
      )
    }
    if (Object.prototype.hasOwnProperty.call(input, 'admission_status')) {
      await pgQuery(
        `INSERT INTO website_settings (key, value, updated_at) VALUES ('admissions_open', $1, NOW()::TEXT)
         ON CONFLICT(key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()::TEXT`,
        [input.admission_status === 'Closed' ? 'false' : 'true']
      )
    }
    logAudit(req.user.id, 'WEBSITE_SETTINGS_UPDATE', 'website_settings', null, Object.keys(input).join(','))
    const rows = await pgAll('SELECT key, value FROM website_settings').catch(() => [])
    const settings = {}
    for (const r of rows) settings[r.key] = r.value
    return res.json({ ok: true, settings })
  }
  const upsert = db.prepare(`
    INSERT INTO website_settings (key, value, updated_at) VALUES (?, ?, datetime('now'))
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')
  `)
  for (const [k, v] of Object.entries(input)) {
    const key = String(k).slice(0, 60)
    const val = key === 'maps_url'
      ? (sanitizeSafeUrl(v, { allowEmpty: true, maxLength: 400 }) ?? '')
      : String(v ?? '').slice(0, 2000)
    upsert.run(key, val)
  }
  // Keep legacy admission_status and admissions_open flags synchronized
  if (Object.prototype.hasOwnProperty.call(input, 'admission_status')) {
    upsert.run('admissions_open', input.admission_status === 'Closed' ? 'false' : 'true')
  }
  logAudit(req.user.id, 'WEBSITE_SETTINGS_UPDATE', 'website_settings', null, Object.keys(input).join(','))
  return res.json({ ok: true, settings: getSettingsMap() })
})

router.get('/banners', async (_req, res) => {
  const rows = (isPgConfigured()
    ? await pgAll('SELECT * FROM website_banners ORDER BY sort_order ASC, id ASC').catch(() => [])
    : db.prepare('SELECT * FROM website_banners ORDER BY sort_order ASC, id ASC').all()
  ).map(mapBannerRow)
  res.json({ banners: rows })
})

function validateBannerMediaInput(body) {
  const rawFileId = body.media_file_id ? Number(body.media_file_id) : null
  if (rawFileId !== null) {
    if (!Number.isInteger(rawFileId) || rawFileId <= 0) {
      return { error: 'Invalid media file id.' }
    }
    const stored = db.prepare('SELECT id, media_type FROM website_media WHERE id = ? LIMIT 1').get(rawFileId)
    if (!stored) return { error: 'Selected database media file no longer exists.' }
    return { mediaFileId: stored.id, mediaType: stored.media_type, imageUrl: `/api/website/media/${stored.id}` }
  }
  const safeImageUrl = sanitizeSafeUrl(body.image_url, { allowEmpty: true, maxLength: 400 })
  if (safeImageUrl === null) {
    return { error: 'Invalid media URL. Upload a file or use an https://, http://, or relative / path.' }
  }
  const mediaType = body.media_type === 'video' ? 'video' : 'image'
  return { mediaFileId: null, mediaType, imageUrl: safeImageUrl }
}

router.post('/banners', requireRootAdmin, async (req, res) => {
  const b = req.body || {}
  const title = String(b.title || '').trim().slice(0, 140)
  if (!title) return res.status(400).json({ error: 'Banner title is required.' })
  if (isPgConfigured()) {
    const safeImageUrl = sanitizeSafeUrl(b.image_url, { allowEmpty: true, maxLength: 400 })
    if (safeImageUrl === null) return res.status(400).json({ error: 'Invalid media URL.' })
    const maxSort = Number((await pgGet('SELECT COALESCE(MAX(sort_order), 0) AS m FROM website_banners').catch(() => null))?.m || 0)
    const sortOrder = b.sort_order !== undefined && b.sort_order !== '' ? Number(b.sort_order) : maxSort + 1
    const r = await pgGet(
      `INSERT INTO website_banners (title, subtitle, cta_text, image_url, is_active, sort_order)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
      [title, String(b.subtitle || '').slice(0, 300), String(b.cta_text || 'Apply for Admission').slice(0, 60), safeImageUrl, b.is_active !== false && b.is_active !== 0, Number.isFinite(sortOrder) ? sortOrder : maxSort + 1]
    )
    logAudit(req.user.id, 'WEBSITE_BANNER_ADD', 'website_banners', r?.id, title)
    return res.status(201).json({ ok: true, id: Number(r?.id) })
  }
  const media = validateBannerMediaInput(b)
  if (media.error) return res.status(400).json({ error: media.error })

  const maxSort = Number(db.prepare('SELECT COALESCE(MAX(sort_order), 0) AS m FROM website_banners').get()?.m || 0)
  const sortOrder = b.sort_order !== undefined && b.sort_order !== '' ? Number(b.sort_order) : maxSort + 1
  const durationSec = Math.min(20, Math.max(3, Number(b.duration_sec || 6)))

  const r = db.prepare(`
    INSERT INTO website_banners
      (title, subtitle, eyebrow, cta_text, cta_url, secondary_cta_text, secondary_cta_url, media_type, media_file_id, image_url, is_active, sort_order, duration_sec, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
  `).run(
    title,
    String(b.subtitle || '').slice(0, 300),
    String(b.eyebrow || '').slice(0, 120),
    String(b.cta_text || 'Apply for Admission').slice(0, 60),
    sanitizeCtaUrl(b.cta_url, '#admissions'),
    String(b.secondary_cta_text ?? 'Explore Campus').slice(0, 60),
    sanitizeCtaUrl(b.secondary_cta_url, '#campus'),
    media.mediaType,
    media.mediaFileId,
    media.imageUrl,
    b.is_active === false || b.is_active === 0 ? 0 : 1,
    Number.isFinite(sortOrder) ? sortOrder : maxSort + 1,
    Number.isFinite(durationSec) ? durationSec : 6
  )
  logAudit(req.user.id, 'WEBSITE_BANNER_ADD', 'website_banners', r.lastInsertRowid, `${title} (${media.mediaType})`)
  res.status(201).json({ ok: true, id: Number(r.lastInsertRowid) })
})

router.put('/banners/:id', requireRootAdmin, (req, res) => {
  const id = Number(req.params.id)
  if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'Invalid banner id.' })
  const existing = db.prepare('SELECT * FROM website_banners WHERE id = ? LIMIT 1').get(id)
  if (!existing) return res.status(404).json({ error: 'Banner not found.' })

  const b = req.body || {}
  const title = b.title !== undefined ? String(b.title).trim().slice(0, 140) : existing.title
  if (!title) return res.status(400).json({ error: 'Banner title is required.' })

  const media = (b.media_file_id !== undefined || b.image_url !== undefined || b.media_type !== undefined)
    ? validateBannerMediaInput({
        media_file_id: b.media_file_id !== undefined ? b.media_file_id : existing.media_file_id,
        image_url: b.image_url !== undefined ? b.image_url : existing.image_url,
        media_type: b.media_type !== undefined ? b.media_type : existing.media_type,
      })
    : { mediaFileId: existing.media_file_id, mediaType: existing.media_type, imageUrl: existing.image_url }
  if (media.error) return res.status(400).json({ error: media.error })

  const durationSec = Math.min(20, Math.max(3, Number(b.duration_sec ?? existing.duration_sec ?? 6)))
  const sortOrder = Number.isFinite(Number(b.sort_order)) ? Number(b.sort_order) : existing.sort_order
  const isActive = b.is_active !== undefined ? (b.is_active === false || b.is_active === 0 ? 0 : 1) : existing.is_active

  db.prepare(`
    UPDATE website_banners
    SET title = ?, subtitle = ?, eyebrow = ?, cta_text = ?, cta_url = ?,
        secondary_cta_text = ?, secondary_cta_url = ?, media_type = ?, media_file_id = ?,
        image_url = ?, is_active = ?, sort_order = ?, duration_sec = ?, updated_at = datetime('now')
    WHERE id = ?
  `).run(
    title,
    b.subtitle !== undefined ? String(b.subtitle).slice(0, 300) : existing.subtitle,
    b.eyebrow !== undefined ? String(b.eyebrow).slice(0, 120) : (existing.eyebrow || ''),
    b.cta_text !== undefined ? String(b.cta_text).slice(0, 60) : existing.cta_text,
    b.cta_url !== undefined ? sanitizeCtaUrl(b.cta_url, '#admissions') : (existing.cta_url || '#admissions'),
    b.secondary_cta_text !== undefined ? String(b.secondary_cta_text).slice(0, 60) : (existing.secondary_cta_text ?? 'Explore Campus'),
    b.secondary_cta_url !== undefined ? sanitizeCtaUrl(b.secondary_cta_url, '#campus') : (existing.secondary_cta_url || '#campus'),
    media.mediaType,
    media.mediaFileId,
    media.imageUrl,
    isActive,
    sortOrder,
    Number.isFinite(durationSec) ? durationSec : 6,
    id
  )
  logAudit(req.user.id, 'WEBSITE_BANNER_UPDATE', 'website_banners', id, `${title} active=${isActive}`)
  res.json({ ok: true })
})

router.patch('/banners/:id/move', requireRootAdmin, (req, res) => {
  const id = Number(req.params.id)
  const dir = req.body?.direction === 'up' ? 'up' : 'down'
  if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'Invalid banner id.' })

  const all = db.prepare('SELECT id, sort_order FROM website_banners ORDER BY sort_order ASC, id ASC').all()
  const idx = all.findIndex((x) => x.id === id)
  if (idx < 0) return res.status(404).json({ error: 'Banner not found.' })
  const swapIdx = dir === 'up' ? idx - 1 : idx + 1
  if (swapIdx < 0 || swapIdx >= all.length) return res.json({ ok: true })

  const temp = all[idx]
  all[idx] = all[swapIdx]
  all[swapIdx] = temp

  const upd = db.prepare('UPDATE website_banners SET sort_order = ? WHERE id = ?')
  all.forEach((item, i) => upd.run(i + 1, item.id))
  logAudit(req.user.id, 'WEBSITE_BANNER_REORDER', 'website_banners', id, dir)
  res.json({ ok: true })
})

router.delete('/banners/:id', requireRootAdmin, async (req, res) => {
  const id = Number(req.params.id)
  if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'Invalid banner id.' })
  if (isPgConfigured()) {
    await pgQuery('DELETE FROM website_banners WHERE id = $1', [id])
  } else {
    db.prepare('DELETE FROM website_banners WHERE id = ?').run(id)
  }
  logAudit(req.user.id, 'WEBSITE_BANNER_DELETE', 'website_banners', id, 'deleted')
  res.json({ ok: true })
})

router.get('/announcements', async (_req, res) => {
  const announcements = isPgConfigured()
    ? await pgAll('SELECT * FROM website_announcements ORDER BY id DESC')
    : db.prepare('SELECT * FROM website_announcements ORDER BY id DESC').all()
  res.json({ announcements })
})

router.post('/announcements', async (req, res) => {
  const b = req.body || {}
  const title = String(b.title || '').trim().slice(0, 160)
  if (!title) return res.status(400).json({ error: 'Announcement title is required.' })
  let id
  if (isPgConfigured()) {
    const row = await pgGet(
      'INSERT INTO website_announcements (title, body, category, is_public) VALUES ($1, $2, $3, $4) RETURNING id',
      [title, String(b.body || '').slice(0, 500), String(b.category || 'Announcement').slice(0, 40), b.is_public !== false]
    )
    id = Number(row?.id)
  } else {
    const r = db.prepare('INSERT INTO website_announcements (title, body, category, is_public, created_by) VALUES (?, ?, ?, ?, ?)')
      .run(title, String(b.body || '').slice(0, 500), String(b.category || 'Announcement').slice(0, 40), b.is_public === false ? 0 : 1, req.user.id)
    id = Number(r.lastInsertRowid)
  }
  logAudit(req.user.id, 'WEBSITE_ANNOUNCEMENT_ADD', 'website_announcements', id, title)
  res.status(201).json({ ok: true, id })
})

router.delete('/announcements/:id', async (req, res) => {
  const id = Number(req.params.id)
  if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'Invalid announcement id.' })
  if (isPgConfigured()) await pgQuery('DELETE FROM website_announcements WHERE id = $1', [id])
  else db.prepare('DELETE FROM website_announcements WHERE id = ?').run(id)
  res.json({ ok: true })
})

router.get('/gallery', async (_req, res) => {
  const rows = (isPgConfigured()
    ? await pgAll('SELECT * FROM website_gallery ORDER BY id DESC').catch(() => [])
    : db.prepare('SELECT * FROM website_gallery ORDER BY id DESC').all()
  ).map((g) => ({
    ...g,
    image_url: g.media_file_id ? `/api/website/media/${g.media_file_id}` : (sanitizeSafeUrl(g.image_url, { allowEmpty: true, maxLength: 400 }) || ''),
  }))
  res.json({ gallery: rows })
})

router.post('/gallery', requireRootAdmin, async (req, res) => {
  const b = req.body || {}
  const title = String(b.title || '').trim().slice(0, 120)
  if (!title) return res.status(400).json({ error: 'Gallery item title is required.' })
  if (isPgConfigured()) {
    const safeImageUrl = sanitizeSafeUrl(b.image_url, { allowEmpty: true, maxLength: 400 })
    if (safeImageUrl === null) return res.status(400).json({ error: 'Invalid gallery image URL.' })
    const r = await pgGet('INSERT INTO website_gallery (title, album, image_url) VALUES ($1, $2, $3) RETURNING id', [title, String(b.album || 'Campus Life').slice(0, 60), safeImageUrl])
    return res.status(201).json({ ok: true, id: Number(r?.id) })
  }

  let mediaFileId = null
  let safeImageUrl = ''
  if (b.media_file_id) {
    const id = Number(b.media_file_id)
    const stored = db.prepare("SELECT id FROM website_media WHERE id = ? AND media_type = 'image' LIMIT 1").get(id)
    if (!stored) return res.status(400).json({ error: 'Selected image was not found in database media.' })
    mediaFileId = stored.id
    safeImageUrl = `/api/website/media/${stored.id}`
  } else {
    safeImageUrl = sanitizeSafeUrl(b.image_url, { allowEmpty: true, maxLength: 400 })
    if (safeImageUrl === null) {
      return res.status(400).json({ error: 'Invalid gallery image URL. Upload a photo or use https://, http://, or a relative / path.' })
    }
  }
  const r = db.prepare('INSERT INTO website_gallery (title, album, image_url, media_file_id) VALUES (?, ?, ?, ?)')
    .run(title, String(b.album || 'Campus Life').slice(0, 60), safeImageUrl, mediaFileId)
  res.status(201).json({ ok: true, id: Number(r.lastInsertRowid) })
})

router.delete('/gallery/:id', requireRootAdmin, async (req, res) => {
  const id = Number(req.params.id)
  if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'Invalid gallery item id.' })
  if (isPgConfigured()) {
    await pgQuery('DELETE FROM website_gallery WHERE id = $1', [id])
  } else {
    db.prepare('DELETE FROM website_gallery WHERE id = ?').run(id)
  }
  res.json({ ok: true })
})

router.get('/enquiries', async (_req, res) => {
  const enquiries = isPgConfigured()
    ? await pgAll('SELECT * FROM website_enquiries ORDER BY id DESC')
    : db.prepare('SELECT * FROM website_enquiries ORDER BY id DESC').all()
  res.json({ enquiries })
})

router.patch('/enquiries/:id', async (req, res) => {
  const id = Number(req.params.id)
  if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'Invalid enquiry id.' })
  const status = String(req.body?.status || '')
  const allowed = ['New', 'Contacted', 'Interested', 'Application Submitted', 'Approved', 'Rejected']
  if (!allowed.includes(status)) return res.status(400).json({ error: 'Invalid status.' })
  if (isPgConfigured()) await pgQuery('UPDATE website_enquiries SET status = $1 WHERE id = $2', [status, id])
  else db.prepare('UPDATE website_enquiries SET status = ? WHERE id = ?').run(status, id)
  logAudit(req.user.id, 'WEBSITE_ENQUIRY_STATUS', 'website_enquiries', id, status)
  res.json({ ok: true, status })
})

router.delete('/enquiries/:id', async (req, res) => {
  const id = Number(req.params.id)
  if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'Invalid enquiry id.' })
  if (isPgConfigured()) await pgQuery('DELETE FROM website_enquiries WHERE id = $1', [id])
  else db.prepare('DELETE FROM website_enquiries WHERE id = ?').run(id)
  logAudit(req.user.id, 'WEBSITE_ENQUIRY_DELETE', 'website_enquiries', id, 'deleted')
  res.json({ ok: true })
})

export default router
