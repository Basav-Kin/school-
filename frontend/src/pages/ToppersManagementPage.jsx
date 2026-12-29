import React, { useEffect, useState } from 'react'
import { AlertCircle, Award, CheckCircle2, Edit3, Globe, Lock, Plus, RefreshCw, Save, Sparkles, Trophy, Upload, X } from 'lucide-react'
import { api, uploadWebsiteMedia } from '../api.js'

const TITLES = {
  'top-dashboard': 'Toppers Dashboard',
  'top-overall': 'Overall School Toppers',
  'top-standard': 'Standard-wise Toppers',
  'top-division': 'Division-wise Toppers',
  'top-subject': 'Subject-wise Toppers',
  'top-exam': 'Examination-wise Toppers',
  'top-year': 'Academic Year-wise Toppers',
  'top-merit': 'Merit List',
  'top-achievements': 'Student Achievements',
  'top-review': 'Review & Verification',
  'top-publish': 'Public Website Publication',
  'top-published': 'Published Toppers',
  'top-archived': 'Archived Toppers',
  'top-reports': 'Toppers Reports',
  'top-settings': 'Toppers Settings',
}

const CATEGORIES = ['Overall', 'Standard', 'Division', 'Subject', 'Examination', 'Improvement', 'Perfect Attendance', 'Achievement']

export default function ToppersManagementPage({ view = 'top-dashboard', user, onNavigate }) {
  const isRoot = Boolean(user?.is_root_admin)
  const [rows, setRows] = useState([])
  const [readiness, setReadiness] = useState(null)
  const [settings, setSettings] = useState({
    public_toppers_enabled: 'false',
    public_banner_toppers_enabled: 'true',
    internal_visible_to_teachers: 'true',
    internal_visible_to_parents: 'true',
    min_percentage: '60',
    public_show_percentage: 'false',
    public_show_photo: 'true',
    public_show_class: 'true',
  })
  const [students, setStudents] = useState([])
  const [form, setForm] = useState({ student_id: '', category: 'Achievement', rank_no: '1', percentage: '', description: '', photo_url: '', parent_consent: false })
  const [uploading, setUploading] = useState(false)
  const [editingId, setEditingId] = useState(null)
  const [editDraft, setEditDraft] = useState({})
  const [msg, setMsg] = useState('')
  const [err, setErr] = useState('')

  function loadAll() {
    api('/api/toppers/admin/all').then((d) => {
      setRows(d.toppers || [])
      if (d.settings) setSettings((prev) => ({ ...prev, ...d.settings }))
      if (d.hero_readiness) setReadiness(d.hero_readiness)
    }).catch(() => {})
    api('/api/student-mgmt/students').then((d) => setStudents(d.students || [])).catch(() => {})
  }
  useEffect(loadAll, [view])

  async function handlePhotoUpload(file, target) {
    if (!file) return
    setMsg(''); setErr('')
    if (!['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(file.type)) {
      setErr('Only JPG, PNG, WebP, or GIF photos are supported (max 5 MB).')
      return
    }
    if (file.size > 5 * 1024 * 1024) {
      setErr('Photo must be 5 MB or smaller.')
      return
    }
    setUploading(true)
    try {
      const r = await uploadWebsiteMedia(file)
      const url = r?.media?.url || ''
      if (target === 'edit') {
        setEditDraft((prev) => ({ ...prev, photo_url: url }))
      } else {
        setForm((prev) => ({ ...prev, photo_url: url }))
      }
      setMsg('Topper photo verified and saved securely in database.')
    } catch (e) {
      setErr(e.message)
    } finally {
      setUploading(false)
    }
  }

  async function calculateToppers() {
    setMsg(''); setErr('')
    try {
      const r = await api('/api/toppers/admin/calculate', { method: 'POST' })
      setMsg(`Calculated toppers from verified marks: ${r.created} new pending record(s) created (shared ranks used for ties).`)
      loadAll()
    } catch (e) { setErr(e.message) }
  }

  async function addAchievement(e) {
    e.preventDefault(); setMsg(''); setErr('')
    try {
      await api('/api/toppers/admin/add', { method: 'POST', body: JSON.stringify(form) })
      setMsg('Achievement record added for review.')
      setForm({ student_id: '', category: 'Achievement', rank_no: '1', percentage: '', description: '', photo_url: '', parent_consent: false })
      loadAll()
    } catch (e2) { setErr(e2.message) }
  }

  async function updateRecord(id, patch, okText) {
    setMsg(''); setErr('')
    try {
      await api(`/api/toppers/admin/${id}`, { method: 'PATCH', body: JSON.stringify(patch) })
      setMsg(okText)
      loadAll()
    } catch (e) { setErr(e.message) }
  }

  function startEdit(r) {
    setEditingId(r.id)
    setEditDraft({
      rank_no: String(r.rank_no ?? 1),
      category: r.category || 'Achievement',
      percentage: r.percentage ?? '',
      description: r.description || '',
      photo_url: r.photo_url || '',
    })
  }

  async function saveEdit(id) {
    await updateRecord(id, {
      rank_no: Number(editDraft.rank_no || 1),
      category: editDraft.category,
      percentage: Number(editDraft.percentage || 0),
      description: editDraft.description,
      photo_url: editDraft.photo_url,
    }, 'Topper details updated.')
    setEditingId(null)
  }

  async function saveSettings(next) {
    setMsg(''); setErr('')
    try {
      const r = await api('/api/toppers/admin/settings', { method: 'PUT', body: JSON.stringify({ settings: next }) })
      setSettings(r.settings)
      setMsg('Toppers settings updated!')
      loadAll()
    } catch (e) { setErr(e.message) }
  }

  const publicEnabled = settings.public_toppers_enabled === 'true'
  const bannerEnabled = settings.public_banner_toppers_enabled !== 'false'
  const approvedCount = rows.filter((r) => r.review_status === 'Approved').length
  const pendingCount = rows.filter((r) => r.review_status === 'Pending').length
  const pubCount = rows.filter((r) => r.is_published_public === 1 && r.review_status === 'Approved').length
  const liveBannerCount = readiness?.live_banner_count ?? rows.filter((r) => (
    publicEnabled && bannerEnabled && r.review_status === 'Approved' && r.parent_consent === 1 && r.is_published_public === 1 && Number(r.show_in_public_banner ?? 1) === 1
  )).length

  const filtered = rows.filter((r) => {
    if (view === 'top-review') return r.review_status === 'Pending'
    if (view === 'top-published') return r.is_published_public === 1 && r.review_status === 'Approved'
    if (view === 'top-archived') return r.review_status === 'Archived'
    if (view === 'top-overall') return r.category === 'Overall' && r.review_status !== 'Archived'
    if (view === 'top-standard') return r.category === 'Standard' && r.review_status !== 'Archived'
    if (view === 'top-division') return r.category === 'Division' && r.review_status !== 'Archived'
    if (view === 'top-subject') return r.category === 'Subject' && r.review_status !== 'Archived'
    if (view === 'top-exam') return r.category === 'Examination' && r.review_status !== 'Archived'
    if (view === 'top-achievements') return r.category === 'Achievement' && r.review_status !== 'Archived'
    return r.review_status !== 'Archived'
  })

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <div className="page-header">
        <div>
          <h1 style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <Trophy size={24} /> {TITLES[view] || 'Toppers Management'}
          </h1>
          <div className="muted">
            Public Website Visibility: <strong>{publicEnabled ? 'ENABLED (Published Records Only)' : 'DISABLED (Private to School Portal)'}</strong>
          </div>
        </div>
        <div className="row-gap">
          <button type="button" className="btn btn-primary btn-sm" onClick={calculateToppers}>
            <Sparkles size={14} /> Auto-Calculate Toppers
          </button>
          <button type="button" className="btn btn-sm" onClick={loadAll}><RefreshCw size={14} /> Refresh</button>
        </div>
      </div>

      {msg && <div className="alert alert-ok">{msg}</div>}
      {err && <div className="alert alert-error">{err}</div>}

      {/* Hero Banner Live Readiness Status */}
      {liveBannerCount === 0 && (
        <div className="card" style={{ borderLeft: '4px solid #B47E1E', background: '#FBF4E4' }}>
          <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10 }}>
            <AlertCircle size={18} color="#8E5F10" style={{ flexShrink: 0, marginTop: 2 }} />
            <div style={{ fontSize: 13.5, color: '#5A3B08', lineHeight: 1.5 }}>
              <strong>0 toppers are currently live on the school hero banner.</strong>{' '}
              {!publicEnabled && 'Turn on "Enable Public Visibility" below. '}
              {publicEnabled && !bannerEnabled && 'Turn on "Hero Banner Strip: ON" below. '}
              {publicEnabled && bannerEnabled && readiness?.missing_consent_count > 0 && (
                <span>
                  {readiness.missing_consent_count} approved record(s) still need <strong>Parent Consent Verified</strong> (required before displaying a minor publicly).{' '}
                </span>
              )}
              {publicEnabled && bannerEnabled && readiness?.missing_publish_count > 0 && (
                <span>
                  {readiness.missing_publish_count} consent-verified record(s) still need <strong>Publish Publicly</strong> clicked.{' '}
                </span>
              )}
              {approvedCount === 0 && 'Approve at least one topper record below first.'}
            </div>
          </div>
        </div>
      )}

      {/* Master Public Publication Control Card */}
      {['top-dashboard', 'top-publish', 'top-settings'].includes(view) && (
        <div className="card" style={{ borderLeft: `4px solid ${publicEnabled ? '#059669' : '#DC2626'}` }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
            <div>
              <h3 style={{ margin: 0, display: 'flex', alignItems: 'center', gap: 8 }}>
                {publicEnabled ? <Globe size={18} color="#059669" /> : <Lock size={18} color="#DC2626" />}
                Public Website Topper Publication
              </h3>
              <div className="muted" style={{ fontSize: 12.5 }}>
                {publicEnabled
                  ? 'Only Approved + Consent-Confirmed + Explicitly Published records appear on the public website and hero banner.'
                  : 'Disabled — all topper records remain strictly private inside the school portal.'}
              </div>
            </div>
            {isRoot && (
              <div className="row-gap" style={{ flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className={`btn btn-sm ${bannerEnabled ? 'btn-primary' : ''}`}
                  onClick={() => saveSettings({ ...settings, public_banner_toppers_enabled: bannerEnabled ? 'false' : 'true' })}
                >
                  {bannerEnabled ? 'Hero Banner Strip: ON' : 'Hero Banner Strip: OFF'}
                </button>
                <button
                  type="button"
                  className={`btn btn-sm ${publicEnabled ? 'btn-danger' : 'btn-primary'}`}
                  onClick={() => saveSettings({ ...settings, public_toppers_enabled: publicEnabled ? 'false' : 'true' })}
                >
                  {publicEnabled ? 'Disable Public Visibility' : 'Enable Public Visibility'}
                </button>
              </div>
            )}
          </div>
          {isRoot && (
            <div className="row-gap" style={{ flexWrap: 'wrap', marginTop: 12, fontSize: 12.5 }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                <input type="checkbox" checked={settings.public_show_class === 'true'} onChange={(e) => saveSettings({ ...settings, public_show_class: e.target.checked ? 'true' : 'false' })} />
                Show Class publicly
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                <input type="checkbox" checked={settings.public_show_percentage === 'true'} onChange={(e) => saveSettings({ ...settings, public_show_percentage: e.target.checked ? 'true' : 'false' })} />
                Show Percentage publicly
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                <input type="checkbox" checked={settings.public_show_photo === 'true'} onChange={(e) => saveSettings({ ...settings, public_show_photo: e.target.checked ? 'true' : 'false' })} />
                Show Authorised Photos publicly
              </label>
            </div>
          )}
        </div>
      )}

      {view === 'top-dashboard' && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 12 }}>
          <Kpi label="Total Records" value={rows.length} />
          <Kpi label="Pending Review" value={pendingCount} color="#8a6d00" />
          <Kpi label="Approved (Internal)" value={approvedCount} color="#1b5e20" />
          <Kpi label="Published Publicly" value={pubCount} color="#1d4ed8" />
          <Kpi label="Live in Hero Banner" value={liveBannerCount} color={liveBannerCount > 0 ? '#059669' : '#B47E1E'} />
        </div>
      )}

      {/* Manual Achievement Entry */}
      {['top-achievements', 'top-dashboard'].includes(view) && (
        <div className="card">
          <h3 style={{ marginTop: 0 }}>Add Student Achievement / Topper Record</h3>
          <form onSubmit={addAchievement} style={{ display: 'grid', gap: 10 }}>
            <div className="form-row" style={{ marginBottom: 0 }}>
              <select value={form.student_id} onChange={(e) => setForm({ ...form, student_id: e.target.value })} required>
                <option value="">Select Student</option>
                {students.map((s) => <option key={s.id} value={s.id}>{s.full_name} ({s.class_label})</option>)}
              </select>
              <select value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>
                {CATEGORIES.map((c) => <option key={c}>{c}</option>)}
              </select>
              <input type="number" min="1" placeholder="Rank" value={form.rank_no} onChange={(e) => setForm({ ...form, rank_no: e.target.value })} />
              <input type="number" min="0" max="100" step="0.01" placeholder="Percentage (%)" value={form.percentage} onChange={(e) => setForm({ ...form, percentage: e.target.value })} />
              <input placeholder="Description / Award Title" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
            </div>
            <div className="row-gap" style={{ flexWrap: 'wrap', justifyContent: 'space-between' }}>
              <div className="row-gap" style={{ flexWrap: 'wrap', flex: 1 }}>
                <input
                  placeholder="Photo URL (optional) or upload"
                  value={form.photo_url}
                  onChange={(e) => setForm({ ...form, photo_url: e.target.value })}
                  style={{ maxWidth: 300 }}
                />
                {isRoot && (
                  <label className="btn btn-sm" style={{ cursor: uploading ? 'wait' : 'pointer' }}>
                    <Upload size={13} /> {uploading ? 'Uploading...' : 'Upload Photo'}
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp,image/gif"
                      style={{ display: 'none' }}
                      onChange={(e) => handlePhotoUpload(e.target.files?.[0], 'add')}
                    />
                  </label>
                )}
                <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12.5 }}>
                  <input type="checkbox" checked={form.parent_consent} onChange={(e) => setForm({ ...form, parent_consent: e.target.checked })} />
                  Parent Consent Verified
                </label>
              </div>
              <button type="submit" className="btn btn-primary btn-sm"><Plus size={13} /> Add Record</button>
            </div>
          </form>
        </div>
      )}

      {/* Records Table */}
      <div className="card" style={{ overflowX: 'auto' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, marginBottom: 10 }}>
          <h3 style={{ margin: 0 }}>{TITLES[view] || 'Toppers List'} ({filtered.length})</h3>
          <div style={{ fontSize: 12.5, color: '#173B64', background: '#EBF1F7', border: '1px solid #C5D6E8', borderRadius: 10, padding: '6px 10px' }}>
            Hero Banner Checklist: <strong>1. Approved</strong> → <strong>2. Consent Verified</strong> → <strong>3. Published Publicly</strong> → <strong>4. In Banner</strong>
          </div>
        </div>
        <table>
          <thead>
            <tr>
              <th>Rank</th>
              <th>Student / Details</th>
              <th>Category</th>
              <th>%</th>
              <th>Parent Consent</th>
              <th>Status</th>
              <th>Hero Banner</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {filtered.map((r) => {
              const inBanner = Number(r.show_in_public_banner ?? 1) === 1
              const isLiveOnBanner = publicEnabled && bannerEnabled && r.review_status === 'Approved' && r.parent_consent === 1 && r.is_published_public === 1 && inBanner
              const isEditing = editingId === r.id
              return (
                <tr key={r.id}>
                  <td>
                    {isEditing ? (
                      <input type="number" min="1" value={editDraft.rank_no} onChange={(e) => setEditDraft({ ...editDraft, rank_no: e.target.value })} style={{ width: 62 }} />
                    ) : (
                      <strong>#{r.rank_no}</strong>
                    )}
                  </td>
                  <td>
                    <strong>{r.student_name}</strong>
                    {isEditing ? (
                      <div style={{ display: 'grid', gap: 6, marginTop: 6, minWidth: 220 }}>
                        <input placeholder="Description / Award" value={editDraft.description} onChange={(e) => setEditDraft({ ...editDraft, description: e.target.value })} />
                        <div className="row-gap">
                          <input placeholder="Photo URL" value={editDraft.photo_url} onChange={(e) => setEditDraft({ ...editDraft, photo_url: e.target.value })} style={{ flex: 1, minWidth: 120 }} />
                          {isRoot && (
                            <label className="btn btn-sm" style={{ cursor: uploading ? 'wait' : 'pointer' }}>
                              <Upload size={12} /> Photo
                              <input type="file" accept="image/jpeg,image/png,image/webp,image/gif" style={{ display: 'none' }} onChange={(e) => handlePhotoUpload(e.target.files?.[0], 'edit')} />
                            </label>
                          )}
                        </div>
                      </div>
                    ) : (
                      <div className="muted" style={{ fontSize: 11.5 }}>
                        {[r.class_label, r.academic_year, r.exam_name, r.subject_name].filter(Boolean).join(' · ')}
                        {r.description ? ` — ${r.description}` : ''}
                      </div>
                    )}
                  </td>
                  <td>
                    {isEditing ? (
                      <select value={editDraft.category} onChange={(e) => setEditDraft({ ...editDraft, category: e.target.value })} style={{ minWidth: 120 }}>
                        {CATEGORIES.map((c) => <option key={c}>{c}</option>)}
                      </select>
                    ) : (
                      r.category
                    )}
                  </td>
                  <td>
                    {isEditing ? (
                      <input type="number" min="0" max="100" step="0.01" value={editDraft.percentage} onChange={(e) => setEditDraft({ ...editDraft, percentage: e.target.value })} style={{ width: 72 }} />
                    ) : (
                      `${r.percentage}%`
                    )}
                  </td>
                  <td>
                    <button
                      type="button"
                      className={`btn btn-sm ${r.parent_consent ? 'btn-primary' : ''}`}
                      onClick={() => updateRecord(r.id, { parent_consent: !r.parent_consent }, r.parent_consent ? 'Consent marked unverified and removed from public website.' : 'Parent consent verified! You can now click Publish Publicly.')}
                    >
                      {r.parent_consent ? 'Verified' : 'Verify Consent'}
                    </button>
                  </td>
                  <td>
                    <span className={`badge ${r.review_status === 'Approved' ? 'badge-green' : r.review_status === 'Archived' ? 'badge-red' : 'badge-gold'}`}>
                      {r.review_status}
                    </span>
                  </td>
                  <td>
                    <span className={`badge ${isLiveOnBanner ? 'badge-green' : r.is_published_public ? 'badge-blue' : 'badge-gold'}`}>
                      {isLiveOnBanner ? 'Live in Banner' : r.is_published_public ? 'Public (Not in Banner)' : 'Hidden'}
                    </span>
                    {!isLiveOnBanner && r.review_status !== 'Archived' && (
                      <div className="muted" style={{ fontSize: 11, marginTop: 3 }}>
                        {r.review_status !== 'Approved'
                          ? 'Step 1: Approve'
                          : !r.parent_consent
                            ? 'Step 2: Verify Consent'
                            : !r.is_published_public
                              ? 'Step 3: Publish Publicly'
                              : !inBanner
                                ? 'Step 4: Add to Banner'
                                : 'Enable Public / Strip above'}
                      </div>
                    )}
                  </td>
                  <td>
                    <div className="row-gap" style={{ flexWrap: 'wrap' }}>
                      {isEditing ? (
                        <>
                          <button type="button" className="btn btn-primary btn-sm" onClick={() => saveEdit(r.id)}><Save size={12} /> Save</button>
                          <button type="button" className="btn btn-sm" onClick={() => setEditingId(null)}><X size={12} /> Cancel</button>
                        </>
                      ) : (
                        <>
                          <button type="button" className="btn btn-sm" onClick={() => startEdit(r)}><Edit3 size={12} /> Edit</button>
                          {r.review_status === 'Pending' && (
                            <button type="button" className="btn btn-primary btn-sm" onClick={() => updateRecord(r.id, { review_status: 'Approved' }, 'Topper approved for internal view. Verify Consent and click Publish Publicly to show on the hero banner.')}>
                              <CheckCircle2 size={12} /> Approve
                            </button>
                          )}
                          {isRoot && r.review_status === 'Approved' && (
                            <button
                              type="button"
                              className={`btn btn-sm ${r.is_published_public ? 'btn-danger' : 'btn-primary'}`}
                              disabled={!r.is_published_public && !r.parent_consent}
                              title={!r.is_published_public && !r.parent_consent ? 'Verify Parent Consent first' : undefined}
                              onClick={() => updateRecord(r.id, { is_published_public: !r.is_published_public }, r.is_published_public ? 'Unpublished from website.' : 'Published to public website & hero banner!')}
                            >
                              {r.is_published_public ? 'Unpublish' : 'Publish Publicly'}
                            </button>
                          )}
                          {isRoot && r.review_status === 'Approved' && (
                            <button
                              type="button"
                              className={`btn btn-sm ${inBanner ? 'btn-primary' : ''}`}
                              onClick={() => updateRecord(r.id, { show_in_public_banner: !inBanner }, 'Public hero banner visibility updated.')}
                            >
                              {inBanner ? 'In Banner' : 'Add to Banner'}
                            </button>
                          )}
                          {r.review_status !== 'Archived' && (
                            <button type="button" className="btn btn-sm" onClick={() => updateRecord(r.id, { review_status: 'Archived', is_published_public: false }, 'Archived.')}>Archive</button>
                          )}
                        </>
                      )}
                    </div>
                  </td>
                </tr>
              )
            })}
            {filtered.length === 0 && <tr><td colSpan={8} className="muted">No records found. Click <strong>Auto-Calculate Toppers</strong> or add an achievement above.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  )
}

export function InternalToppersView() {
  const [rows, setRows] = useState([])
  useEffect(() => {
    api('/api/toppers/internal').then((d) => setRows(d.toppers || [])).catch(() => {})
  }, [])
  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <div className="page-header">
        <div>
          <h1 style={{ display: 'flex', alignItems: 'center', gap: 10 }}><Award size={24} /> School Toppers &amp; Achievers</h1>
          <div className="muted">Approved internal achievements — School ERP</div>
        </div>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 14 }}>
        {rows.map((r) => (
          <div key={r.id} className="card" style={{ textAlign: 'center', borderTop: '4px solid #173B64' }}>
            <div style={{ fontSize: 12, fontWeight: 700, color: '#2B7192' }}>Rank #{r.rank_no} · {r.category}</div>
            <h3 style={{ margin: '6px 0 2px', color: '#173B64' }}>{r.student_name}</h3>
            <div className="muted" style={{ fontSize: 12 }}>{[r.class_label, r.academic_year].filter(Boolean).join(' · ')}</div>
            {r.percentage !== null && r.percentage !== undefined && (
              <div className="tabular" style={{ fontSize: 20, fontWeight: 800, color: '#54836A', marginTop: 6 }}>{r.percentage}%</div>
            )}
            {(r.exam_name || r.subject_name) && (
              <div className="muted" style={{ fontSize: 11.5, marginTop: 2 }}>{[r.exam_name, r.subject_name].filter(Boolean).join(' · ')}</div>
            )}
            {r.description && <div style={{ fontSize: 12.5, marginTop: 6 }}>{r.description}</div>}
          </div>
        ))}
        {rows.length === 0 && <div className="card muted">No approved topper records published internally yet.</div>}
      </div>
    </div>
  )
}

function Kpi({ label, value, color = '#0F172A' }) {
  return (
    <div className="card" style={{ textAlign: 'center' }}>
      <div style={{ fontSize: 26, fontWeight: 800, color }}>{value}</div>
      <div className="muted" style={{ fontSize: 11.5 }}>{label}</div>
    </div>
  )
}
