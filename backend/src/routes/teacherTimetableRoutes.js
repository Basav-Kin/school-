import { Router } from 'express'
import { db } from '../db.js'
import { isPgConfigured, pgAll, pgGet, pgQuery } from '../pgDb.js'
import { requireAuth, requireRole } from '../auth.js'
import { getTodayWeekday, sendTelegramAlert } from '../telegramBot.js'

const router = Router()
router.use(requireAuth)

// Strictly Teacher & Admin only — NEVER exposed to students or parents!
router.use(requireRole('Teacher', 'Admin'))

const VALID_DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

// Day-wise automatic timetable (defaults to today's weekday!)
router.get('/timetable/day', async (req, res) => {
  const todayDay = getTodayWeekday()
  const requestedDay = String(req.query.day || (todayDay === 'Sunday' ? 'Monday' : todayDay))
  const day = VALID_DAYS.includes(requestedDay) ? requestedDay : 'Monday'

  if (isPgConfigured()) {
    const rows = req.user.role === 'Teacher'
      ? await pgAll(
          `SELECT t.*, sub.name AS subject_name, st.label AS standard_label,
                  d.name AS division_name, COALESCE(r.name, '') AS room_name, u.full_name AS teacher_name
           FROM timetables t
           JOIN subjects sub ON sub.id = t.subject_id
           JOIN divisions d ON d.id = t.division_id
           JOIN standards st ON st.id = d.standard_id
           LEFT JOIN rooms r ON r.id = t.room_id
           JOIN users u ON u.id = t.teacher_user_id
           WHERE t.teacher_user_id = $1 AND t.day_of_week = $2
           ORDER BY t.start_time`,
          [Number(req.user.id), day]
        )
      : await pgAll(
          `SELECT t.*, sub.name AS subject_name, st.label AS standard_label,
                  d.name AS division_name, COALESCE(r.name, '') AS room_name, u.full_name AS teacher_name
           FROM timetables t
           JOIN subjects sub ON sub.id = t.subject_id
           JOIN divisions d ON d.id = t.division_id
           JOIN standards st ON st.id = d.standard_id
           LEFT JOIN rooms r ON r.id = t.room_id
           JOIN users u ON u.id = t.teacher_user_id
           WHERE t.day_of_week = $1
           ORDER BY t.start_time, u.full_name`,
          [day]
        )
    return res.json({ today: todayDay, selected_day: day, days: VALID_DAYS, periods: rows })
  }

  const rows = req.user.role === 'Teacher'
    ? db.prepare(`
        SELECT t.*, sub.name AS subject_name, st.label AS standard_label,
               d.name AS division_name, r.name AS room_name, u.full_name AS teacher_name
        FROM timetables t
        JOIN subjects sub ON sub.id = t.subject_id
        JOIN divisions d ON d.id = t.division_id
        JOIN standards st ON st.id = d.standard_id
        JOIN rooms r ON r.id = t.room_id
        JOIN users u ON u.id = t.teacher_user_id
        WHERE t.teacher_user_id = ? AND t.day_of_week = ?
        ORDER BY t.start_time
      `).all(req.user.id, day)
    : db.prepare(`
        SELECT t.*, sub.name AS subject_name, st.label AS standard_label,
               d.name AS division_name, r.name AS room_name, u.full_name AS teacher_name
        FROM timetables t
        JOIN subjects sub ON sub.id = t.subject_id
        JOIN divisions d ON d.id = t.division_id
        JOIN standards st ON st.id = d.standard_id
        JOIN rooms r ON r.id = t.room_id
        JOIN users u ON u.id = t.teacher_user_id
        WHERE t.day_of_week = ?
        ORDER BY t.start_time, u.full_name
      `).all(day)

  return res.json({ today: todayDay, selected_day: day, days: VALID_DAYS, periods: rows })
})

router.get('/telegram/settings', requireRole('Teacher'), async (req, res) => {
  const row = isPgConfigured()
    ? await pgGet('SELECT telegram_chat_id, reminder_minutes_before, enabled, updated_at FROM teacher_telegram_settings WHERE teacher_user_id = $1', [Number(req.user.id)])
    : db.prepare('SELECT telegram_chat_id, reminder_minutes_before, enabled, updated_at FROM teacher_telegram_settings WHERE teacher_user_id = ?').get(req.user.id)
  return res.json({
    settings: row || { telegram_chat_id: '', reminder_minutes_before: 10, enabled: 1 },
    bot_configured: Boolean(process.env.TELEGRAM_BOT_TOKEN),
  })
})

router.put('/telegram/settings', requireRole('Teacher'), async (req, res) => {
  const chatId = String(req.body?.telegram_chat_id || '').trim().slice(0, 64)
  const mins = Math.max(1, Math.min(60, Number(req.body?.reminder_minutes_before || 10)))
  const enabled = req.body?.enabled ? 1 : 0
  if (isPgConfigured()) {
    await pgQuery(
      `INSERT INTO teacher_telegram_settings (teacher_user_id, telegram_chat_id, reminder_minutes_before, enabled, updated_at)
       VALUES ($1, $2, $3, $4, NOW()::TEXT)
       ON CONFLICT (teacher_user_id) DO UPDATE SET
         telegram_chat_id = EXCLUDED.telegram_chat_id,
         reminder_minutes_before = EXCLUDED.reminder_minutes_before,
         enabled = EXCLUDED.enabled,
         updated_at = NOW()::TEXT`,
      [Number(req.user.id), chatId, mins, enabled]
    )
    return res.json({ ok: true })
  }
  db.prepare(`
    INSERT INTO teacher_telegram_settings (teacher_user_id, telegram_chat_id, reminder_minutes_before, enabled)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(teacher_user_id) DO UPDATE SET
      telegram_chat_id = excluded.telegram_chat_id,
      reminder_minutes_before = excluded.reminder_minutes_before,
      enabled = excluded.enabled,
      updated_at = datetime('now')
  `).run(req.user.id, chatId, mins, enabled)
  return res.json({ ok: true })
})

router.post('/telegram/test', requireRole('Teacher'), async (req, res) => {
  const nextPeriod = isPgConfigured()
    ? await pgGet(
        `SELECT sub.name AS subject_name, st.label AS standard_label, d.name AS division_name, COALESCE(r.name, '') AS room_name, t.start_time, t.end_time
         FROM timetables t
         JOIN subjects sub ON sub.id = t.subject_id
         JOIN divisions d ON d.id = t.division_id
         JOIN standards st ON st.id = d.standard_id
         LEFT JOIN rooms r ON r.id = t.room_id
         WHERE t.teacher_user_id = $1
         ORDER BY t.start_time LIMIT 1`,
        [Number(req.user.id)]
      )
    : db.prepare(`
        SELECT sub.name AS subject_name, st.label AS standard_label, d.name AS division_name, r.name AS room_name, t.start_time, t.end_time
        FROM timetables t
        JOIN subjects sub ON sub.id = t.subject_id
        JOIN divisions d ON d.id = t.division_id
        JOIN standards st ON st.id = d.standard_id
        JOIN rooms r ON r.id = t.room_id
        WHERE t.teacher_user_id = ?
        ORDER BY t.start_time LIMIT 1
      `).get(req.user.id)

  const text = nextPeriod
    ? `⏰ [Test] Upcoming Class: ${nextPeriod.subject_name} for ${nextPeriod.standard_label}-${nextPeriod.division_name} in ${nextPeriod.room_name} (${nextPeriod.start_time}–${nextPeriod.end_time}).`
    : '⏰ [Test] Smart School AI Telegram Bot reminder is connected for Teachers only.'

  const result = await sendTelegramAlert(req.user.id, text, null)
  return res.json(result)
})

router.get('/telegram/logs', requireRole('Teacher', 'Admin'), async (req, res) => {
  const rows = isPgConfigured()
    ? (req.user.role === 'Admin'
        ? await pgAll('SELECT l.*, u.full_name AS teacher_name FROM telegram_reminder_logs l JOIN users u ON u.id = l.teacher_user_id ORDER BY l.id DESC LIMIT 20')
        : await pgAll('SELECT * FROM telegram_reminder_logs WHERE teacher_user_id = $1 ORDER BY id DESC LIMIT 15', [Number(req.user.id)]))
    : (req.user.role === 'Admin'
        ? db.prepare('SELECT l.*, u.full_name AS teacher_name FROM telegram_reminder_logs l JOIN users u ON u.id = l.teacher_user_id ORDER BY l.id DESC LIMIT 20').all()
        : db.prepare('SELECT * FROM telegram_reminder_logs WHERE teacher_user_id = ? ORDER BY id DESC LIMIT 15').all(req.user.id))
  return res.json({ logs: rows })
})

// Direct App & Browser/Phone Notifications (Teachers ONLY — no Chat ID needed!)
router.get('/notifications', requireRole('Teacher'), async (req, res) => {
  const rows = isPgConfigured()
    ? await pgAll('SELECT * FROM teacher_notifications WHERE teacher_user_id = $1 ORDER BY id DESC LIMIT 25', [Number(req.user.id)])
    : db.prepare('SELECT * FROM teacher_notifications WHERE teacher_user_id = ? ORDER BY id DESC LIMIT 25').all(req.user.id)
  const unreadCount = rows.filter((r) => r.is_read === 0 || r.is_read === false).length
  return res.json({ unread_count: unreadCount, notifications: rows })
})

router.patch('/notifications/:id/read', requireRole('Teacher'), async (req, res) => {
  if (isPgConfigured()) {
    await pgQuery('UPDATE teacher_notifications SET is_read = 1 WHERE id = $1 AND teacher_user_id = $2', [Number(req.params.id), Number(req.user.id)])
    return res.json({ ok: true })
  }
  db.prepare('UPDATE teacher_notifications SET is_read = 1 WHERE id = ? AND teacher_user_id = ?')
    .run(Number(req.params.id), req.user.id)
  return res.json({ ok: true })
})

router.patch('/notifications/read-all', requireRole('Teacher'), async (req, res) => {
  if (isPgConfigured()) {
    await pgQuery('UPDATE teacher_notifications SET is_read = 1 WHERE teacher_user_id = $1', [Number(req.user.id)])
    return res.json({ ok: true })
  }
  db.prepare('UPDATE teacher_notifications SET is_read = 1 WHERE teacher_user_id = ?')
    .run(req.user.id)
  return res.json({ ok: true })
})

router.post('/notifications/test', requireRole('Teacher'), async (req, res) => {
  const nextPeriod = isPgConfigured()
    ? await pgGet(
        `SELECT sub.name AS subject_name, st.label AS standard_label, d.name AS division_name, COALESCE(r.name, '') AS room_name, t.start_time, t.end_time
         FROM timetables t
         JOIN subjects sub ON sub.id = t.subject_id
         JOIN divisions d ON d.id = t.division_id
         JOIN standards st ON st.id = d.standard_id
         LEFT JOIN rooms r ON r.id = t.room_id
         WHERE t.teacher_user_id = $1
         ORDER BY t.start_time LIMIT 1`,
        [Number(req.user.id)]
      )
    : db.prepare(`
        SELECT sub.name AS subject_name, st.label AS standard_label, d.name AS division_name, r.name AS room_name, t.start_time, t.end_time
        FROM timetables t
        JOIN subjects sub ON sub.id = t.subject_id
        JOIN divisions d ON d.id = t.division_id
        JOIN standards st ON st.id = d.standard_id
        JOIN rooms r ON r.id = t.room_id
        WHERE t.teacher_user_id = ?
        ORDER BY t.start_time LIMIT 1
      `).get(req.user.id)

  const body = nextPeriod
    ? `⏰ Upcoming Class (in 10 min): ${nextPeriod.subject_name} for ${nextPeriod.standard_label}-${nextPeriod.division_name} in ${nextPeriod.room_name} (${nextPeriod.start_time}–${nextPeriod.end_time}).`
    : '⏰ Direct app reminder is active for Teachers only!'

  const result = await sendTelegramAlert(req.user.id, body, null)
  return res.json({ ok: true, ...result })
})

export default router
