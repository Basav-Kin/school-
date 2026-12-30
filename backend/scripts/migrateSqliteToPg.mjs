/**
 * One-time, idempotent migration: backend/data/school_erp.sqlite -> PostgreSQL (Neon)
 *
 * Usage (from backend/):
 *   Dry run (no DB writes):   node scripts/migrateSqliteToPg.mjs --dry-run
 *   Real run (needs env var): DATABASE_URL="postgresql://..." node scripts/migrateSqliteToPg.mjs
 *
 * - Never prints DATABASE_URL or passwords.
 * - Uses CREATE TABLE IF NOT EXISTS (safe to re-run).
 * - Uses INSERT ... ON CONFLICT DO NOTHING (preserves existing Neon rows).
 * - Resets serial sequences after inserts so future INSERTs never collide.
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { DatabaseSync } from 'node:sqlite'
import pg from 'pg'

const { Pool } = pg
const __dirname = path.dirname(fileURLToPath(import.meta.url))
const backendDir = path.resolve(__dirname, '..')
const sqlitePath = path.join(backendDir, 'data', 'school_erp.sqlite')
const schemaPath = path.join(backendDir, 'schema.full.postgres.sql')
const dryRun = process.argv.includes('--dry-run')

if (!fs.existsSync(sqlitePath)) {
  console.error(`SQLite file not found: ${sqlitePath}`)
  process.exit(1)
}
if (!fs.existsSync(schemaPath)) {
  console.error(`PostgreSQL schema file not found: ${schemaPath}`)
  process.exit(1)
}

const sqlite = new DatabaseSync(sqlitePath, { readOnly: true })
const tables = sqlite.prepare(`
  SELECT name FROM sqlite_master
  WHERE type = 'table' AND name NOT LIKE 'sqlite_%'
  ORDER BY name
`).all().map((t) => t.name)

let totalLocalRows = 0
const tableData = []
for (const name of tables) {
  const rows = sqlite.prepare(`SELECT * FROM "${name}"`).all()
  totalLocalRows += rows.length
  if (rows.length > 0) tableData.push({ name, rows })
}

console.log(`SQLite source: ${tables.length} tables, ${tableData.length} non-empty, ${totalLocalRows} total rows`)

if (dryRun) {
  console.log('--- DRY RUN (no Postgres connection opened) ---')
  for (const t of tableData) {
    console.log(`  ${t.name}: ${t.rows.length} rows`)
  }
  process.exit(0)
}

const databaseUrl = String(process.env.DATABASE_URL || '').trim()
if (!databaseUrl) {
  console.error('Missing DATABASE_URL environment variable. Set it to your Neon PostgreSQL URI and re-run.')
  process.exit(1)
}

const pool = new Pool({
  connectionString: databaseUrl,
  ssl: databaseUrl.includes('localhost') || databaseUrl.includes('127.0.0.1')
    ? false
    : { rejectUnauthorized: process.env.PGSSL_REJECT_UNAUTHORIZED !== 'false' },
})

const schemaSql = fs.readFileSync(schemaPath, 'utf8')
const client = await pool.connect()

try {
  console.log('Applying schema.full.postgres.sql (IF NOT EXISTS)...')
  await client.query(schemaSql)

  // Fetch target Postgres column names & types so we coerce SQLite 0/1 ints to booleans where needed
  const pgColsRes = await client.query(`
    SELECT table_name, column_name, data_type
    FROM information_schema.columns
    WHERE table_schema = 'public'
  `)
  const pgTypeMap = new Map()
  for (const r of pgColsRes.rows) {
    pgTypeMap.set(`${r.table_name}.${r.column_name}`, r.data_type)
  }

  let totalInserted = 0
  let totalSkipped = 0
  let totalFailed = 0

  for (const { name, rows } of tableData) {
    const sqliteCols = Object.keys(rows[0])
    const cols = sqliteCols.filter((c) => pgTypeMap.has(`${name}.${c}`))
    if (cols.length === 0) {
      console.log(`  [skip] ${name} (no matching PG columns)`)
      continue
    }
    const quotedCols = cols.map((c) => `"${c}"`).join(', ')
    const placeholders = cols.map((_, i) => `$${i + 1}`).join(', ')
    const sql = `INSERT INTO "${name}" (${quotedCols}) VALUES (${placeholders}) ON CONFLICT DO NOTHING`

    let inserted = 0
    let skipped = 0
    let failed = 0
    for (const row of rows) {
      const vals = cols.map((c) => {
        const v = row[c]
        if (v === null || v === undefined) return null
        const pgType = pgTypeMap.get(`${name}.${c}`) || ''
        if (pgType === 'boolean') {
          return v === 1 || v === true || v === '1' || v === 'true'
        }
        if ((pgType === 'date' || pgType.startsWith('timestamp')) && String(v).trim() === '') {
          return null
        }
        return v
      })
      try {
        const res = await client.query(sql, vals)
        if (res.rowCount > 0) inserted++
        else skipped++
      } catch (err) {
        failed++
        if (failed <= 2) console.warn(`    [error] ${name}: ${err.message}`)
      }
    }

    // Reset sequence for tables with an integer/bigint `id` column
    if (pgTypeMap.has(`${name}.id`)) {
      try {
        await client.query(`
          SELECT setval(
            pg_get_serial_sequence($1, 'id'),
            COALESCE((SELECT MAX(id) FROM "${name}"), 1),
            true
          )
        `, [`"${name}"`])
      } catch {}
    }

    totalInserted += inserted
    totalSkipped += skipped
    totalFailed += failed
    console.log(`  ${name}: inserted=${inserted}, skipped=${skipped}, failed=${failed}`)
  }

  console.log(`\nMigration summary: inserted=${totalInserted}, skipped=${totalSkipped}, failed=${totalFailed}`)
  if (totalFailed > 0) {
    console.error(`Migration finished with ${totalFailed} failed row(s). Review errors above before cutover.`)
    process.exitCode = 1
  }
} finally {
  client.release()
  await pool.end()
}
