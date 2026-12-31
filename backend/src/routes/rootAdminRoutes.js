import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { Router } from 'express'
import { db } from '../db.js'
import { isPgConfigured, pgAll, pgGet, pgQuery } from '../pgDb.js'
import { logAudit, requireAuth, requireRole, hashPassword } from '../auth.js'
import {
  ADMIN_SECTIONS,
  SUB_ADMIN_PERMISSIONS,
  createInvitationToken,
  getModulePermissionsAndScopes,
  getScopeCatalog,
  getSubAdminAccess,
  isRootAdminUser,
  listRoleTemplates,
  sanitizeProfilePhoto,
  setModulePermissionsAndScopes,
  setRoleTemplateAccess,
  setSubAdminAccess,
} from '../rootAdmin.js'

const router = Router()
router.use(requireAuth)
router.use(requireRole('Admin'))

// Hard lock: EVERY Root Admin console endpoint requires the system-protected Root Admin
function requireRootAdmin(req, res, next) {
  if (req.user?.is_root_admin === true || (!isPgConfigured() && isRootAdminUser(req.user.id))) {
    return next()
  }
  logAudit(req.user.id, 'ROOT_ADMIN_ONLY_BLOCKED', 'root_admin', req.user.id, `${req.method} ${req.path}`)
  return res.status(403).json({ error: 'Only the system-protected Root Admin can perform this action.' })
}

router.use(requireRootAdmin)

async function listRoleTemplatesPg() {
  const templates = await pgAll('SELECT id, name, department, description, created_at FROM sub_admin_role_templates ORDER BY name').catch(() => [])
  const out = []
  for (const t of templates) {
    const assignedUsers = await pgAll(`
      SELECT id, full_name, email, account_status FROM users
      WHERE role_template_id = $1 AND COALESCE(account_status, 'Active') != 'Archived' ORDER BY full_name
    `, [t.id]).catch(() => [])
    const permissions = (await pgAll('SELECT permission_key FROM sub_admin_role_template_permissions WHERE template_id = $1 ORDER BY permission_key', [t.id]).catch(() => [])).map((r) => r.permission_key)
    const allowed_sections = (await pgAll('SELECT section_id FROM sub_admin_role_template_sections WHERE template_id = $1 ORDER BY section_id', [t.id]).catch(() => [])).map((r) => r.section_id)
    out.push({ ...t, permissions, allowed_sections, assigned_count: assignedUsers.length, assigned_users: assignedUsers })
  }
  return out
}

// Metadata catalog of assignable permissions and dashboard sections
router.get('/catalog', async (_req, res) => {
  const role_templates = isPgConfigured() ? await listRoleTemplatesPg() : listRoleTemplates()
  return res.json({
    permissions: SUB_ADMIN_PERMISSIONS,
    sections: ADMIN_SECTIONS,
    role_templates,
  })
})

// Custom Department & Role Templates (editable, never hardcoded)
router.get('/role-templates', async (_req, res) => {
  const role_templates = isPgConfigured() ? await listRoleTemplatesPg() : listRoleTemplates()
  return res.json({ role_templates })
})

router.post('/role-templates', async (req, res) => {
  const name = String(req.body?.name || '').trim().slice(0, 60)
  const department = String(req.body?.department || '').trim().slice(0, 80)
  const description = String(req.body?.description || '').trim().slice(0, 240)
  if (name.length < 2 || department.length < 2) {
    return res.status(400).json({ error: 'Role name and department are required.' })
  }
  if (isPgConfigured()) {
    const dup = await pgGet('SELECT id FROM sub_admin_role_templates WHERE LOWER(name) = LOWER($1)', [name])
    if (dup) return res.status(409).json({ error: 'A role template with this name already exists.' })
    const r = await pgGet('INSERT INTO sub_admin_role_templates (name, department, description, created_by) VALUES ($1, $2, $3, $4) RETURNING id', [name, department, description, req.user.id])
    const tid = Number(r?.id)
    for (const p of (Array.isArray(req.body?.permissions) ? [...new Set(req.body.permissions)] : [])) {
      await pgQuery('INSERT INTO sub_admin_role_template_permissions (template_id, permission_key) VALUES ($1, $2) ON CONFLICT DO NOTHING', [tid, String(p)])
    }
    for (const s of (Array.isArray(req.body?.allowed_sections) ? [...new Set(req.body.allowed_sections)] : [])) {
      await pgQuery('INSERT INTO sub_admin_role_template_sections (template_id, section_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [tid, String(s)])
    }
    logAudit(req.user.id, 'ROLE_TEMPLATE_CREATED', 'sub_admin_role_templates', tid, `${name} (${department})`)
    return res.status(201).json({ role_templates: await listRoleTemplatesPg() })
  }
  if (db.prepare('SELECT id FROM sub_admin_role_templates WHERE LOWER(name) = LOWER(?)').get(name)) {
    return res.status(409).json({ error: 'A role template with this name already exists.' })
  }
  const r = db.prepare(`
    INSERT INTO sub_admin_role_templates (name, department, description, created_by)
    VALUES (?, ?, ?, ?)
  `).run(name, department, description, req.user.id)
  const tid = Number(r.lastInsertRowid)
  setRoleTemplateAccess(tid, req.body?.permissions || [], req.body?.allowed_sections || [])
  logAudit(req.user.id, 'ROLE_TEMPLATE_CREATED', 'sub_admin_role_templates', tid, `${name} (${department})`)
  return res.status(201).json({ role_templates: listRoleTemplates() })
})

router.patch('/role-templates/:id', async (req, res) => {
  const tid = Number(req.params.id)
  if (!Number.isInteger(tid)) return res.status(400).json({ error: 'Invalid role template id.' })
  if (isPgConfigured()) {
    const existing = await pgGet('SELECT * FROM sub_admin_role_templates WHERE id = $1', [tid])
    if (!existing) return res.status(404).json({ error: 'Role template not found.' })
    const name = req.body?.name !== undefined ? String(req.body.name).trim().slice(0, 60) : existing.name
    const department = req.body?.department !== undefined ? String(req.body.department).trim().slice(0, 80) : existing.department
    const description = req.body?.description !== undefined ? String(req.body.description).trim().slice(0, 240) : existing.description
    if (name.length < 2 || department.length < 2) return res.status(400).json({ error: 'Role name and department are required.' })
    const clash = await pgGet('SELECT id FROM sub_admin_role_templates WHERE LOWER(name) = LOWER($1) AND id != $2', [name, tid])
    if (clash) return res.status(409).json({ error: 'Another role template already uses this name.' })
    await pgQuery('UPDATE sub_admin_role_templates SET name = $1, department = $2, description = $3 WHERE id = $4', [name, department, description, tid])
    if (Array.isArray(req.body?.permissions)) {
      await pgQuery('DELETE FROM sub_admin_role_template_permissions WHERE template_id = $1', [tid])
      for (const p of [...new Set(req.body.permissions)]) await pgQuery('INSERT INTO sub_admin_role_template_permissions (template_id, permission_key) VALUES ($1, $2) ON CONFLICT DO NOTHING', [tid, String(p)])
    }
    if (Array.isArray(req.body?.allowed_sections)) {
      await pgQuery('DELETE FROM sub_admin_role_template_sections WHERE template_id = $1', [tid])
      for (const s of [...new Set(req.body.allowed_sections)]) await pgQuery('INSERT INTO sub_admin_role_template_sections (template_id, section_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [tid, String(s)])
    }
    logAudit(req.user.id, 'ROLE_TEMPLATE_UPDATED', 'sub_admin_role_templates', tid, `${name} (${department})`)
    return res.json({ role_templates: await listRoleTemplatesPg() })
  }
  const existing = db.prepare('SELECT * FROM sub_admin_role_templates WHERE id = ?').get(tid)
  if (!existing) return res.status(404).json({ error: 'Role template not found.' })

  const name = req.body?.name !== undefined ? String(req.body.name).trim().slice(0, 60) : existing.name
  const department = req.body?.department !== undefined ? String(req.body.department).trim().slice(0, 80) : existing.department
  const description = req.body?.description !== undefined ? String(req.body.description).trim().slice(0, 240) : existing.description
  if (name.length < 2 || department.length < 2) {
    return res.status(400).json({ error: 'Role name and department are required.' })
  }
  const clash = db.prepare('SELECT id FROM sub_admin_role_templates WHERE LOWER(name) = LOWER(?) AND id != ?').get(name, tid)
  if (clash) return res.status(409).json({ error: 'Another role template already uses this name.' })

  db.prepare('UPDATE sub_admin_role_templates SET name = ?, department = ?, description = ? WHERE id = ?')
    .run(name, department, description, tid)
  setRoleTemplateAccess(tid, req.body?.permissions, req.body?.allowed_sections)
  logAudit(req.user.id, 'ROLE_TEMPLATE_UPDATED', 'sub_admin_role_templates', tid, `${name} (${department})`)
  return res.json({ role_templates: listRoleTemplates() })
})

router.delete('/role-templates/:id', async (req, res) => {
  const tid = Number(req.params.id)
  if (!Number.isInteger(tid)) return res.status(400).json({ error: 'Invalid role template id.' })
  if (isPgConfigured()) {
    const existing = await pgGet('SELECT name FROM sub_admin_role_templates WHERE id = $1', [tid])
    await pgQuery('UPDATE users SET role_template_id = NULL WHERE role_template_id = $1', [tid]).catch(() => {})
    await pgQuery('DELETE FROM sub_admin_role_template_permissions WHERE template_id = $1', [tid])
    await pgQuery('DELETE FROM sub_admin_role_template_sections WHERE template_id = $1', [tid])
    await pgQuery('DELETE FROM sub_admin_role_templates WHERE id = $1', [tid])
    logAudit(req.user.id, 'ROLE_TEMPLATE_DELETED', 'sub_admin_role_templates', tid, existing?.name || '')
    return res.json({ role_templates: await listRoleTemplatesPg() })
  }
  const existing = db.prepare('SELECT name FROM sub_admin_role_templates WHERE id = ?').get(tid)
  db.prepare('UPDATE users SET role_template_id = NULL WHERE role_template_id = ?').run(tid)
  db.prepare('DELETE FROM sub_admin_role_template_permissions WHERE template_id = ?').run(tid)
  db.prepare('DELETE FROM sub_admin_role_template_sections WHERE template_id = ?').run(tid)
  db.prepare('DELETE FROM sub_admin_role_templates WHERE id = ?').run(tid)
  logAudit(req.user.id, 'ROLE_TEMPLATE_DELETED', 'sub_admin_role_templates', tid, existing?.name || '')
  return res.json({ role_templates: listRoleTemplates() })
})

// Duplicate a custom role template
router.post('/role-templates/:id/duplicate', async (req, res) => {
  const tid = Number(req.params.id)
  if (!Number.isInteger(tid)) return res.status(400).json({ error: 'Invalid role template id.' })
  if (isPgConfigured()) {
    const src = await pgGet('SELECT * FROM sub_admin_role_templates WHERE id = $1', [tid])
    if (!src) return res.status(404).json({ error: 'Role template not found.' })
    let copyName = `${src.name} (Copy)`
    let n = 2
    while (await pgGet('SELECT id FROM sub_admin_role_templates WHERE LOWER(name) = LOWER($1)', [copyName])) {
      copyName = `${src.name} (Copy ${n})`; n += 1
    }
    const r = await pgGet('INSERT INTO sub_admin_role_templates (name, department, description, created_by) VALUES ($1, $2, $3, $4) RETURNING id', [copyName, src.department, src.description, req.user.id])
    const newId = Number(r?.id)
    const perms = await pgAll('SELECT permission_key FROM sub_admin_role_template_permissions WHERE template_id = $1', [tid])
    const secs = await pgAll('SELECT section_id FROM sub_admin_role_template_sections WHERE template_id = $1', [tid])
    for (const x of perms) await pgQuery('INSERT INTO sub_admin_role_template_permissions (template_id, permission_key) VALUES ($1, $2) ON CONFLICT DO NOTHING', [newId, x.permission_key])
    for (const x of secs) await pgQuery('INSERT INTO sub_admin_role_template_sections (template_id, section_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [newId, x.section_id])
    logAudit(req.user.id, 'ROLE_TEMPLATE_DUPLICATED', 'sub_admin_role_templates', newId, `Cloned from ${src.name} -> ${copyName}`)
    return res.status(201).json({ id: newId, name: copyName, role_templates: await listRoleTemplatesPg() })
  }
  const src = db.prepare('SELECT * FROM sub_admin_role_templates WHERE id = ?').get(tid)
  if (!src) return res.status(404).json({ error: 'Role template not found.' })

  let copyName = `${src.name} (Copy)`
  let n = 2
  while (db.prepare('SELECT id FROM sub_admin_role_templates WHERE LOWER(name) = LOWER(?)').get(copyName)) {
    copyName = `${src.name} (Copy ${n})`
    n += 1
  }

  const r = db.prepare(`
    INSERT INTO sub_admin_role_templates (name, department, description, created_by)
    VALUES (?, ?, ?, ?)
  `).run(copyName, src.department, src.description, req.user.id)
  const newId = Number(r.lastInsertRowid)
  const perms = db.prepare('SELECT permission_key FROM sub_admin_role_template_permissions WHERE template_id = ?').all(tid).map((x) => x.permission_key)
  const secs = db.prepare('SELECT section_id FROM sub_admin_role_template_sections WHERE template_id = ?').all(tid).map((x) => x.section_id)
  setRoleTemplateAccess(newId, perms, secs)
  logAudit(req.user.id, 'ROLE_TEMPLATE_DUPLICATED', 'sub_admin_role_templates', newId, `Cloned from ${src.name} -> ${copyName}`)
  return res.status(201).json({ id: newId, name: copyName, role_templates: listRoleTemplates() })
})

// Assign a role template to multiple Sub Admins at once
router.post('/role-templates/:id/assign', async (req, res) => {
  const tid = Number(req.params.id)
  if (!Number.isInteger(tid)) return res.status(400).json({ error: 'Invalid role template id.' })
  if (isPgConfigured()) {
    const tpl = await pgGet('SELECT * FROM sub_admin_role_templates WHERE id = $1', [tid])
    if (!tpl) return res.status(404).json({ error: 'Role template not found.' })
    const userIds = Array.isArray(req.body?.user_ids) ? [...new Set(req.body.user_ids.map(Number).filter(Number.isInteger))] : []
    if (userIds.length === 0) return res.status(400).json({ error: 'Select at least one Sub Admin account to assign.' })
    const perms = (await pgAll('SELECT permission_key FROM sub_admin_role_template_permissions WHERE template_id = $1', [tid])).map((x) => x.permission_key)
    const secs = (await pgAll('SELECT section_id FROM sub_admin_role_template_sections WHERE template_id = $1', [tid])).map((x) => x.section_id)
    let assigned = 0
    for (const uid of userIds) {
      const u = await pgGet("SELECT u.id FROM users u JOIN roles r ON r.id = u.role_id WHERE u.id = $1 AND r.name = 'Admin' AND COALESCE(u.is_root_admin, FALSE) = FALSE", [uid])
      if (!u) continue
      await pgQuery('UPDATE users SET role_template_id = $1 WHERE id = $2', [tid, uid]).catch(() => {})
      await pgQuery('DELETE FROM sub_admin_permissions WHERE user_id = $1', [uid])
      for (const p of perms) await pgQuery('INSERT INTO sub_admin_permissions (user_id, permission_key) VALUES ($1, $2) ON CONFLICT DO NOTHING', [uid, p])
      await pgQuery('DELETE FROM sub_admin_sections WHERE user_id = $1', [uid])
      for (const s of secs) await pgQuery('INSERT INTO sub_admin_sections (user_id, section_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [uid, s])
      assigned += 1
    }
    logAudit(req.user.id, 'ROLE_TEMPLATE_ASSIGNED_BULK', 'sub_admin_role_templates', tid, `Assigned "${tpl.name}" to ${assigned} Sub Admin(s)`)
    return res.json({ ok: true, assigned, role_templates: await listRoleTemplatesPg() })
  }
  const tpl = db.prepare('SELECT * FROM sub_admin_role_templates WHERE id = ?').get(tid)
  if (!tpl) return res.status(404).json({ error: 'Role template not found.' })

  const userIds = Array.isArray(req.body?.user_ids)
    ? [...new Set(req.body.user_ids.map(Number).filter((x) => Number.isInteger(x) && !isRootAdminUser(x)))]
    : []
  if (userIds.length === 0) {
    return res.status(400).json({ error: 'Select at least one Sub Admin account to assign.' })
  }

  const perms = db.prepare('SELECT permission_key FROM sub_admin_role_template_permissions WHERE template_id = ?').all(tid).map((x) => x.permission_key)
  const secs = db.prepare('SELECT section_id FROM sub_admin_role_template_sections WHERE template_id = ?').all(tid).map((x) => x.section_id)

  let assigned = 0
  for (const uid of userIds) {
    const u = db.prepare("SELECT u.id FROM users u JOIN roles r ON r.id = u.role_id WHERE u.id = ? AND r.name = 'Admin' AND u.is_root_admin = 0").get(uid)
    if (!u) continue
    db.prepare('UPDATE users SET role_template_id = ?, department = ?, designation = ? WHERE id = ?')
      .run(tid, tpl.department, tpl.name, uid)
    setSubAdminAccess(uid, perms, secs)
    assigned += 1
  }

  logAudit(req.user.id, 'ROLE_TEMPLATE_ASSIGNED_BULK', 'sub_admin_role_templates', tid, `Assigned "${tpl.name}" to ${assigned} Sub Admin(s)`)
  return res.json({ ok: true, assigned, role_templates: listRoleTemplates() })
})

// Module x Action Permission Matrix + Data Scopes (Standards, Divisions, Subjects, Special Flags)
router.get('/scope-catalog', async (_req, res) => {
  if (isPgConfigured()) {
    const standards = await pgAll('SELECT id, std_number, label FROM standards ORDER BY std_number').catch(() => [])
    const divisions = await pgAll(`
      SELECT d.id, d.standard_id, d.name, st.std_number, st.label AS standard_label
      FROM divisions d JOIN standards st ON st.id = d.standard_id ORDER BY st.std_number, d.name
    `).catch(() => [])
    const subjects = await pgAll('SELECT id, code, name FROM subjects ORDER BY name').catch(() => [])
    const academicYears = await pgAll('SELECT id, name, start_date, end_date, is_active FROM academic_years ORDER BY start_date DESC').catch(() => [])
    const deptSet = new Set([
      'Administration', 'Academics', 'Admissions', 'Finance & Accounts', 'Human Resources',
      'Examinations', 'Smart Learning', 'Content & Curriculum', 'Operations & Transport', 'Library', 'IT & Smart Learning',
    ])
    for (const r of await pgAll('SELECT DISTINCT department FROM sub_admin_role_templates').catch(() => [])) {
      if (r.department) deptSet.add(r.department)
    }
    return res.json({
      modules: [
        { key: 'students', label: 'Students' }, { key: 'teachers', label: 'Teachers' },
        { key: 'attendance', label: 'Attendance' }, { key: 'examinations', label: 'Examinations' },
        { key: 'fees', label: 'Fees' }, { key: 'textbooks', label: 'Textbooks' },
        { key: 'ai_teacher', label: 'AI Teacher' }, { key: 'gk_news', label: 'GK & News' },
        { key: 'reports', label: 'Reports' }, { key: 'settings', label: 'Settings' },
      ],
      actions: ['view', 'add', 'edit', 'delete', 'approve'],
      standards, divisions, subjects, academic_years: academicYears, departments: [...deptSet].sort(),
    })
  }
  return res.json(getScopeCatalog())
})

router.get('/sub-admins/:id/permissions', async (req, res) => {
  const targetId = Number(req.params.id)
  if (!Number.isInteger(targetId)) return res.status(400).json({ error: 'Invalid user id.' })
  if (isPgConfigured()) {
    const target = await pgGet(`SELECT u.id, u.full_name, u.email, u.is_root_admin, r.name AS role_name FROM users u JOIN roles r ON r.id = u.role_id WHERE u.id = $1`, [targetId])
    if (!target || target.role_name !== 'Admin') return res.status(404).json({ error: 'Sub Admin account not found.' })
    const rows = await pgAll('SELECT * FROM sub_admin_module_permissions WHERE user_id = $1', [targetId]).catch(() => [])
    const matrix = {}
    for (const r of rows) {
      const k = r.module_name || r.module_key
      if (k) matrix[k] = { view: Boolean(r.can_view), add: Boolean(r.can_add), edit: Boolean(r.can_edit), delete: Boolean(r.can_delete), approve: Boolean(r.can_approve) }
    }
    return res.json({ user: target, matrix, scopes: { all_standards: true, all_divisions: true, all_subjects: true, all_academic_years: true, all_departments: true, standard_ids: [], division_ids: [], subject_ids: [], academic_year_ids: [], department_names: [], can_export_reports: Boolean(target.is_root_admin), can_approve_publish_content: Boolean(target.is_root_admin), can_access_financials: Boolean(target.is_root_admin) } })
  }
  const target = db.prepare(`
    SELECT u.id, u.full_name, u.email, u.is_root_admin, r.name AS role_name
    FROM users u JOIN roles r ON r.id = u.role_id
    WHERE u.id = ?
  `).get(targetId)
  if (!target || target.role_name !== 'Admin') {
    return res.status(404).json({ error: 'Sub Admin account not found.' })
  }
  return res.json({
    user: target,
    ...getModulePermissionsAndScopes(targetId),
  })
})

router.put('/sub-admins/:id/permissions', async (req, res) => {
  const targetId = Number(req.params.id)
  if (!Number.isInteger(targetId)) return res.status(400).json({ error: 'Invalid user id.' })
  if (isPgConfigured()) {
    const target = await pgGet(`SELECT u.id, u.email, u.is_root_admin, r.name AS role_name FROM users u JOIN roles r ON r.id = u.role_id WHERE u.id = $1`, [targetId])
    if (!target || target.role_name !== 'Admin') return res.status(404).json({ error: 'Sub Admin account not found.' })
    if (target.is_root_admin === true) return res.status(403).json({ error: 'System-protected Root Admin always retains full permissions.' })
    const matrix = req.body?.matrix && typeof req.body.matrix === 'object' ? req.body.matrix : {}
    await pgQuery('DELETE FROM sub_admin_module_permissions WHERE user_id = $1', [targetId]).catch(() => {})
    for (const [modKey, perms] of Object.entries(matrix)) {
      if (!perms || typeof perms !== 'object') continue
      await pgQuery(
        `INSERT INTO sub_admin_module_permissions (user_id, module_name, can_view, can_add, can_edit, can_delete, can_approve)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [targetId, modKey, Boolean(perms.view), Boolean(perms.add), Boolean(perms.edit), Boolean(perms.delete), Boolean(perms.approve)]
      ).catch(() => {})
    }
    logAudit(req.user.id, 'SUB_ADMIN_PERMISSIONS_UPDATED', 'users', targetId, target.email)
    return res.json({ ok: true, matrix, scopes: req.body?.scopes || {} })
  }
  if (isRootAdminUser(targetId)) {
    return res.status(403).json({ error: 'System-protected Root Admin always retains full permissions.' })
  }
  const target = db.prepare(`
    SELECT u.id, u.email, r.name AS role_name
    FROM users u JOIN roles r ON r.id = u.role_id
    WHERE u.id = ?
  `).get(targetId)
  if (!target || target.role_name !== 'Admin') {
    return res.status(404).json({ error: 'Sub Admin account not found.' })
  }

  setModulePermissionsAndScopes(targetId, req.body?.matrix, req.body?.scopes)
  const updated = getModulePermissionsAndScopes(targetId)
  logAudit(
    req.user.id,
    'SUB_ADMIN_PERMISSIONS_UPDATED',
    'users',
    targetId,
    `${target.email} export=${updated.scopes.can_export_reports} finance=${updated.scopes.can_access_financials} publish=${updated.scopes.can_approve_publish_content}`
  )
  return res.json({ ok: true, ...updated })
})

// List all users (including Root Admin + Sub Admins with profile fields, permissions & sections)
router.get('/users', async (req, res) => {
  const includeArchived = req.query.include_archived === 'true'
  if (isPgConfigured()) {
    const wherePg = includeArchived ? '' : "WHERE COALESCE(u.account_status, 'Active') != 'Archived'"
    const rows = await pgAll(`
      SELECT u.id, u.email, u.username, u.full_name, u.phone,
             COALESCE(d.name, '') AS department,
             COALESCE(dg.name, '') AS designation,
             COALESCE(u.employee_id, '') AS employee_id,
             '' AS profile_photo_url,
             u.account_status,
             '' AS suspension_reason,
             NULL AS suspended_at,
             NULL AS archived_at,
             u.is_active, u.is_root_admin,
             r.name AS role_name, u.created_at
      FROM users u
      JOIN roles r ON r.id = u.role_id
      LEFT JOIN departments d ON d.id = u.department_id
      LEFT JOIN designations dg ON dg.id = u.designation_id
      ${wherePg}
      ORDER BY u.is_root_admin DESC, r.name, u.full_name
    `)
    const users = rows.map((u) => ({
      ...u,
      id: Number(u.id),
      is_active: u.is_active === true || u.is_active === 1,
      is_root_admin: u.is_root_admin === true || u.is_root_admin === 1,
      permissions: [],
      allowed_sections: [],
      pending_invite_expires_at: null,
    }))
    return res.json({ users })
  }
  const whereClause = includeArchived ? '' : "WHERE COALESCE(u.account_status, 'Active') != 'Archived'"
  const users = db.prepare(`
    SELECT u.id, u.email, u.username, u.full_name, u.phone,
           u.department, u.designation, u.employee_id, u.profile_photo_url,
           u.account_status, u.suspension_reason, u.suspended_at, u.archived_at,
           u.is_active, u.is_root_admin,
           r.name AS role_name, u.created_at
    FROM users u JOIN roles r ON r.id = u.role_id
    ${whereClause}
    ORDER BY u.is_root_admin DESC, r.name, u.full_name
  `).all().map((u) => {
    if (u.role_name === 'Admin') {
      const access = getSubAdminAccess(u.id)
      const pendingInvite = db.prepare(`
        SELECT expires_at FROM account_invitations
        WHERE user_id = ? AND used_at IS NULL
        ORDER BY id DESC LIMIT 1
      `).get(u.id)
      return {
        ...u,
        permissions: access.permissions,
        allowed_sections: access.allowed_sections,
        pending_invite_expires_at: pendingInvite?.expires_at || null,
      }
    }
    return { ...u, permissions: [], allowed_sections: [], pending_invite_expires_at: null }
  })
  return res.json({ users })
})

// View complete Sub Admin profile (details + permissions + sections + recent activity)
router.get('/sub-admins/:id', async (req, res) => {
  const targetId = Number(req.params.id)
  if (!Number.isInteger(targetId)) return res.status(400).json({ error: 'Invalid user id.' })
  if (isPgConfigured()) {
    const u = await pgGet(`
      SELECT u.id, u.email, u.username, u.full_name, u.phone,
             COALESCE(dep.name, '') AS department, COALESCE(dg.name, '') AS designation, u.employee_id,
             u.account_status, u.is_active, u.is_root_admin, u.created_at, r.name AS role_name
      FROM users u JOIN roles r ON r.id = u.role_id
      LEFT JOIN departments dep ON dep.id = u.department_id
      LEFT JOIN designations dg ON dg.id = u.designation_id
      WHERE u.id = $1
    `, [targetId])
    if (!u || u.role_name !== 'Admin') return res.status(404).json({ error: 'Admin account not found.' })
    const permissions = (await pgAll('SELECT permission_key FROM sub_admin_permissions WHERE user_id = $1 ORDER BY permission_key', [targetId]).catch(() => [])).map((x) => x.permission_key)
    const allowed_sections = (await pgAll('SELECT section_id FROM sub_admin_sections WHERE user_id = $1 ORDER BY section_id', [targetId]).catch(() => [])).map((x) => x.section_id)
    const pendingInvite = await pgGet('SELECT expires_at, created_at FROM account_invitations WHERE user_id = $1 AND used_at IS NULL ORDER BY id DESC LIMIT 1', [targetId]).catch(() => null)
    const recentActivity = await pgAll('SELECT id, action, entity_type, entity_id, details, created_at FROM audit_logs WHERE user_id = $1 ORDER BY id DESC LIMIT 10', [targetId]).catch(() => [])
    return res.json({ profile: { ...u, permissions, allowed_sections, pending_invite: pendingInvite || null, recent_activity: recentActivity } })
  }
  const u = db.prepare(`
    SELECT u.id, u.email, u.username, u.full_name, u.phone,
           u.department, u.designation, u.employee_id, u.profile_photo_url,
           u.account_status, u.suspension_reason, u.suspended_at, u.archived_at,
           u.is_active, u.is_root_admin, u.created_at,
           r.name AS role_name
    FROM users u JOIN roles r ON r.id = u.role_id
    WHERE u.id = ?
  `).get(targetId)
  if (!u || u.role_name !== 'Admin') {
    return res.status(404).json({ error: 'Admin account not found.' })
  }
  const access = getSubAdminAccess(targetId)
  const pendingInvite = db.prepare(`
    SELECT expires_at, created_at FROM account_invitations
    WHERE user_id = ? AND used_at IS NULL
    ORDER BY id DESC LIMIT 1
  `).get(targetId)
  const recentActivity = db.prepare(`
    SELECT id, action, entity_type, entity_id, details, created_at
    FROM audit_logs
    WHERE user_id = ?
    ORDER BY id DESC LIMIT 10
  `).all(targetId)
  return res.json({
    profile: {
      ...u,
      permissions: access.permissions,
      allowed_sections: access.allowed_sections,
      pending_invite: pendingInvite || null,
      recent_activity: recentActivity,
    },
  })
})

// Create Sub Admin account via secure one-time invitation (Root Admin never sets or knows their password)
router.post('/sub-admins', async (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase()
  const username = String(req.body?.username || email).trim().toLowerCase().slice(0, 80)
  const fullName = String(req.body?.full_name || '').trim()
  const phone = String(req.body?.phone || '').trim().slice(0, 20)
  const department = String(req.body?.department || '').trim().slice(0, 80)
  const designation = String(req.body?.designation || '').trim().slice(0, 80)
  const employeeId = String(req.body?.employee_id || '').trim().slice(0, 40)
  const profilePhotoUrl = sanitizeProfilePhoto(req.body?.profile_photo_url)
  const requestedStatus = req.body?.account_status === 'Disabled' ? 'Disabled' : 'Invited'
  const permissions = Array.isArray(req.body?.permissions)
    ? req.body.permissions
    : ['manage_students', 'manage_academics', 'manage_comms']
  const allowedSections = Array.isArray(req.body?.allowed_sections)
    ? req.body.allowed_sections
    : ['dashboard', 'students', 'timetable', 'attendance', 'homework', 'marks', 'comms']

  if (!email.includes('@') || fullName.length < 2) {
    return res.status(400).json({ error: 'Valid full name and email address are required.' })
  }
  if (isPgConfigured()) {
    if (await pgGet('SELECT id FROM users WHERE LOWER(email) = $1', [email])) {
      return res.status(409).json({ error: 'An account with this email already exists.' })
    }
    if (username && await pgGet("SELECT id FROM users WHERE LOWER(COALESCE(username, '')) = $1", [username])) {
      return res.status(409).json({ error: 'This username is already taken.' })
    }
    const adminRoleId = (await pgGet("SELECT id FROM roles WHERE name = 'Admin'"))?.id
    const unusableSecret = crypto.randomBytes(48).toString('base64url')
    const r = await pgGet(
      `INSERT INTO users (email, username, full_name, role_id, password_hash, phone, employee_id, account_status, is_active, is_root_admin, token_version)
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'Inactive', FALSE, FALSE, 1) RETURNING id`,
      [email, username, fullName, adminRoleId, hashPassword(unusableSecret), phone, employeeId]
    )
    const newId = Number(r?.id)
    for (const p of [...new Set(permissions)]) await pgQuery('INSERT INTO sub_admin_permissions (user_id, permission_key) VALUES ($1, $2) ON CONFLICT DO NOTHING', [newId, String(p)]).catch(() => {})
    for (const s of [...new Set(allowedSections)]) await pgQuery('INSERT INTO sub_admin_sections (user_id, section_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [newId, String(s)]).catch(() => {})
    const rawToken = crypto.randomBytes(32).toString('base64url')
    const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex')
    const expiresAt = new Date(Date.now() + 48 * 3600 * 1000).toISOString()
    await pgQuery('INSERT INTO account_invitations (user_id, token_hash, expires_at, invited_by) VALUES ($1, $2, $3, $4)', [newId, tokenHash, expiresAt, req.user.id])
    const inviteLink = `${req.protocol}://${req.get('host')}/?invite=${rawToken}`
    logAudit(req.user.id, 'SUB_ADMIN_INVITED', 'users', newId, `${email} dept=${department || '-'}`)
    return res.status(201).json({
      id: newId, email, username, full_name: fullName, phone, department, designation, employee_id: employeeId,
      profile_photo_url: profilePhotoUrl, account_status: requestedStatus, is_active: false, role: 'Admin', is_root_admin: false,
      permissions, allowed_sections: allowedSections,
      invitation: { link: inviteLink, expires_at: expiresAt, delivery_mode: process.env.SMTP_HOST ? 'email' : 'local_link' },
    })
  }
  if (db.prepare('SELECT id FROM users WHERE LOWER(email) = ?').get(email)) {
    return res.status(409).json({ error: 'An account with this email already exists.' })
  }
  if (username && db.prepare("SELECT id FROM users WHERE LOWER(COALESCE(username, '')) = ?").get(username)) {
    return res.status(409).json({ error: 'This username is already taken.' })
  }

  // Generate an unusable random password hash — Sub Admin sets their own password via invite link
  const unusableSecret = crypto.randomBytes(48).toString('base64url')
  const adminRoleId = db.prepare("SELECT id FROM roles WHERE name = 'Admin'").get().id
  const r = db.prepare(`
    INSERT INTO users (
      email, username, full_name, role_id, password_hash, phone,
      department, designation, employee_id, profile_photo_url,
      account_status, is_active, is_root_admin, token_version
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 1)
  `).run(
    email, username, fullName, adminRoleId, hashPassword(unusableSecret), phone,
    department, designation, employeeId, profilePhotoUrl, requestedStatus
  )
  const newId = Number(r.lastInsertRowid)
  setSubAdminAccess(newId, permissions, allowedSections)
  const access = getSubAdminAccess(newId)

  const { rawToken, expiresAt } = createInvitationToken(newId, req.user.id, 48)
  const origin = `${req.protocol}://${req.get('host')}`
  const inviteLink = `${origin}/?invite=${rawToken}`

  logAudit(
    req.user.id,
    'SUB_ADMIN_INVITED',
    'users',
    newId,
    `${email} dept=${department || '-'} perms=${access.permissions.length} sections=${access.allowed_sections.length}`
  )
  return res.status(201).json({
    id: newId,
    email,
    username,
    full_name: fullName,
    phone,
    department,
    designation,
    employee_id: employeeId,
    profile_photo_url: profilePhotoUrl,
    account_status: requestedStatus,
    is_active: 0,
    role: 'Admin',
    is_root_admin: false,
    permissions: access.permissions,
    allowed_sections: access.allowed_sections,
    invitation: {
      link: inviteLink,
      expires_at: expiresAt,
      delivery_mode: process.env.SMTP_HOST ? 'email' : 'local_link',
    },
  })
})

// Edit Sub Admin details, permissions, and dashboard sections
router.patch('/sub-admins/:id', async (req, res) => {
  const targetId = Number(req.params.id)
  if (!Number.isInteger(targetId)) return res.status(400).json({ error: 'Invalid user id.' })
  if (isPgConfigured()) {
    const target = await pgGet(`SELECT u.id, u.email, u.username, u.full_name, u.phone, u.employee_id, u.account_status, u.is_active, u.is_root_admin, r.name AS role_name FROM users u JOIN roles r ON r.id = u.role_id WHERE u.id = $1`, [targetId])
    if (!target || target.role_name !== 'Admin') return res.status(404).json({ error: 'Sub Admin account not found.' })
    if (target.is_root_admin === true) return res.status(403).json({ error: 'System-protected Root Admin cannot be modified here.' })
    const fullName = req.body?.full_name !== undefined ? String(req.body.full_name).trim() : target.full_name
    const email = req.body?.email !== undefined ? String(req.body.email).trim().toLowerCase() : target.email
    const username = req.body?.username !== undefined ? String(req.body.username).trim().toLowerCase().slice(0, 80) : (target.username || email)
    const phone = req.body?.phone !== undefined ? String(req.body.phone).trim().slice(0, 20) : target.phone
    const employeeId = req.body?.employee_id !== undefined ? String(req.body.employee_id).trim().slice(0, 40) : (target.employee_id || '')
    const isActive = req.body?.account_status === 'Active' ? true : (req.body?.account_status ? false : Boolean(target.is_active))
    const accountStatus = isActive ? 'Active' : 'Inactive'
    await pgQuery(`UPDATE users SET full_name = $1, email = $2, username = $3, phone = $4, employee_id = $5, account_status = $6, is_active = $7 WHERE id = $8`, [fullName, email, username, phone, employeeId, accountStatus, isActive, targetId])
    if (Array.isArray(req.body?.permissions)) {
      await pgQuery('DELETE FROM sub_admin_permissions WHERE user_id = $1', [targetId]).catch(() => {})
      for (const p of [...new Set(req.body.permissions)]) await pgQuery('INSERT INTO sub_admin_permissions (user_id, permission_key) VALUES ($1, $2) ON CONFLICT DO NOTHING', [targetId, String(p)]).catch(() => {})
    }
    if (Array.isArray(req.body?.allowed_sections)) {
      await pgQuery('DELETE FROM sub_admin_sections WHERE user_id = $1', [targetId]).catch(() => {})
      for (const s of [...new Set(req.body.allowed_sections)]) await pgQuery('INSERT INTO sub_admin_sections (user_id, section_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [targetId, String(s)]).catch(() => {})
    }
    logAudit(req.user.id, 'SUB_ADMIN_UPDATED', 'users', targetId, `${email} status=${accountStatus}`)
    return res.json({ ok: true, id: targetId, full_name: fullName, email, username, phone, employee_id: employeeId, account_status: accountStatus, is_active: isActive })
  }
  if (isRootAdminUser(targetId)) {
    logAudit(req.user.id, 'ROOT_ADMIN_PROTECT_BLOCKED', 'users', targetId, 'Blocked attempt to edit Root Admin via Sub Admin endpoint')
    return res.status(403).json({ error: 'System-protected Root Admin cannot be modified here.' })
  }

  const target = db.prepare(`
    SELECT u.id, u.email, u.username, u.full_name, u.phone,
           u.department, u.designation, u.employee_id, u.profile_photo_url,
           u.account_status, u.is_active, r.name AS role_name
    FROM users u JOIN roles r ON r.id = u.role_id
    WHERE u.id = ?
  `).get(targetId)
  if (!target || target.role_name !== 'Admin') {
    return res.status(404).json({ error: 'Sub Admin account not found.' })
  }

  const fullName = req.body?.full_name !== undefined ? String(req.body.full_name).trim() : target.full_name
  const email = req.body?.email !== undefined ? String(req.body.email).trim().toLowerCase() : target.email
  const username = req.body?.username !== undefined ? String(req.body.username).trim().toLowerCase().slice(0, 80) : (target.username || email)
  const phone = req.body?.phone !== undefined ? String(req.body.phone).trim().slice(0, 20) : target.phone
  const department = req.body?.department !== undefined ? String(req.body.department).trim().slice(0, 80) : (target.department || '')
  const designation = req.body?.designation !== undefined ? String(req.body.designation).trim().slice(0, 80) : (target.designation || '')
  const employeeId = req.body?.employee_id !== undefined ? String(req.body.employee_id).trim().slice(0, 40) : (target.employee_id || '')
  const profilePhotoUrl = req.body?.profile_photo_url !== undefined
    ? sanitizeProfilePhoto(req.body.profile_photo_url)
    : (target.profile_photo_url || '')

  let accountStatus = target.account_status || (target.is_active ? 'Active' : 'Disabled')
  let isActive = target.is_active
  if (req.body?.account_status && ['Active', 'Invited', 'Disabled'].includes(req.body.account_status)) {
    accountStatus = req.body.account_status
    isActive = accountStatus === 'Active' ? 1 : 0
  }

  if (!email.includes('@') || fullName.length < 2) {
    return res.status(400).json({ error: 'Valid name and email are required.' })
  }
  const clash = db.prepare('SELECT id FROM users WHERE LOWER(email) = ? AND id != ?').get(email, targetId)
  if (clash) {
    return res.status(409).json({ error: 'Another account already uses this email.' })
  }

  db.prepare(`
    UPDATE users
    SET full_name = ?, email = ?, username = ?, phone = ?,
        department = ?, designation = ?, employee_id = ?,
        profile_photo_url = ?, account_status = ?, is_active = ?
    WHERE id = ?
  `).run(
    fullName, email, username, phone,
    department, designation, employeeId,
    profilePhotoUrl, accountStatus, isActive, targetId
  )

  if (req.body?.permissions !== undefined || req.body?.allowed_sections !== undefined) {
    setSubAdminAccess(targetId, req.body?.permissions, req.body?.allowed_sections)
  }

  const access = getSubAdminAccess(targetId)
  logAudit(req.user.id, 'SUB_ADMIN_UPDATED', 'users', targetId, `${email} status=${accountStatus} perms=${access.permissions.length} sections=${access.allowed_sections.length}`)
  return res.json({
    ok: true,
    id: targetId,
    full_name: fullName,
    email,
    username,
    phone,
    department,
    designation,
    employee_id: employeeId,
    profile_photo_url: profilePhotoUrl,
    account_status: accountStatus,
    is_active: isActive,
    permissions: access.permissions,
    allowed_sections: access.allowed_sections,
  })
})

// Reset Access: sends a secure one-time recovery/password-setup link (Root Admin never sees password) & revokes live sessions
router.post('/sub-admins/:id/reset-access', async (req, res) => {
  const targetId = Number(req.params.id)
  if (!Number.isInteger(targetId)) return res.status(400).json({ error: 'Invalid user id.' })
  if (isPgConfigured()) {
    const target = await pgGet('SELECT id, email, full_name, is_root_admin FROM users WHERE id = $1', [targetId])
    if (!target) return res.status(404).json({ error: 'Account not found.' })
    if (target.is_root_admin === true) return res.status(403).json({ error: 'Use environment config to manage Root Admin credentials.' })
    const rawToken = crypto.randomBytes(32).toString('base64url')
    const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex')
    const expiresAt = new Date(Date.now() + 48 * 3600 * 1000).toISOString()
    await pgQuery('DELETE FROM account_invitations WHERE user_id = $1 AND used_at IS NULL', [targetId]).catch(() => {})
    await pgQuery('INSERT INTO account_invitations (user_id, token_hash, expires_at, invited_by) VALUES ($1, $2, $3, $4)', [targetId, tokenHash, expiresAt, req.user.id])
    await pgQuery("UPDATE users SET account_status = 'Inactive', is_active = FALSE, token_version = COALESCE(token_version, 1) + 1 WHERE id = $1", [targetId])
    await pgQuery('UPDATE user_sessions SET revoked_at = NOW() WHERE user_id = $1 AND revoked_at IS NULL', [targetId]).catch(() => {})
    const inviteLink = `${req.protocol}://${req.get('host')}/?invite=${rawToken}`
    logAudit(req.user.id, 'SUB_ADMIN_ACCESS_RESET', 'users', targetId, `Recovery link issued & sessions revoked for ${target.email}`)
    return res.json({ ok: true, email: target.email, invitation: { link: inviteLink, expires_at: expiresAt, delivery_mode: process.env.SMTP_HOST ? 'email' : 'local_link' }, message: 'Secure recovery link generated and all live sessions revoked.' })
  }
  if (isRootAdminUser(targetId)) {
    return res.status(403).json({ error: 'Use environment config to manage Root Admin credentials.' })
  }

  const target = db.prepare('SELECT id, email, full_name, role_id FROM users WHERE id = ?').get(targetId)
  if (!target) return res.status(404).json({ error: 'Account not found.' })

  const { rawToken, expiresAt } = createInvitationToken(targetId, req.user.id, 48)
  db.prepare(`
    UPDATE users
    SET account_status = 'Invited', is_active = 0, suspension_reason = '', suspended_at = NULL, token_version = token_version + 1
    WHERE id = ?
  `).run(targetId)
  const origin = `${req.protocol}://${req.get('host')}`
  const inviteLink = `${origin}/?invite=${rawToken}`

  logAudit(req.user.id, 'SUB_ADMIN_ACCESS_RESET', 'users', targetId, `Recovery link issued & sessions revoked for ${target.email}`)
  return res.json({
    ok: true,
    email: target.email,
    invitation: {
      link: inviteLink,
      expires_at: expiresAt,
      delivery_mode: process.env.SMTP_HOST ? 'email' : 'local_link',
    },
    message: 'Secure recovery link generated and all live sessions revoked.',
  })
})

// Suspend account for security reasons (blocks login + forces logout from all devices)
router.post('/sub-admins/:id/suspend', async (req, res) => {
  const targetId = Number(req.params.id)
  if (!Number.isInteger(targetId)) return res.status(400).json({ error: 'Invalid user id.' })
  const reason = String(req.body?.reason || 'Suspended by Root Admin for security review.').trim().slice(0, 250)
  if (isPgConfigured()) {
    const target = await pgGet('SELECT id, email, is_root_admin FROM users WHERE id = $1', [targetId])
    if (!target) return res.status(404).json({ error: 'Account not found.' })
    if (target.is_root_admin === true) return res.status(403).json({ error: 'System-protected Root Admin cannot be suspended.' })
    await pgQuery("UPDATE users SET account_status = 'Suspended', is_active = FALSE, token_version = COALESCE(token_version, 1) + 1 WHERE id = $1", [targetId])
    await pgQuery('UPDATE user_sessions SET revoked_at = NOW() WHERE user_id = $1 AND revoked_at IS NULL', [targetId]).catch(() => {})
    await pgQuery('DELETE FROM account_invitations WHERE user_id = $1 AND used_at IS NULL', [targetId]).catch(() => {})
    logAudit(req.user.id, 'SUB_ADMIN_SUSPENDED', 'users', targetId, `${target.email} reason=${reason}`)
    return res.json({ ok: true, account_status: 'Suspended', reason })
  }
  if (isRootAdminUser(targetId)) {
    return res.status(403).json({ error: 'System-protected Root Admin cannot be suspended.' })
  }
  const target = db.prepare('SELECT id, email FROM users WHERE id = ?').get(targetId)
  if (!target) return res.status(404).json({ error: 'Account not found.' })

  db.prepare(`
    UPDATE users
    SET account_status = 'Suspended', is_active = 0, suspension_reason = ?, suspended_at = datetime('now'), token_version = token_version + 1
    WHERE id = ?
  `).run(reason, targetId)
  db.prepare('DELETE FROM account_invitations WHERE user_id = ? AND used_at IS NULL').run(targetId)
  logAudit(req.user.id, 'SUB_ADMIN_SUSPENDED', 'users', targetId, `${target.email} reason=${reason}`)
  return res.json({ ok: true, account_status: 'Suspended', reason })
})

// Revoke Sessions: immediately log the account out from all devices without disabling it
router.post('/sub-admins/:id/revoke-sessions', async (req, res) => {
  const targetId = Number(req.params.id)
  if (!Number.isInteger(targetId)) return res.status(400).json({ error: 'Invalid user id.' })
  if (isPgConfigured()) {
    const target = await pgGet('SELECT id, email, is_root_admin FROM users WHERE id = $1', [targetId])
    if (!target) return res.status(404).json({ error: 'Account not found.' })
    if (target.is_root_admin === true) {
      return res.status(403).json({ error: 'System-protected Root Admin sessions are locked.' })
    }
    await pgQuery('UPDATE users SET token_version = COALESCE(token_version, 1) + 1 WHERE id = $1', [targetId])
    await pgQuery('UPDATE user_sessions SET revoked_at = NOW() WHERE user_id = $1 AND revoked_at IS NULL', [targetId])
    logAudit(req.user.id, 'SUB_ADMIN_SESSIONS_REVOKED', 'users', targetId, `All device sessions revoked for ${target.email}`)
    return res.json({ ok: true, message: `All active sessions revoked for ${target.email}.` })
  }
  if (isRootAdminUser(targetId)) {
    return res.status(403).json({ error: 'System-protected Root Admin sessions are locked.' })
  }
  const target = db.prepare('SELECT id, email FROM users WHERE id = ?').get(targetId)
  if (!target) return res.status(404).json({ error: 'Account not found.' })

  db.prepare('UPDATE users SET token_version = token_version + 1 WHERE id = ?').run(targetId)
  db.prepare("UPDATE user_sessions SET revoked_at = datetime('now') WHERE user_id = ? AND revoked_at IS NULL").run(targetId)
  logAudit(req.user.id, 'SUB_ADMIN_SESSIONS_REVOKED', 'users', targetId, `All device sessions revoked for ${target.email}`)
  return res.json({ ok: true, message: `All active sessions revoked for ${target.email}.` })
})

// View active devices & sessions across all users
router.get('/sessions', async (_req, res) => {
  if (isPgConfigured()) {
    const sessions = await pgAll(`
      SELECT s.id, s.user_id, s.device_label, s.ip_address, s.created_at, s.last_seen_at,
             u.full_name, u.email, r.name AS role_name, u.is_root_admin
      FROM user_sessions s
      JOIN users u ON u.id = s.user_id
      JOIN roles r ON r.id = u.role_id
      WHERE s.revoked_at IS NULL
      ORDER BY s.last_seen_at DESC
      LIMIT 100
    `)
    return res.json({ sessions })
  }
  const sessions = db.prepare(`
    SELECT s.id, s.user_id, s.device_label, s.ip_address, s.created_at, s.last_seen_at,
           u.full_name, u.email, r.name AS role_name, u.is_root_admin
    FROM user_sessions s
    JOIN users u ON u.id = s.user_id
    JOIN roles r ON r.id = u.role_id
    WHERE s.revoked_at IS NULL
    ORDER BY s.last_seen_at DESC
    LIMIT 100
  `).all()
  return res.json({ sessions })
})

// Revoke one specific device session
router.delete('/sessions/:id', async (req, res) => {
  const sid = Number(req.params.id)
  if (!Number.isInteger(sid)) return res.status(400).json({ error: 'Invalid session id.' })
  if (isPgConfigured()) {
    const sess = await pgGet('SELECT id, user_id, device_label FROM user_sessions WHERE id = $1', [sid])
    if (!sess) return res.status(404).json({ error: 'Session not found.' })
    await pgQuery('UPDATE user_sessions SET revoked_at = NOW() WHERE id = $1', [sid])
    logAudit(req.user.id, 'SESSION_REVOKED', 'user_sessions', sid, `user=${sess.user_id} device=${sess.device_label}`)
    return res.json({ ok: true })
  }
  const sess = db.prepare('SELECT id, user_id, device_label FROM user_sessions WHERE id = ?').get(sid)
  if (!sess) return res.status(404).json({ error: 'Session not found.' })
  db.prepare("UPDATE user_sessions SET revoked_at = datetime('now') WHERE id = ?").run(sid)
  logAudit(req.user.id, 'SESSION_REVOKED', 'user_sessions', sid, `user=${sess.user_id} device=${sess.device_label}`)
  return res.json({ ok: true })
})

// Activate or deactivate account (immediately revokes live sessions on disable)
router.patch('/users/:id/status', async (req, res) => {
  const targetId = Number(req.params.id)
  if (!Number.isInteger(targetId)) return res.status(400).json({ error: 'Invalid user id.' })

  if (isPgConfigured()) {
    const target = await pgGet('SELECT id, is_root_admin FROM users WHERE id = $1', [targetId])
    if (!target) return res.status(404).json({ error: 'Account not found.' })
    if (target.is_root_admin === true) {
      logAudit(req.user.id, 'ROOT_ADMIN_PROTECT_BLOCKED', 'users', targetId, 'Blocked attempt to deactivate Root Admin')
      return res.status(403).json({ error: 'System-protected Root Admin cannot be deactivated or modified.' })
    }
    const isActiveBool = Boolean(req.body?.is_active)
    const nextStatus = isActiveBool ? 'Active' : 'Suspended'
    await pgQuery(
      `UPDATE users
       SET is_active = $1, account_status = $2, token_version = COALESCE(token_version, 1) + 1
       WHERE id = $3`,
      [isActiveBool, nextStatus, targetId]
    )
    logAudit(req.user.id, isActiveBool ? 'USER_ACTIVATED' : 'USER_DEACTIVATED', 'users', targetId, `status=${nextStatus}`)
    return res.json({ ok: true, account_status: nextStatus })
  }

  if (isRootAdminUser(targetId)) {
    logAudit(req.user.id, 'ROOT_ADMIN_PROTECT_BLOCKED', 'users', targetId, 'Blocked attempt to deactivate Root Admin')
    return res.status(403).json({ error: 'System-protected Root Admin cannot be deactivated or modified.' })
  }

  const isActive = req.body?.is_active ? 1 : 0
  const nextStatus = isActive ? 'Active' : 'Disabled'
  db.prepare(`
    UPDATE users
    SET is_active = ?, account_status = ?,
        suspension_reason = CASE WHEN ? = 1 THEN '' ELSE suspension_reason END,
        suspended_at = CASE WHEN ? = 1 THEN NULL ELSE suspended_at END,
        token_version = token_version + 1
    WHERE id = ?
  `).run(isActive, nextStatus, isActive, isActive, targetId)
  logAudit(req.user.id, isActive ? 'USER_ACTIVATED' : 'USER_DEACTIVATED', 'users', targetId, `status=${nextStatus}`)
  return res.json({ ok: true, account_status: nextStatus })
})

// Delete: revoke Sub Admin access & ARCHIVE record (preserves audit trail)
router.delete('/users/:id', async (req, res) => {
  const targetId = Number(req.params.id)
  if (!Number.isInteger(targetId)) return res.status(400).json({ error: 'Invalid user id.' })

  if (isPgConfigured()) {
    const target = await pgGet(
      `SELECT u.id, u.email, u.is_root_admin, r.name AS role_name
       FROM users u JOIN roles r ON r.id = u.role_id
       WHERE u.id = $1`,
      [targetId]
    )
    if (!target) return res.status(404).json({ error: 'Account not found.' })
    if (target.is_root_admin === true) {
      logAudit(req.user.id, 'ROOT_ADMIN_DELETE_BLOCKED', 'users', targetId, 'Blocked attempt to delete Root Admin')
      return res.status(403).json({ error: 'System-protected Root Admin cannot be deleted.' })
    }
    await pgQuery('DELETE FROM sub_admin_permissions WHERE user_id = $1', [targetId]).catch(() => {})
    await pgQuery('DELETE FROM sub_admin_sections WHERE user_id = $1', [targetId]).catch(() => {})
    await pgQuery('DELETE FROM account_invitations WHERE user_id = $1 AND used_at IS NULL', [targetId]).catch(() => {})
    if (target.role_name === 'Admin') {
      await pgQuery(
        "UPDATE users SET is_active = FALSE, account_status = 'Archived', token_version = COALESCE(token_version, 1) + 1 WHERE id = $1",
        [targetId]
      )
      logAudit(req.user.id, 'SUB_ADMIN_ARCHIVED', 'users', targetId, `Access revoked & archived (${target.email})`)
      return res.json({ ok: true, archived: true })
    }
    await pgQuery('DELETE FROM users WHERE id = $1', [targetId])
    logAudit(req.user.id, 'USER_DELETE', 'users', targetId, target.email)
    return res.json({ ok: true, archived: false })
  }

  if (isRootAdminUser(targetId)) {
    logAudit(req.user.id, 'ROOT_ADMIN_DELETE_BLOCKED', 'users', targetId, 'Blocked attempt to delete Root Admin')
    return res.status(403).json({ error: 'System-protected Root Admin cannot be deleted.' })
  }

  const target = db.prepare(`
    SELECT u.id, u.email, r.name AS role_name
    FROM users u JOIN roles r ON r.id = u.role_id
    WHERE u.id = ?
  `).get(targetId)
  if (!target) return res.status(404).json({ error: 'Account not found.' })

  db.prepare('DELETE FROM sub_admin_permissions WHERE user_id = ?').run(targetId)
  db.prepare('DELETE FROM sub_admin_sections WHERE user_id = ?').run(targetId)
  db.prepare('DELETE FROM account_invitations WHERE user_id = ? AND used_at IS NULL').run(targetId)

  if (target.role_name === 'Admin') {
    db.prepare(`
      UPDATE users
      SET is_active = 0, account_status = 'Archived', archived_at = datetime('now'), token_version = token_version + 1
      WHERE id = ?
    `).run(targetId)
    logAudit(req.user.id, 'SUB_ADMIN_ARCHIVED', 'users', targetId, `Access revoked & archived (${target.email})`)
    return res.json({ ok: true, archived: true })
  }

  db.prepare('DELETE FROM users WHERE id = ?').run(targetId)
  logAudit(req.user.id, 'USER_DELETE', 'users', targetId, target.email)
  return res.json({ ok: true, archived: false })
})

// View Sub Admin activities (audit log filtered to Sub Admins by default, or specific user_id)
router.get('/activities', async (req, res) => {
  const userId = req.query.user_id ? Number(req.query.user_id) : null
  const scope = req.query.scope === 'all' ? 'all' : 'sub_admins'
  const limit = Math.min(Math.max(Number(req.query.limit) || 100, 1), 300)

  if (isPgConfigured()) {
    let rows
    if (userId && Number.isInteger(userId)) {
      rows = await pgAll(
        `SELECT a.id, a.user_id, a.action, a.entity_type, a.entity_id, a.details, a.created_at,
                u.full_name, u.email, r.name AS role_name, u.is_root_admin
         FROM audit_logs a
         LEFT JOIN users u ON u.id = a.user_id
         LEFT JOIN roles r ON r.id = u.role_id
         WHERE a.user_id = $1
         ORDER BY a.id DESC LIMIT $2`,
        [userId, limit]
      )
    } else if (scope === 'all') {
      rows = await pgAll(
        `SELECT a.id, a.user_id, a.action, a.entity_type, a.entity_id, a.details, a.created_at,
                u.full_name, u.email, r.name AS role_name, u.is_root_admin
         FROM audit_logs a
         LEFT JOIN users u ON u.id = a.user_id
         LEFT JOIN roles r ON r.id = u.role_id
         ORDER BY a.id DESC LIMIT $1`,
        [limit]
      )
    } else {
      rows = await pgAll(
        `SELECT a.id, a.user_id, a.action, a.entity_type, a.entity_id, a.details, a.created_at,
                u.full_name, u.email, r.name AS role_name, u.is_root_admin
         FROM audit_logs a
         JOIN users u ON u.id = a.user_id
         JOIN roles r ON r.id = u.role_id
         WHERE r.name = 'Admin' AND COALESCE(u.is_root_admin, FALSE) = FALSE
         ORDER BY a.id DESC LIMIT $1`,
        [limit]
      )
    }
    return res.json({ activities: rows })
  }

  let rows
  if (userId && Number.isInteger(userId)) {
    rows = db.prepare(`
      SELECT a.id, a.user_id, a.action, a.entity_type, a.entity_id, a.details, a.created_at,
             u.full_name, u.email, r.name AS role_name, u.is_root_admin
      FROM audit_logs a
      LEFT JOIN users u ON u.id = a.user_id
      LEFT JOIN roles r ON r.id = u.role_id
      WHERE a.user_id = ?
      ORDER BY a.id DESC
      LIMIT ?
    `).all(userId, limit)
  } else if (scope === 'all') {
    rows = db.prepare(`
      SELECT a.id, a.user_id, a.action, a.entity_type, a.entity_id, a.details, a.created_at,
             u.full_name, u.email, r.name AS role_name, u.is_root_admin
      FROM audit_logs a
      LEFT JOIN users u ON u.id = a.user_id
      LEFT JOIN roles r ON r.id = u.role_id
      ORDER BY a.id DESC
      LIMIT ?
    `).all(limit)
  } else {
    rows = db.prepare(`
      SELECT a.id, a.user_id, a.action, a.entity_type, a.entity_id, a.details, a.created_at,
             u.full_name, u.email, r.name AS role_name, u.is_root_admin
      FROM audit_logs a
      JOIN users u ON u.id = a.user_id
      JOIN roles r ON r.id = u.role_id
      WHERE r.name = 'Admin' AND u.is_root_admin = 0
      ORDER BY a.id DESC
      LIMIT ?
    `).all(limit)
  }
  return res.json({ activities: rows })
})

// Enhanced Admin Activity Monitoring (last login, failed logins, category filters & security alerts)
router.get('/monitoring', async (req, res) => {
  const category = String(req.query.category || 'all')
  const userId = req.query.user_id ? Number(req.query.user_id) : null
  const scope = req.query.scope === 'all' ? 'all' : 'sub_admins'
  const limit = Math.min(Math.max(Number(req.query.limit) || 120, 1), 300)

  const categoryClauses = {
    all: '1=1',
    logins: "a.action = 'LOGIN_OK'",
    failed_logins: "a.action = 'LOGIN_FAILED'",
    status_changes: "a.action IN ('USER_ACTIVATED','USER_DEACTIVATED','SUB_ADMIN_SUSPENDED','SUB_ADMIN_ARCHIVED','SUB_ADMIN_ACCESS_RESET','SUB_ADMIN_SESSIONS_REVOKED','SUB_ADMIN_INVITED','INVITATION_ACCEPTED')",
    permissions: "(a.action LIKE '%PERMISSION%' OR a.action LIKE 'ROLE_TEMPLATE_%')",
    exports: "(a.action LIKE '%EXPORT%' OR a.action LIKE '%CSV%')",
    deleted_archived: "(a.action LIKE '%DELETE%' OR a.action LIKE '%ARCHIVED%')",
    approvals: "(a.action LIKE '%APPROV%' OR a.action LIKE '%PUBLISH%')",
    security_alerts: "(a.action LIKE '%BLOCKED%' OR a.action IN ('LOGIN_FAILED','SUB_ADMIN_SUSPENDED','SUB_ADMIN_SESSIONS_REVOKED'))",
  }
  const catSql = categoryClauses[category] || '1=1'

  if (isPgConfigured()) {
    const subAdminSummary = await pgAll(`
      SELECT u.id, u.full_name, u.email, COALESCE(dep.name, '') AS department, u.account_status, u.is_active,
             (SELECT MAX(created_at) FROM audit_logs a WHERE a.user_id = u.id AND a.action = 'LOGIN_OK') AS last_login,
             (SELECT COUNT(*)::int FROM audit_logs a WHERE a.user_id = u.id AND a.action = 'LOGIN_OK') AS login_count,
             (SELECT COUNT(*)::int FROM audit_logs a WHERE a.action = 'LOGIN_FAILED' AND a.details LIKE '%' || LOWER(u.email) || '%') AS failed_logins,
             (SELECT COUNT(*)::int FROM audit_logs a WHERE a.entity_type = 'users' AND a.entity_id = u.id AND a.action = 'SUB_ADMIN_PERMISSIONS_UPDATED') AS permission_changes
      FROM users u JOIN roles r ON r.id = u.role_id
      LEFT JOIN departments dep ON dep.id = u.department_id
      WHERE r.name = 'Admin' AND COALESCE(u.is_root_admin, FALSE) = FALSE
      ORDER BY u.full_name
    `).catch(() => [])
    let where = `WHERE ${catSql}`
    const params = []
    if (userId && Number.isInteger(userId)) {
      params.push(userId)
      where += ` AND a.user_id = $${params.length}`
    } else if (scope === 'sub_admins' && category !== 'failed_logins' && category !== 'security_alerts') {
      where += " AND r.name = 'Admin' AND COALESCE(u.is_root_admin, FALSE) = FALSE"
    }
    params.push(limit)
    const activities = await pgAll(`
      SELECT a.id, a.user_id, a.action, a.entity_type, a.entity_id, a.details, a.created_at,
             u.full_name, u.email, r.name AS role_name, u.is_root_admin
      FROM audit_logs a LEFT JOIN users u ON u.id = a.user_id LEFT JOIN roles r ON r.id = u.role_id
      ${where} ORDER BY a.id DESC LIMIT $${params.length}
    `, params).catch(() => [])
    const securityAlertCount = Number((await pgGet(`
      SELECT COUNT(*) AS c FROM audit_logs
      WHERE action LIKE '%BLOCKED%' OR action IN ('LOGIN_FAILED','SUB_ADMIN_SUSPENDED','SUB_ADMIN_SESSIONS_REVOKED')
    `).catch(() => null))?.c || 0)
    return res.json({ summary: subAdminSummary, security_alert_count: securityAlertCount, activities })
  }

  const subAdminSummary = db.prepare(`
    SELECT u.id, u.full_name, u.email, u.department, u.account_status, u.is_active,
           (SELECT MAX(created_at) FROM audit_logs a WHERE a.user_id = u.id AND a.action = 'LOGIN_OK') AS last_login,
           (SELECT COUNT(*) FROM audit_logs a WHERE a.user_id = u.id AND a.action = 'LOGIN_OK') AS login_count,
           (SELECT COUNT(*) FROM audit_logs a WHERE a.action = 'LOGIN_FAILED' AND a.details LIKE '%' || LOWER(u.email) || '%') AS failed_logins,
           (SELECT COUNT(*) FROM audit_logs a WHERE a.entity_type = 'users' AND a.entity_id = u.id AND a.action = 'SUB_ADMIN_PERMISSIONS_UPDATED') AS permission_changes
    FROM users u JOIN roles r ON r.id = u.role_id
    WHERE r.name = 'Admin' AND u.is_root_admin = 0
    ORDER BY u.full_name
  `).all()

  let where = `WHERE ${catSql}`
  const params = []
  if (userId && Number.isInteger(userId)) {
    where += ' AND a.user_id = ?'
    params.push(userId)
  } else if (scope === 'sub_admins' && category !== 'failed_logins' && category !== 'security_alerts') {
    where += " AND r.name = 'Admin' AND COALESCE(u.is_root_admin, 0) = 0"
  }
  params.push(limit)

  const activities = db.prepare(`
    SELECT a.id, a.user_id, a.action, a.entity_type, a.entity_id, a.details, a.created_at,
           u.full_name, u.email, r.name AS role_name, u.is_root_admin
    FROM audit_logs a
    LEFT JOIN users u ON u.id = a.user_id
    LEFT JOIN roles r ON r.id = u.role_id
    ${where}
    ORDER BY a.id DESC
    LIMIT ?
  `).all(...params)

  const securityAlertCount = db.prepare(`
    SELECT COUNT(*) AS c FROM audit_logs
    WHERE action LIKE '%BLOCKED%' OR action IN ('LOGIN_FAILED','SUB_ADMIN_SUSPENDED','SUB_ADMIN_SESSIONS_REVOKED')
  `).get().c

  return res.json({
    summary: subAdminSummary,
    security_alert_count: securityAlertCount,
    activities,
  })
})

// System-wide settings (complete Root Admin control)
router.get('/settings', async (_req, res) => {
  const rows = isPgConfigured()
    ? await pgAll('SELECT key, value, updated_by, updated_at FROM system_settings ORDER BY key')
    : db.prepare('SELECT key, value, updated_by, updated_at FROM system_settings ORDER BY key').all()
  const settings = {}
  for (const r of rows) settings[r.key] = r.value
  return res.json({ settings, rows })
})

async function getRootAdminDashboardPg(today) {
  const [
    counts,
    attendanceRows,
    feeRow,
    scheduledExams,
    perfRow,
    subjectPerformance,
    academy,
    aiByCharacter,
    aiRecent,
    textbookStatus,
    pendingApprovals,
    recentActivities,
    settingsRows,
    dbSizeRow,
    feeSeries,
    attendanceTrend,
    topperSettings,
    top3,
  ] = await Promise.all([
    pgGet(`
      SELECT
        (SELECT COUNT(*)::int FROM students) AS total_students,
        (SELECT COUNT(*)::int FROM students WHERE status = 'Active') AS active_students,
        (SELECT COUNT(*)::int FROM users u JOIN roles r ON r.id = u.role_id WHERE r.name = 'Teacher') AS total_teachers,
        (SELECT COUNT(*)::int FROM users u JOIN roles r ON r.id = u.role_id WHERE r.name = 'Parent') AS total_parents,
        (SELECT COUNT(*)::int FROM users u JOIN roles r ON r.id = u.role_id WHERE r.name = 'Admin' AND COALESCE(u.is_root_admin, FALSE) = FALSE) AS total_sub_admins,
        (SELECT COUNT(*)::int FROM users WHERE is_active = FALSE) AS disabled_accounts,
        (SELECT COUNT(*)::int FROM standards) AS total_standards,
        (SELECT COUNT(*)::int FROM divisions) AS total_divisions,
        (SELECT COUNT(*)::int FROM subjects) AS total_subjects
    `),
    pgAll(`
      WITH picked_date AS (
        SELECT COALESCE(
          (SELECT MAX(date::date) FROM attendance WHERE date::date = $1::date),
          (SELECT MAX(date::date) FROM attendance)
        ) AS date
      )
      SELECT to_char(picked_date.date, 'YYYY-MM-DD') AS date, ast.name, COUNT(*)::int AS cnt
      FROM picked_date
      JOIN attendance a ON a.date::date = picked_date.date
      JOIN attendance_statuses ast ON ast.id = a.status_id
      GROUP BY picked_date.date, ast.name
    `, [today]),
    pgGet(`
      SELECT
        COALESCE(SUM(CASE WHEN status = 'Paid' THEN amount - concession ELSE 0 END), 0)::float8 AS collected,
        COALESCE(SUM(CASE WHEN status != 'Paid' THEN amount - concession ELSE 0 END), 0)::float8 AS pending,
        COUNT(CASE WHEN status != 'Paid' THEN 1 END)::int AS pending_invoices,
        COUNT(*)::int AS total_invoices
      FROM fee_invoices
    `),
    pgAll(`
      SELECT e.id, e.name, e.start_date, et.name AS exam_type
      FROM exams e LEFT JOIN exam_types et ON et.id = e.exam_type_id
      WHERE e.start_date >= $1
      ORDER BY e.start_date ASC
      LIMIT 6
    `, [today]),
    pgGet(`
      SELECT
        COUNT(*)::int AS entries,
        COALESCE(ROUND(AVG(CASE WHEN max_marks > 0 THEN (marks_obtained * 100.0 / max_marks)::numeric END), 1), 0) AS avg_pct,
        COALESCE(ROUND(MAX(CASE WHEN max_marks > 0 THEN (marks_obtained * 100.0 / max_marks)::numeric END), 1), 0) AS highest_pct,
        COALESCE(ROUND(MIN(CASE WHEN max_marks > 0 THEN (marks_obtained * 100.0 / max_marks)::numeric END), 1), 0) AS lowest_pct
      FROM exam_marks
    `),
    pgAll(`
      SELECT sub.name AS subject,
             ROUND(AVG(CASE WHEN m.max_marks > 0 THEN (m.marks_obtained * 100.0 / m.max_marks)::numeric END), 1) AS avg_pct,
             COUNT(*)::int AS records
      FROM exam_marks m JOIN subjects sub ON sub.id = m.subject_id
      GROUP BY sub.id, sub.name
      ORDER BY avg_pct DESC
      LIMIT 6
    `),
    pgGet(`
      SELECT
        (SELECT COUNT(*)::int FROM abacus_attempts) AS abacus_attempts,
        (SELECT COUNT(*)::int FROM vedic_progress) AS vedic_sessions,
        (SELECT COUNT(*)::int FROM brain_gym_scores) AS brain_gym_scores,
        (SELECT COUNT(*)::int FROM daily_lesson_completions) AS daily_lessons_completed,
        (SELECT COUNT(*)::int FROM quiz_attempts) AS quiz_attempts,
        (SELECT COUNT(*)::int FROM writing_submissions) AS writing_submissions,
        (SELECT COALESCE(SUM(maths_stars), 0)::int FROM learning_progress) AS total_maths_stars,
        (SELECT COALESCE(SUM(gk_correct), 0)::int FROM learning_progress) AS total_gk_correct,
        (SELECT COUNT(*)::int FROM ai_teacher_history) AS total_ai_queries
    `),
    pgAll(`
      SELECT character_key, COUNT(*)::int AS queries
      FROM ai_teacher_history
      GROUP BY character_key
      ORDER BY queries DESC
    `),
    pgAll(`
      SELECT h.id, h.character_key, h.topic_query, h.created_at, s.full_name AS student_name
      FROM ai_teacher_history h LEFT JOIN students s ON s.id = h.student_id
      ORDER BY h.id DESC
      LIMIT 5
    `),
    pgGet(`
      SELECT
        (SELECT COUNT(*)::int FROM chapters) AS chapters_total,
        (SELECT COUNT(*)::int FROM topics) AS topics_total,
        (SELECT COUNT(*)::int FROM syllabus_progress WHERE is_completed = 1) AS chapters_completed,
        (SELECT COUNT(*)::int FROM daily_lessons) AS daily_lessons_total,
        (SELECT COUNT(*)::int FROM daily_lessons WHERE is_approved = 1) AS daily_lessons_approved,
        (SELECT COUNT(*)::int FROM daily_lessons WHERE is_approved = 0) AS daily_lessons_pending,
        (SELECT COUNT(*)::int FROM secure_files) AS uploaded_files
    `),
    pgGet(`
      SELECT
        (SELECT COUNT(*)::int FROM content_items WHERE status IN ('Draft', 'Awaiting Approval')) AS content_hub,
        (SELECT COUNT(*)::int FROM daily_news WHERE status IN ('Draft', 'Pending Review', 'Awaiting Approval')) AS daily_news,
        (SELECT COUNT(*)::int FROM learning_items WHERE is_approved = 0) AS gk_items,
        (SELECT COUNT(*)::int FROM attendance_corrections WHERE status = 'Pending') AS attendance_corrections,
        (SELECT COUNT(*)::int FROM staff_leaves WHERE status = 'Pending') AS staff_leaves,
        (SELECT COUNT(*)::int FROM content_reports WHERE status = 'Open') AS content_reports,
        (SELECT COUNT(*)::int FROM admissions WHERE status IN ('Pending', 'New', 'Applied')) AS admissions
    `),
    pgAll(`
      SELECT a.id, a.action, a.entity_type, a.entity_id, a.details, a.created_at,
             u.full_name, u.email, r.name AS role_name
      FROM audit_logs a
      LEFT JOIN users u ON u.id = a.user_id
      LEFT JOIN roles r ON r.id = u.role_id
      ORDER BY a.id DESC
      LIMIT 12
    `),
    pgAll('SELECT key, value FROM system_settings'),
    pgGet('SELECT pg_database_size(current_database()) AS bytes'),
    pgAll(`
      SELECT fc.name AS category,
             COALESCE(SUM(CASE WHEN fi.status = 'Paid' THEN fi.amount - fi.concession ELSE 0 END), 0)::float8 AS collected,
             COALESCE(SUM(CASE WHEN fi.status != 'Paid' THEN fi.amount - fi.concession ELSE 0 END), 0)::float8 AS pending
      FROM fee_invoices fi
      JOIN fee_categories fc ON fc.id = fi.fee_category_id
      GROUP BY fc.id, fc.name
      ORDER BY COALESCE(SUM(fi.amount - fi.concession), 0) DESC
    `),
    pgAll(`
      SELECT to_char(a.date::date, 'YYYY-MM-DD') AS date, COUNT(*)::int AS total,
             SUM(CASE WHEN ast.name IN ('Present', 'Late', 'Half-day') THEN 1 ELSE 0 END)::int AS present
      FROM attendance a
      JOIN attendance_statuses ast ON ast.id = a.status_id
      GROUP BY a.date::date
      ORDER BY a.date::date ASC
      LIMIT 14
    `),
    pgAll('SELECT key, value FROM topper_settings'),
    pgAll(`
      SELECT t.id, t.rank_no, t.percentage, t.category, t.review_status,
             t.parent_consent, t.is_published_public,
             COALESCE(t.show_in_public_banner, 1) AS show_in_public_banner,
             s.full_name AS student_name,
             COALESCE(st.label || '-' || d.name, '') AS class_label
      FROM topper_records t
      JOIN students s ON s.id = t.student_id
      LEFT JOIN divisions d ON d.id = t.division_id
      LEFT JOIN standards st ON st.id = d.standard_id
      WHERE t.review_status != 'Archived'
      ORDER BY t.rank_no ASC, t.percentage DESC
      LIMIT 3
    `),
  ])

  let upcomingExams = scheduledExams
  const examsFallback = upcomingExams.length === 0
  if (examsFallback) {
    upcomingExams = await pgAll(`
      SELECT e.id, e.name, e.start_date, et.name AS exam_type
      FROM exams e LEFT JOIN exam_types et ON et.id = e.exam_type_id
      ORDER BY e.start_date DESC
      LIMIT 6
    `)
  }

  const attDate = attendanceRows[0]?.date || today
  const isFallbackDate = attendanceRows.length > 0 && attDate !== today
  const attTotal = attendanceRows.reduce((sum, row) => sum + Number(row.cnt), 0)
  const attPresent = attendanceRows
    .filter((row) => ['Present', 'Late', 'Half-day', 'Half-Day'].includes(row.name))
    .reduce((sum, row) => sum + Number(row.cnt), 0)
  const attendancePct = attTotal > 0 ? Math.round((attPresent / attTotal) * 1000) / 10 : 0
  const pendingApprovalValues = Object.fromEntries(
    Object.entries(pendingApprovals).map(([key, value]) => [key, Number(value || 0)])
  )
  const totalPendingApprovals = Object.values(pendingApprovalValues).reduce((sum, value) => sum + value, 0)
  const sysSettings = Object.fromEntries(settingsRows.map((row) => [row.key, row.value]))
  const alerts = []

  if (sysSettings.maintenance_mode === 'true') {
    alerts.push({ level: 'warning', message: 'Maintenance mode is currently enabled.' })
  }
  if (totalPendingApprovals > 0) {
    alerts.push({ level: 'info', message: `${totalPendingApprovals} item(s) waiting for administrative approval.` })
  }
  if (Number(feeRow.pending) > 0) {
    alerts.push({ level: 'warning', message: `${feeRow.pending_invoices} fee invoice(s) pending (Rs ${Number(feeRow.pending).toLocaleString('en-IN')}).` })
  }
  if (pendingApprovalValues.content_reports > 0) {
    alerts.push({ level: 'danger', message: `${pendingApprovalValues.content_reports} open student content mistake report(s).` })
  }
  if (Number(counts.disabled_accounts) > 0) {
    alerts.push({ level: 'info', message: `${counts.disabled_accounts} user account(s) are currently disabled.` })
  }
  if (isFallbackDate) {
    alerts.push({ level: 'info', message: `No attendance marked for today (${today}); showing latest record (${attDate}).` })
  }
  if (alerts.length === 0) {
    alerts.push({ level: 'ok', message: 'All systems healthy. No active alerts.' })
  }

  const topperSettingMap = Object.fromEntries(topperSettings.map((row) => [row.key, row.value]))
  const memMb = Math.round((process.memoryUsage().rss / (1024 * 1024)) * 10) / 10
  return {
    data_source: 'postgres',
    counts: {
      total_students: counts.total_students,
      active_students: counts.active_students,
      total_teachers: counts.total_teachers,
      total_parents: counts.total_parents,
      total_sub_admins: counts.total_sub_admins,
      total_standards: counts.total_standards,
      total_divisions: counts.total_divisions,
      total_subjects: counts.total_subjects,
    },
    attendance: {
      date: attDate,
      is_fallback: isFallbackDate,
      percentage: attendancePct,
      present_count: attPresent,
      total_marked: attTotal,
      breakdown: attendanceRows.map(({ name, cnt }) => ({ name, cnt: Number(cnt) })),
    },
    attendance_trend: attendanceTrend.map((row) => ({
      date: String(row.date).slice(5),
      percentage: Number(row.total) > 0 ? Math.round((Number(row.present) / Number(row.total)) * 1000) / 10 : 0,
      present: Number(row.present),
      total: Number(row.total),
    })),
    fees: {
      collected: Number(feeRow.collected),
      pending: Number(feeRow.pending),
      pending_invoices: Number(feeRow.pending_invoices),
      total_invoices: Number(feeRow.total_invoices),
    },
    fee_series: feeSeries,
    toppers_summary: {
      banner_enabled: topperSettingMap.public_banner_toppers_enabled !== 'false',
      public_enabled: topperSettingMap.public_toppers_enabled !== 'false',
      top3,
    },
    upcoming_exams: { is_recent_fallback: examsFallback, items: upcomingExams },
    academic_performance: {
      entries: Number(perfRow.entries),
      avg_pct: Number(perfRow.avg_pct),
      highest_pct: Number(perfRow.highest_pct),
      lowest_pct: Number(perfRow.lowest_pct),
      by_subject: subjectPerformance.map((row) => ({ ...row, avg_pct: Number(row.avg_pct || 0), records: Number(row.records) })),
    },
    learning_academy: Object.fromEntries(
      Object.entries(academy).map(([key, value]) => [key, Number(value || 0)])
    ),
    ai_teacher: {
      total_queries: Number(academy.total_ai_queries),
      by_character: aiByCharacter,
      recent: aiRecent,
    },
    textbook_status: Object.fromEntries(
      Object.entries(textbookStatus).map(([key, value]) => [key, Number(value || 0)])
    ),
    pending_approvals: { total: totalPendingApprovals, breakdown: pendingApprovalValues },
    recent_activities: recentActivities,
    system_health: {
      status: sysSettings.maintenance_mode === 'true' ? 'Maintenance' : 'Healthy',
      db_connected: true,
      db_size_kb: Math.round(Number(dbSizeRow.bytes) / 1024),
      memory_mb: memMb,
      uptime_seconds: Math.floor(process.uptime()),
      node_version: process.version,
      disabled_accounts: Number(counts.disabled_accounts),
      section_locks_enforced: sysSettings.enforce_sub_admin_section_locks !== 'false',
      alerts,
    },
  }
}

// Executive Root Admin Dashboard (strictly Root Admin only)
router.get('/dashboard', async (_req, res) => {
  const today = new Date().toISOString().slice(0, 10)
  if (isPgConfigured()) {
    try {
      return res.json(await getRootAdminDashboardPg(today))
    } catch (err) {
      console.warn('[PG /root-admin/dashboard]', err.message)
      return res.status(500).json({ error: 'Could not load Root Admin dashboard.' })
    }
  }

  const count = (sql, ...args) => db.prepare(sql).get(...args)?.c || 0

  // 1 & 2. People and academic structure counts for local SQLite mode
  let totalStudents = count('SELECT COUNT(*) AS c FROM students')
  let activeStudents = count("SELECT COUNT(*) AS c FROM students WHERE status = 'Active'")
  let totalTeachers = count("SELECT COUNT(*) AS c FROM users u JOIN roles r ON r.id = u.role_id WHERE r.name = 'Teacher'")
  let totalParents = count("SELECT COUNT(*) AS c FROM users u JOIN roles r ON r.id = u.role_id WHERE r.name = 'Parent'")
  let totalSubAdmins = count("SELECT COUNT(*) AS c FROM users u JOIN roles r ON r.id = u.role_id WHERE r.name = 'Admin' AND u.is_root_admin = 0")
  let disabledAccounts = count('SELECT COUNT(*) AS c FROM users WHERE is_active = 0')
  let totalStandards = count('SELECT COUNT(*) AS c FROM standards')
  let totalDivisions = count('SELECT COUNT(*) AS c FROM divisions')
  let totalSubjects = count('SELECT COUNT(*) AS c FROM subjects')
  let dataSource = 'sqlite'

  // 3. Today's attendance percentage (with latest date fallback for clarity)
  let attDate = today
  let attRows = db.prepare(`
    SELECT ast.name, COUNT(*) AS cnt
    FROM attendance a JOIN attendance_statuses ast ON ast.id = a.status_id
    WHERE a.date = ?
    GROUP BY ast.name
  `).all(today)
  let isFallbackDate = false
  if (attRows.length === 0) {
    const latest = db.prepare('SELECT MAX(date) AS d FROM attendance').get()?.d
    if (latest) {
      attDate = latest
      isFallbackDate = true
      attRows = db.prepare(`
        SELECT ast.name, COUNT(*) AS cnt
        FROM attendance a JOIN attendance_statuses ast ON ast.id = a.status_id
        WHERE a.date = ?
        GROUP BY ast.name
      `).all(latest)
    }
  }
  const attTotal = attRows.reduce((s, r) => s + r.cnt, 0)
  const attPresent = attRows
    .filter((r) => ['Present', 'Late', 'Half-Day'].includes(r.name))
    .reduce((s, r) => s + r.cnt, 0)
  const attendancePct = attTotal > 0 ? Math.round((attPresent / attTotal) * 1000) / 10 : 0

  // 4. Fees collected and pending
  const feeRow = db.prepare(`
    SELECT
      COALESCE(SUM(CASE WHEN status = 'Paid' THEN (amount - concession) ELSE 0 END), 0) AS collected,
      COALESCE(SUM(CASE WHEN status != 'Paid' THEN (amount - concession) ELSE 0 END), 0) AS pending,
      COUNT(CASE WHEN status != 'Paid' THEN 1 END) AS pending_invoices,
      COUNT(*) AS total_invoices
    FROM fee_invoices
  `).get()

  // 5. Upcoming examinations
  let upcomingExams = db.prepare(`
    SELECT e.id, e.name, e.start_date, et.name AS exam_type
    FROM exams e JOIN exam_types et ON et.id = e.exam_type_id
    WHERE e.start_date >= ?
    ORDER BY e.start_date ASC
    LIMIT 6
  `).all(today)
  const examsFallback = upcomingExams.length === 0
  if (examsFallback) {
    upcomingExams = db.prepare(`
      SELECT e.id, e.name, e.start_date, et.name AS exam_type
      FROM exams e JOIN exam_types et ON et.id = e.exam_type_id
      ORDER BY e.start_date DESC
      LIMIT 6
    `).all()
  }

  // 6. Student academic performance
  const perfRow = db.prepare(`
    SELECT
      COUNT(*) AS entries,
      COALESCE(ROUND(AVG(CASE WHEN max_marks > 0 THEN (marks_obtained * 100.0 / max_marks) END), 1), 0) AS avg_pct,
      COALESCE(ROUND(MAX(CASE WHEN max_marks > 0 THEN (marks_obtained * 100.0 / max_marks) END), 1), 0) AS highest_pct,
      COALESCE(ROUND(MIN(CASE WHEN max_marks > 0 THEN (marks_obtained * 100.0 / max_marks) END), 1), 0) AS lowest_pct
    FROM exam_marks
  `).get()
  const subjectPerformance = db.prepare(`
    SELECT sub.name AS subject,
           ROUND(AVG(CASE WHEN m.max_marks > 0 THEN (m.marks_obtained * 100.0 / m.max_marks) END), 1) AS avg_pct,
           COUNT(*) AS records
    FROM exam_marks m JOIN subjects sub ON sub.id = m.subject_id
    GROUP BY sub.id
    ORDER BY avg_pct DESC
    LIMIT 6
  `).all()

  // 7. Learning Academy activity
  const academy = {
    abacus_attempts: count('SELECT COUNT(*) AS c FROM abacus_attempts'),
    vedic_sessions: count('SELECT COUNT(*) AS c FROM vedic_progress'),
    brain_gym_scores: count('SELECT COUNT(*) AS c FROM brain_gym_scores'),
    daily_lessons_completed: count('SELECT COUNT(*) AS c FROM daily_lesson_completions'),
    quiz_attempts: count('SELECT COUNT(*) AS c FROM quiz_attempts'),
    writing_submissions: count('SELECT COUNT(*) AS c FROM writing_submissions'),
    total_maths_stars: db.prepare('SELECT COALESCE(SUM(maths_stars), 0) AS s FROM learning_progress').get()?.s || 0,
    total_gk_correct: db.prepare('SELECT COALESCE(SUM(gk_correct), 0) AS s FROM learning_progress').get()?.s || 0,
  }

  // 8. AI Teacher usage
  const aiTotalQueries = count('SELECT COUNT(*) AS c FROM ai_teacher_history')
  const aiByCharacter = db.prepare(`
    SELECT character_key, COUNT(*) AS queries
    FROM ai_teacher_history
    GROUP BY character_key
    ORDER BY queries DESC
  `).all()
  const aiRecent = db.prepare(`
    SELECT h.id, h.character_key, h.topic_query, h.created_at, s.full_name AS student_name
    FROM ai_teacher_history h LEFT JOIN students s ON s.id = h.student_id
    ORDER BY h.id DESC
    LIMIT 5
  `).all()

  // 9. Textbook & syllabus processing status
  const textbookStatus = {
    chapters_total: count('SELECT COUNT(*) AS c FROM chapters'),
    topics_total: count('SELECT COUNT(*) AS c FROM topics'),
    chapters_completed: count('SELECT COUNT(*) AS c FROM syllabus_progress WHERE is_completed = 1'),
    daily_lessons_total: count('SELECT COUNT(*) AS c FROM daily_lessons'),
    daily_lessons_approved: count('SELECT COUNT(*) AS c FROM daily_lessons WHERE is_approved = 1'),
    daily_lessons_pending: count('SELECT COUNT(*) AS c FROM daily_lessons WHERE is_approved = 0'),
    uploaded_files: count('SELECT COUNT(*) AS c FROM secure_files'),
  }

  // 10. Pending approvals breakdown
  const pendingApprovals = {
    content_hub: count("SELECT COUNT(*) AS c FROM content_items WHERE status IN ('Draft', 'Awaiting Approval')"),
    daily_news: count("SELECT COUNT(*) AS c FROM daily_news WHERE status IN ('Draft', 'Pending Review', 'Awaiting Approval')"),
    gk_items: count('SELECT COUNT(*) AS c FROM learning_items WHERE is_approved = 0'),
    attendance_corrections: count("SELECT COUNT(*) AS c FROM attendance_corrections WHERE status = 'Pending'"),
    staff_leaves: count("SELECT COUNT(*) AS c FROM staff_leaves WHERE status = 'Pending'"),
    content_reports: count("SELECT COUNT(*) AS c FROM content_reports WHERE status = 'Open'"),
    admissions: count("SELECT COUNT(*) AS c FROM admissions WHERE status IN ('Pending', 'New', 'Applied')"),
  }
  const totalPendingApprovals = Object.values(pendingApprovals).reduce((a, b) => a + b, 0)

  // 11. Recent administrative activities
  const recentActivities = db.prepare(`
    SELECT a.id, a.action, a.entity_type, a.entity_id, a.details, a.created_at,
           u.full_name, u.email, r.name AS role_name
    FROM audit_logs a
    LEFT JOIN users u ON u.id = a.user_id
    LEFT JOIN roles r ON r.id = u.role_id
    ORDER BY a.id DESC
    LIMIT 12
  `).all()

  // 12. System health & alerts
  const settingsRows = db.prepare('SELECT key, value FROM system_settings').all()
  const sysSettings = {}
  for (const r of settingsRows) sysSettings[r.key] = r.value

  let dbSizeKb = 0
  try {
    const dbFile = path.resolve(process.cwd(), 'data', 'school_erp.sqlite')
    if (fs.existsSync(dbFile)) dbSizeKb = Math.round(fs.statSync(dbFile).size / 1024)
  } catch {}

  const memMb = Math.round((process.memoryUsage().rss / (1024 * 1024)) * 10) / 10
  const uptimeSeconds = Math.floor(process.uptime())

  const alerts = []
  if (sysSettings.maintenance_mode === 'true') {
    alerts.push({ level: 'warning', message: 'Maintenance mode is currently enabled.' })
  }
  if (totalPendingApprovals > 0) {
    alerts.push({ level: 'info', message: `${totalPendingApprovals} item(s) waiting for administrative approval.` })
  }
  if (feeRow.pending > 0) {
    alerts.push({ level: 'warning', message: `${feeRow.pending_invoices} fee invoice(s) pending (Rs ${feeRow.pending.toLocaleString('en-IN')}).` })
  }
  if (pendingApprovals.content_reports > 0) {
    alerts.push({ level: 'danger', message: `${pendingApprovals.content_reports} open student content mistake report(s).` })
  }
  if (disabledAccounts > 0) {
    alerts.push({ level: 'info', message: `${disabledAccounts} user account(s) are currently disabled.` })
  }
  if (isFallbackDate) {
    alerts.push({ level: 'info', message: `No attendance marked for today (${today}); showing latest record (${attDate}).` })
  }
  if (alerts.length === 0) {
    alerts.push({ level: 'ok', message: 'All systems healthy. No active alerts.' })
  }

  // Fee collection statistics by category for BarChart
  const feeSeries = db.prepare(`
    SELECT fc.name AS category,
           COALESCE(SUM(CASE WHEN fi.status = 'Paid' THEN (fi.amount - fi.concession) ELSE 0 END), 0) AS collected,
           COALESCE(SUM(CASE WHEN fi.status != 'Paid' THEN (fi.amount - fi.concession) ELSE 0 END), 0) AS pending
    FROM fee_invoices fi
    JOIN fee_categories fc ON fc.id = fi.fee_category_id
    GROUP BY fc.id
    ORDER BY (collected + pending) DESC
  `).all()

  // Attendance trend by date for AreaChart
  const attendanceTrend = db.prepare(`
    SELECT a.date,
           COUNT(*) AS total,
           SUM(CASE WHEN ast.name IN ('Present', 'Late', 'Half-day') THEN 1 ELSE 0 END) AS present
    FROM attendance a
    JOIN attendance_statuses ast ON ast.id = a.status_id
    GROUP BY a.date
    ORDER BY a.date ASC
    LIMIT 14
  `).all().map((r) => ({
    date: r.date.slice(5),
    percentage: r.total > 0 ? Math.round((r.present / r.total) * 1000) / 10 : 0,
    present: r.present,
    total: r.total,
  }))

  // Top 3 School Toppers + Public Banner toggles
  let toppersSummary = { banner_enabled: true, public_enabled: true, top3: [] }
  try {
    const tSet = db.prepare('SELECT key, value FROM topper_settings').all()
    const smap = {}
    for (const r of tSet) smap[r.key] = r.value
    const top3 = db.prepare(`
      SELECT t.id, t.rank_no, t.percentage, t.category, t.review_status,
             t.parent_consent, t.is_published_public, COALESCE(t.show_in_public_banner, 1) AS show_in_public_banner,
             s.full_name AS student_name,
             COALESCE(st.label || '-' || d.name, '') AS class_label
      FROM topper_records t
      JOIN students s ON s.id = t.student_id
      LEFT JOIN divisions d ON d.id = t.division_id
      LEFT JOIN standards st ON st.id = d.standard_id
      WHERE t.review_status != 'Archived'
      ORDER BY t.rank_no ASC, t.percentage DESC
      LIMIT 3
    `).all()
    toppersSummary = {
      public_enabled: smap.public_toppers_enabled !== 'false',
      banner_enabled: smap.public_banner_toppers_enabled !== 'false',
      top3,
    }
  } catch {}

  return res.json({
    data_source: dataSource,
    counts: {
      total_students: totalStudents,
      active_students: activeStudents,
      total_teachers: totalTeachers,
      total_parents: totalParents,
      total_sub_admins: totalSubAdmins,
      total_standards: totalStandards,
      total_divisions: totalDivisions,
      total_subjects: totalSubjects,
    },
    attendance: {
      date: attDate,
      is_fallback: isFallbackDate,
      percentage: attendancePct,
      present_count: attPresent,
      total_marked: attTotal,
      breakdown: attRows,
    },
    attendance_trend: attendanceTrend,
    fees: {
      collected: feeRow.collected,
      pending: feeRow.pending,
      pending_invoices: feeRow.pending_invoices,
      total_invoices: feeRow.total_invoices,
    },
    fee_series: feeSeries,
    toppers_summary: toppersSummary,
    upcoming_exams: {
      is_recent_fallback: examsFallback,
      items: upcomingExams,
    },
    academic_performance: {
      ...perfRow,
      by_subject: subjectPerformance,
    },
    learning_academy: academy,
    ai_teacher: {
      total_queries: aiTotalQueries,
      by_character: aiByCharacter,
      recent: aiRecent,
    },
    textbook_status: textbookStatus,
    pending_approvals: {
      total: totalPendingApprovals,
      breakdown: pendingApprovals,
    },
    recent_activities: recentActivities,
    system_health: {
      status: sysSettings.maintenance_mode === 'true' ? 'Maintenance' : 'Healthy',
      db_connected: true,
      db_size_kb: dbSizeKb,
      memory_mb: memMb,
      uptime_seconds: uptimeSeconds,
      node_version: process.version,
      disabled_accounts: disabledAccounts,
      section_locks_enforced: sysSettings.enforce_sub_admin_section_locks !== 'false',
      alerts,
    },
  })
})

router.put('/settings', async (req, res) => {
  const allowedKeys = new Set([
    'school_name',
    'allow_sub_admin_exports',
    'maintenance_mode',
    'session_timeout_hours',
    'enforce_sub_admin_section_locks',
    'require_admin_2fa',
    'password_min_length',
    'password_require_uppercase',
    'password_require_number',
    'password_require_symbol',
  ])
  const input = req.body?.settings && typeof req.body.settings === 'object' ? req.body.settings : req.body || {}
  const changed = []
  if (isPgConfigured()) {
    for (const [k, v] of Object.entries(input)) {
      if (!allowedKeys.has(k)) continue
      const strVal = String(v).slice(0, 200)
      await pgQuery(
        `INSERT INTO system_settings (key, value, updated_by, updated_at)
         VALUES ($1, $2, $3, NOW()::TEXT)
         ON CONFLICT (key) DO UPDATE SET
           value = EXCLUDED.value,
           updated_by = EXCLUDED.updated_by,
           updated_at = NOW()::TEXT`,
        [k, strVal, Number(req.user.id)]
      )
      changed.push(`${k}=${strVal}`)
    }
    if (changed.length > 0) {
      logAudit(req.user.id, 'SYSTEM_SETTINGS_UPDATED', 'system_settings', null, changed.join(', '))
    }
    const rows = await pgAll('SELECT key, value, updated_by, updated_at FROM system_settings ORDER BY key')
    const settings = {}
    for (const r of rows) settings[r.key] = r.value
    return res.json({ ok: true, settings, rows })
  }
  const upsert = db.prepare(`
    INSERT INTO system_settings (key, value, updated_by, updated_at)
    VALUES (?, ?, ?, datetime('now'))
    ON CONFLICT(key) DO UPDATE SET
      value = excluded.value,
      updated_by = excluded.updated_by,
      updated_at = datetime('now')
  `)
  for (const [k, v] of Object.entries(input)) {
    if (!allowedKeys.has(k)) continue
    const strVal = String(v).slice(0, 200)
    upsert.run(k, strVal, req.user.id)
    changed.push(`${k}=${strVal}`)
  }
  if (changed.length > 0) {
    logAudit(req.user.id, 'SYSTEM_SETTINGS_UPDATED', 'system_settings', null, changed.join(', '))
  }
  const rows = db.prepare('SELECT key, value, updated_by, updated_at FROM system_settings ORDER BY key').all()
  const settings = {}
  for (const r of rows) settings[r.key] = r.value
  return res.json({ ok: true, settings, rows })
})

export default router
