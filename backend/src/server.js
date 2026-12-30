import path from 'node:path'
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import express from 'express'
import helmet from 'helmet'
import cors from 'cors'
import cookieParser from 'cookie-parser'
import { COOKIE_NAME, requireAuth, requireRole } from './auth.js'
import {
  adaptiveBurstGuard,
  aiLimiter,
  authBurstLimiter,
  buildLimiter,
  createCsrfOriginGuard,
  globalIpLimiter,
  healthLimiter,
  requestSanitizerMiddleware,
  securityHeadersMiddleware,
} from './securityMiddleware.js'
import { initDb } from './db.js'
import { initAcademyPlus } from './academyPlusDb.js'
import { initExtras } from './extrasDb.js'
import { initBuildPlan } from './buildPlanDb.js'
import { initTelegramReminders, startTelegramScheduler } from './telegramBot.js'
import { initRootAdmin } from './rootAdmin.js'
import authRoutes from './routes/authRoutes.js'
import erpRoutes from './routes/erpRoutes.js'
import learningRoutes from './routes/learningRoutes.js'
import fileRoutes from './routes/fileRoutes.js'
import academyPlusRoutes from './routes/academyPlusRoutes.js'
import extrasRoutes from './routes/extrasRoutes.js'
import aiSuiteRoutes from './routes/aiSuiteRoutes.js'
import buildPlanRoutes from './routes/buildPlanRoutes.js'
import teacherTimetableRoutes from './routes/teacherTimetableRoutes.js'
import rootAdminRoutes from './routes/rootAdminRoutes.js'
import staffRoutes, { initStaffModule } from './routes/staffRoutes.js'
import timetableRoutes, { initTimetableModule } from './routes/timetableRoutes.js'
import calendarPlatformRoutes, { initCalendarPlatform } from './routes/calendarPlatformRoutes.js'
import { initNormalizationLayer } from './normalizeDb.js'
import attendanceMgmtRoutes, { initAttendanceMgmt } from './routes/attendanceMgmtRoutes.js'
import studentMgmtRoutes, { initStudentMgmt } from './routes/studentMgmtRoutes.js'
import teacherAssignmentRoutes, { initTeacherAssignments } from './routes/teacherAssignmentRoutes.js'
import teacherPortalRoutes, { initTeacherPortal } from './routes/teacherPortalRoutes.js'
import quizMgmtRoutes, { initQuizMgmt } from './routes/quizMgmtRoutes.js'
import websiteRoutes, { initWebsiteModule } from './routes/websiteRoutes.js'
import toppersRoutes, { initToppersModule } from './routes/toppersRoutes.js'
import examMgmtRoutes, { initExamMgmt } from './routes/examMgmtRoutes.js'
import parentRoutes, { initParentModule } from './routes/parentRoutes.js'
import securityRoutes, { initSecurityModule } from './routes/securityRoutes.js'
import { checkPgHealth, ensurePgBootstrap, isPgConfigured } from './pgDb.js'

if (!isPgConfigured()) {
  initDb()
  initRootAdmin()
  initExtras()
  initStaffModule()
  initTimetableModule()
  initCalendarPlatform()
  initAttendanceMgmt()
  initStudentMgmt()
  initTeacherAssignments()
  initTeacherPortal()
  initQuizMgmt()
  initWebsiteModule()
  initToppersModule()
  initExamMgmt()
  initParentModule()
  initSecurityModule()
  initAcademyPlus()
  initBuildPlan()
  initTelegramReminders()
  initNormalizationLayer()
}
startTelegramScheduler()

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const app = express()
const PORT = Number(process.env.PORT || 3000)
const rawAppOrigins = []
if (process.env.APP_URL) {
  try {
    const appOrigin = new URL(process.env.APP_URL.trim()).origin
    rawAppOrigins.push(appOrigin)
    if (appOrigin.includes('://ais-dev-')) {
      rawAppOrigins.push(appOrigin.replace('://ais-dev-', '://ais-pre-'))
    } else if (appOrigin.includes('://ais-pre-')) {
      rawAppOrigins.push(appOrigin.replace('://ais-pre-', '://ais-dev-'))
    }
  } catch {}
}
const ALLOWED_ORIGINS = Array.from(
  new Set(
    [
      ...String(process.env.FRONTEND_ORIGIN || 'http://localhost:3000,http://localhost:5173').split(','),
      ...rawAppOrigins,
    ]
      .map((o) => {
        const clean = o.trim().replace(/\/+$/, '')
        if (!clean) return ''
        try { return new URL(clean).origin } catch { return clean }
      })
      .filter(Boolean)
  )
)

app.set('trust proxy', 1)
app.disable('x-powered-by')
app.use(
  helmet({
    frameguard: false,
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
        fontSrc: ["'self'", 'https://fonts.gstatic.com', 'https:', 'data:'],
        imgSrc: ["'self'", 'data:', 'blob:', 'https:'],
        mediaSrc: ["'self'", 'blob:', 'https:'],
        connectSrc: ["'self'", ...ALLOWED_ORIGINS],
        objectSrc: ["'none'"],
        baseUri: ["'none'"],
        formAction: ["'self'"],
        frameAncestors: ["'self'", 'https://aistudio.google.com', 'https://*.google.com', 'https://*.run.app'],
        upgradeInsecureRequests: null,
      },
    },
  })
)

app.use(securityHeadersMiddleware)
app.use(adaptiveBurstGuard)

app.use(
  cors((req, cb) => {
    const corsOpts = {
      origin: true,
      credentials: true,
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With', 'X-File-Name', 'Range'],
    }
    const origin = req.header('Origin')
    if (!origin) return cb(null, corsOpts)
    const cleanOrigin = origin.replace(/\/+$/, '')
    const fwdHost = String(req.header('X-Forwarded-Host') || '').split(',')[0].trim().toLowerCase()
    const rawHost = String(req.header('Host') || '').split(',')[0].trim().toLowerCase()
    let originHost = ''
    try { originHost = new URL(cleanOrigin).host.toLowerCase() } catch {}
    if (
      ALLOWED_ORIGINS.includes(cleanOrigin) ||
      (fwdHost && originHost === fwdHost) ||
      (rawHost && originHost === rawHost)
    ) {
      return cb(null, corsOpts)
    }
    return cb(Object.assign(new Error('Not allowed by CORS'), { statusCode: 403 }))
  })
)

app.use(cookieParser())
app.use('/api', globalIpLimiter)
app.use(createCsrfOriginGuard(ALLOWED_ORIGINS, COOKIE_NAME))

// Strict default JSON cap (256 KB) blocks large-body memory DoS; larger caps scoped ONLY to authenticated uploads
const defaultJsonParser = express.json({ limit: '256kb', strict: true })
const uploadJsonParser = express.json({ limit: '8mb', strict: true })
const profileJsonParser = express.json({ limit: '1mb', strict: true })
const heroMediaRawParser = express.raw({
  type: ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'video/mp4', 'video/webm'],
  limit: '16mb',
})
app.use((req, res, next) => {
  if (req.method === 'POST' && req.path === '/api/website/media/upload') {
    return heroMediaRawParser(req, res, next)
  }
  if (req.method === 'POST' && req.path === '/api/files/upload') {
    return uploadJsonParser(req, res, next)
  }
  if (req.path.startsWith('/api/root-admin/')) {
    return profileJsonParser(req, res, next)
  }
  return defaultJsonParser(req, res, next)
})
app.use(requestSanitizerMiddleware)

const apiLimiter = buildLimiter({
  windowMs: 60 * 1000,
  max: 240,
  message: 'Too many requests. Please slow down.',
})

app.get('/api/health', healthLimiter, async (_req, res) => {
  if (isPgConfigured()) {
    const status = await checkPgHealth()
    if (!status.connected) {
      return res.status(503).json({ status: 'error', app: 'School ERP', db: 'postgres', error: status.error || 'Database unreachable' })
    }
    return res.json({ status: 'ok', app: 'School ERP', db: 'postgres', latency_ms: status.latency_ms })
  }
  return res.json({ status: 'ok', app: 'School ERP', db: 'sqlite' })
})
app.get('/api/health/db', healthLimiter, requireAuth, requireRole('Admin'), async (_req, res) => {
  const status = await checkPgHealth()
  return res.status(status.connected ? 200 : 503).json(status)
})
app.use('/api/auth', authBurstLimiter, authRoutes)
app.use('/api/erp', apiLimiter, erpRoutes)
app.use('/api/learning', apiLimiter, learningRoutes)
app.use('/api/files', apiLimiter, fileRoutes)
app.use('/api/plus', apiLimiter, academyPlusRoutes)
app.use('/api/extras', apiLimiter, extrasRoutes)
app.use('/api/ai', aiLimiter, aiSuiteRoutes)
app.use('/api/plan', apiLimiter, buildPlanRoutes)
app.use('/api/teacher', apiLimiter, teacherTimetableRoutes)
app.use('/api/root-admin', apiLimiter, rootAdminRoutes)
app.use('/api/staff-mgmt', apiLimiter, staffRoutes)
app.use('/api/timetable-mgmt', apiLimiter, timetableRoutes)
app.use('/api/calendar-platform', apiLimiter, calendarPlatformRoutes)
app.use('/api/attendance-mgmt', apiLimiter, attendanceMgmtRoutes)
app.use('/api/student-mgmt', apiLimiter, studentMgmtRoutes)
app.use('/api/teacher-assignments', apiLimiter, teacherAssignmentRoutes)
app.use('/api/teacher-portal', apiLimiter, teacherPortalRoutes)
app.use('/api/quiz-mgmt', apiLimiter, quizMgmtRoutes)
app.use('/api/website', apiLimiter, websiteRoutes)
app.use('/api/toppers', apiLimiter, toppersRoutes)
app.use('/api/exam-mgmt', apiLimiter, examMgmtRoutes)
app.use('/api/parent', apiLimiter, parentRoutes)
app.use('/api/security', apiLimiter, securityRoutes)

app.use('/api/*', (_req, res) => res.status(404).json({ error: 'API endpoint not found.' }))

const distDir = path.resolve(__dirname, '../../frontend/dist')
if (fs.existsSync(distDir)) {
  app.use(express.static(distDir, { dotfiles: 'ignore', maxAge: '1h' }))
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api/')) return next()
    return res.sendFile(path.join(distDir, 'index.html'))
  })
}

app.use((err, req, res, _next) => {
  if (err?.type === 'entity.too.large') {
    return res.status(413).json({ error: 'Request payload is too large.' })
  }
  if (err?.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'Invalid JSON request body.' })
  }
  if (err?.statusCode === 403 || err?.message === 'Not allowed by CORS') {
    return res.status(403).json({ error: 'Origin not allowed.' })
  }
  if (err?.statusCode && err.statusCode >= 400 && err.statusCode < 500) {
    return res.status(err.statusCode).json({ error: err.message || 'Bad request.' })
  }
  console.error('[server error]', req?.method, req?.originalUrl, err?.code || '', err?.message || 'Unknown error')
  return res.status(500).json({ error: 'Internal server error' })
})

const server = app.listen(PORT, '0.0.0.0', async () => {
  console.log(`School ERP API listening on http://0.0.0.0:${PORT}`)
  if (isPgConfigured()) {
    const boot = await ensurePgBootstrap()
    if (boot.ok) {
      console.log(boot.ensured_root_admin ? '[postgres] Seeded protected Root Admin user' : '[postgres] Root Admin verified')
    }
    const h = await checkPgHealth()
    console.log(h.connected ? `[postgres] Connected (${h.latency_ms}ms) counts=${JSON.stringify(h.counts)}` : `[postgres] Connection failed: ${h.error}`)
  } else {
    console.log('[db] DATABASE_URL not set — running local SQLite mode')
  }
})

// Slowloris & slow-request DoS protection
server.requestTimeout = 30_000
server.headersTimeout = 15_000
server.keepAliveTimeout = 5_000
server.maxHeadersCount = 60

function gracefulShutdown(signal) {
  console.log(`[server] Received ${signal}, shutting down cleanly...`)
  server.close(() => process.exit(0))
  setTimeout(() => process.exit(0), 8_000).unref?.()
}
process.on('SIGTERM', () => gracefulShutdown('SIGTERM'))
process.on('SIGINT', () => gracefulShutdown('SIGINT'))
