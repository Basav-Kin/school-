import React, { useEffect, useState } from 'react'
import { api } from '../api.js'

const badgeStatus = (s) =>
  s === 'Present' || s === 'Paid' ? 'badge-green' :
  s === 'Late' || s === 'Pending' || s === 'Half-day' ? 'badge-yellow' :
  s === 'Approved Leave' ? 'badge-blue' : 'badge-red'

export function StudentsPage({ user }) {
  const [students, setStudents] = useState([])
  const [certs, setCerts] = useState([])
  const [csv, setCsv] = useState('reg_no,full_name,dob,std,div\nSSA-2026-101,Meera Joshi,2016-05-14,5,A')
  const [msg, setMsg] = useState('')
  const load = () => {
    api('/api/erp/students').then((d) => setStudents(d.students || [])).catch(() => {})
    api('/api/erp/certificates').then((d) => setCerts(d.certificates || [])).catch(() => {})
  }
  useEffect(load, [])

  async function issue(studentId, certType) {
    const r = await api('/api/erp/certificates', { method: 'POST', body: JSON.stringify({ student_id: studentId, cert_type: certType }) })
    setMsg(`Issued ${certType}: ${r.cert_no}`)
    load()
  }

  async function promote(studentId) {
    const r = await api(`/api/extras/students/${studentId}/promote`, { method: 'POST' })
    setMsg(`Promoted to ${r.new_standard}-${r.division}`)
    load()
  }

  async function transferCert(studentId) {
    const r = await api(`/api/extras/students/${studentId}/transfer-certificate`, { method: 'POST' })
    setMsg(`Transfer Certificate issued: ${r.cert_no} (${r.student})`)
    load()
  }

  async function importCsv() {
    const r = await api('/api/erp/students/import-csv', { method: 'POST', body: JSON.stringify({ csv }) })
    setMsg(`Imported ${r.imported} student(s).${r.errors?.length ? ` Errors: ${r.errors.join('; ')}` : ''}`)
    load()
  }

  return (
    <div>
      <div className="page-header"><h1>{user.role === 'Parent' ? 'My Children' : 'Students & Certificates'}</h1></div>
      {msg && <div className="alert alert-ok">{msg}</div>}
      <div className="card" style={{ marginBottom: 16 }}>
        <table>
          <thead><tr><th>Reg No</th><th>Name</th><th>Class</th><th>Medium</th><th>Language</th>{user.role === 'Admin' && <th>Certificates</th>}</tr></thead>
          <tbody>
            {students.map((s) => (
              <tr key={s.id}>
                <td>{s.reg_no}</td>
                <td><strong>{s.full_name}</strong></td>
                <td>{s.standard_label}-{s.division_name}</td>
                <td>{s.medium}</td>
                <td>{s.preferred_language}</td>
                {user.role === 'Admin' && (
                  <td className="row-gap">
                    <button className="btn btn-sm" onClick={() => promote(s.id)}>Promote</button>
                    <button className="btn btn-sm" onClick={() => issue(s.id, 'Bonafide')}>Bonafide</button>
                    <button className="btn btn-sm" onClick={() => issue(s.id, 'ID Card')}>ID Card</button>
                    <button className="btn btn-danger btn-sm" onClick={() => transferCert(s.id)}>TC</button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {user.role === 'Admin' && (
        <div className="card" style={{ marginBottom: 16 }}>
          <h3>Bulk Student Import (CSV)</h3>
          <textarea rows="3" value={csv} onChange={(e) => setCsv(e.target.value)} />
          <button className="btn btn-primary btn-sm" style={{ marginTop: 8 }} onClick={importCsv}>Import CSV</button>
        </div>
      )}
      {certs.length > 0 && (
        <div className="card">
          <h3>Issued Certificates</h3>
          <table>
            <thead><tr><th>Cert No</th><th>Student</th><th>Type</th><th>Issued</th></tr></thead>
            <tbody>{certs.map((c) => <tr key={c.id}><td>{c.cert_no}</td><td>{c.student_name}</td><td>{c.cert_type}</td><td>{c.issued_at}</td></tr>)}</tbody>
          </table>
        </div>
      )}
    </div>
  )
}

export function TimetablePage({ user, activeChild }) {
  const [rows, setRows] = useState([])
  useEffect(() => {
    const q = user.role === 'Parent' && activeChild ? `?student_id=${activeChild.id}` : ''
    api(`/api/erp/timetable${q}`).then((d) => setRows(d.timetable || [])).catch(() => {})
  }, [user.role, activeChild?.id])
  return (
    <div>
      <div className="page-header"><h1>📅 Timetable</h1></div>
      <div className="card">
        <table>
          <thead><tr><th>Class</th><th>Day</th><th>Time</th><th>Subject</th><th>Teacher</th><th>Room</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td>{r.standard_label}-{r.division_name}</td><td><strong>{r.day_of_week}</strong></td>
                <td>{r.start_time}–{r.end_time}</td><td>{r.subject_name}</td><td>{r.teacher_name}</td><td>{r.room_name}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

export function AttendancePage({ user, activeChild }) {
  const [rows, setRows] = useState([])
  const [students, setStudents] = useState([])
  const [parentLeaves, setParentLeaves] = useState([])
  const [parentWarnings, setParentWarnings] = useState([])
  const [leaveForm, setLeaveForm] = useState({
    student_id: activeChild?.id ? String(activeChild.id) : '',
    leave_date: new Date().toISOString().slice(0, 10),
    end_date: new Date().toISOString().slice(0, 10),
    reason: '',
    attachment_file_id: null,
    attachment_name: '',
  })
  const [form, setForm] = useState({ student_id: '', date: new Date().toISOString().slice(0, 10), status: 'Present' })
  const [msg, setMsg] = useState('')
  const [err, setErr] = useState('')
  const canEdit = user.role === 'Admin' || user.role === 'Teacher'
  const isParent = user.role === 'Parent'

  function load() {
    const q = isParent && activeChild ? `?student_id=${activeChild.id}` : ''
    api(`/api/erp/attendance${q}`).then((d) => setRows(d.attendance || [])).catch(() => {})
    if (canEdit) {
      api('/api/erp/students').then((d) => {
        setStudents(d.students || [])
        if (!form.student_id && d.students?.[0]) setForm((f) => ({ ...f, student_id: String(d.students[0].id) }))
      }).catch(() => {})
    }
    if (isParent) {
      api('/api/attendance-mgmt/parent-leaves').then((d) => setParentLeaves(d.leaves || [])).catch(() => {})
      api('/api/attendance-mgmt/parent-warnings').then((d) => setParentWarnings(d.warnings || [])).catch(() => {})
    }
  }
  useEffect(() => {
    if (isParent && activeChild?.id) setLeaveForm((f) => ({ ...f, student_id: String(activeChild.id) }))
    load()
  }, [user.role, activeChild?.id])

  async function save(e) {
    e.preventDefault()
    await api('/api/erp/attendance', { method: 'POST', body: JSON.stringify({ ...form, student_id: Number(form.student_id) }) })
    setMsg('Attendance recorded.')
    load()
  }

  async function onLeaveFile(e) {
    const file = e.target.files?.[0]
    if (!file) return
    const b64 = await new Promise((res) => {
      const r = new FileReader()
      r.onload = () => res(String(r.result).split(',')[1] || '')
      r.readAsDataURL(file)
    })
    const up = await api('/api/files/upload', {
      method: 'POST',
      body: JSON.stringify({ filename: file.name, mime_type: file.type, entity_type: 'leave', content_base64: b64 }),
    })
    setLeaveForm((f) => ({ ...f, attachment_file_id: up.file_id, attachment_name: up.original_name || file.name }))
    setMsg(`Document attached: ${up.original_name || file.name}`)
  }

  async function submitParentLeave(e) {
    e.preventDefault(); setMsg(''); setErr('')
    try {
      await api('/api/attendance-mgmt/parent-leaves', {
        method: 'POST',
        body: JSON.stringify({ ...leaveForm, student_id: Number(leaveForm.student_id) }),
      })
      setMsg('Leave request submitted for approval.')
      setLeaveForm((f) => ({ ...f, reason: '', attachment_file_id: null, attachment_name: '' }))
      load()
    } catch (e2) { setErr(e2.message) }
  }

  async function acknowledgeWarning(id) {
    setMsg(''); setErr('')
    try {
      await api(`/api/attendance-mgmt/warnings/${id}/acknowledge`, { method: 'POST' })
      setMsg('Thank you! You have acknowledged the attendance support notice.')
      load()
    } catch (e2) { setErr(e2.message) }
  }

  const colorMap = {
    Present: { bg: '#d8f3dc', fg: '#1b5e20' },
    Absent: { bg: '#fde2e4', fg: '#b71c1c' },
    Late: { bg: '#fff3b0', fg: '#8a6d00' },
    'Half-day': { bg: '#ffedd5', fg: '#c2410c' },
    'Approved Leave': { bg: '#dbeafe', fg: '#1d4ed8' },
  }

  return (
    <div>
      <div className="page-header"><h1>✅ Attendance</h1></div>
      {msg && <div className="alert alert-ok">{msg}</div>}
      {err && <div className="alert alert-error">{err}</div>}

      {isParent && parentWarnings.length > 0 && (
        <div className="card" style={{ marginBottom: 16, border: '2px solid #2563EB' }}>
          <h3 style={{ marginTop: 0 }}>Attendance Support Notices</h3>
          {parentWarnings.map((w) => (
            <div key={w.id} style={{ padding: '10px 0', borderBottom: '1px solid var(--border)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
              <div style={{ flex: 1 }}>
                <strong>{w.student_name} ({w.attendance_pct}%)</strong>
                <div className="muted" style={{ fontSize: 12.5 }}>{w.message}</div>
              </div>
              {w.acknowledged
                ? <span className="badge badge-green">Acknowledged ({w.acknowledged_at})</span>
                : <button type="button" className="btn btn-primary btn-sm" onClick={() => acknowledgeWarning(w.id)}>Acknowledge Notice</button>}
            </div>
          ))}
        </div>
      )}

      {isParent && (
        <div className="card" style={{ marginBottom: 16 }}>
          <h3 style={{ marginTop: 0 }}>Submit Leave Request</h3>
          <form onSubmit={submitParentLeave}>
            <div className="form-row">
              <select value={leaveForm.student_id} onChange={(e) => setLeaveForm({ ...leaveForm, student_id: e.target.value })} required>
                {(user.children || []).map((c) => <option key={c.id} value={c.id}>{c.full_name} (Std {c.std_number}-{c.division_name})</option>)}
              </select>
              <input type="date" value={leaveForm.leave_date} onChange={(e) => setLeaveForm({ ...leaveForm, leave_date: e.target.value })} required />
              <input type="date" value={leaveForm.end_date} onChange={(e) => setLeaveForm({ ...leaveForm, end_date: e.target.value })} required />
              <input placeholder="Reason for leave *" value={leaveForm.reason} onChange={(e) => setLeaveForm({ ...leaveForm, reason: e.target.value })} required />
            </div>
            <div className="row-gap" style={{ flexWrap: 'wrap' }}>
              <input type="file" accept=".pdf,.png,.jpg,.jpeg,.txt" onChange={onLeaveFile} />
              <button className="btn btn-primary btn-sm">Submit Leave Request</button>
            </div>
          </form>
          {parentLeaves.length > 0 && (
            <table style={{ marginTop: 12 }}>
              <thead><tr><th>Child</th><th>Dates</th><th>Reason</th><th>Status</th></tr></thead>
              <tbody>
                {parentLeaves.map((l) => (
                  <tr key={l.id}>
                    <td>{l.student_name}</td>
                    <td>{l.leave_date}{l.end_date && l.end_date !== l.leave_date ? ` → ${l.end_date}` : ''}</td>
                    <td>{l.reason}{l.attachment_name ? ` (${l.attachment_name})` : ''}</td>
                    <td><span className={`badge ${l.status === 'Approved' ? 'badge-blue' : l.status === 'Rejected' ? 'badge-red' : 'badge-gold'}`}>{l.status}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {canEdit && (
        <div className="card" style={{ marginBottom: 16 }}>
          <h3>Record Attendance</h3>
          <form onSubmit={save} className="form-row">
            <select value={form.student_id} onChange={(e) => setForm({ ...form, student_id: e.target.value })}>
              {students.map((s) => <option key={s.id} value={s.id}>{s.full_name} ({s.standard_label}-{s.division_name})</option>)}
            </select>
            <input type="date" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} required />
            <select value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}>
              {['Present', 'Absent', 'Late', 'Half-day', 'Approved Leave'].map((st) => <option key={st}>{st}</option>)}
            </select>
            <button className="btn btn-primary">Save</button>
          </form>
        </div>
      )}
      <div className="card">
        <table>
          <thead><tr><th>Date</th><th>Student</th><th>Status</th></tr></thead>
          <tbody>
            {rows.map((r) => {
              const c = colorMap[r.status] || { bg: '#f3f4f6', fg: '#374151' }
              return (
                <tr key={r.id}>
                  <td>{r.date}</td>
                  <td>{r.student_name}</td>
                  <td><span style={{ padding: '2px 8px', borderRadius: 99, fontSize: 11, fontWeight: 700, background: c.bg, color: c.fg }}>{r.status}</span></td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </div>
  )
}

export function HomeworkPage({ user, activeChild, prefill }) {
  const [rows, setRows] = useState([])
  const [meta, setMeta] = useState({ divisions: [], subjects: [] })
  const [form, setForm] = useState({ division_id: '', subject_id: '', title: '', instructions: '', due_date: '2027-01-05', file_id: null })
  const [msg, setMsg] = useState('')
  const canEdit = user.role === 'Admin' || user.role === 'Teacher'

  function load() {
    const q = user.role === 'Parent' && activeChild ? `?student_id=${activeChild.id}` : ''
    api(`/api/erp/homework${q}`).then((d) => setRows(d.homework || [])).catch(() => {})
  }
  useEffect(() => {
    load()
    if (canEdit) api('/api/erp/meta').then((m) => {
      setMeta(m)
      setForm((f) => ({
        ...f,
        division_id: prefill?.division_id || f.division_id || String(m.divisions?.[4]?.id || m.divisions?.[0]?.id || ''),
        subject_id: prefill?.subject_id || f.subject_id || String(m.subjects?.[0]?.id || ''),
      }))
    })
  }, [activeChild?.id, prefill?.division_id, prefill?.subject_id])

  async function onFile(e) {
    const file = e.target.files?.[0]
    if (!file) return
    const b64 = await new Promise((res) => {
      const r = new FileReader()
      r.onload = () => res(String(r.result).split(',')[1] || '')
      r.readAsDataURL(file)
    })
    const uploaded = await api('/api/files/upload', {
      method: 'POST',
      body: JSON.stringify({ filename: file.name, mime_type: file.type, entity_type: 'homework', content_base64: b64 }),
    })
    setForm((f) => ({ ...f, file_id: uploaded.file_id }))
    setMsg(`Attached securely: ${uploaded.original_name}`)
  }

  async function create(e) {
    e.preventDefault()
    await api('/api/erp/homework', { method: 'POST', body: JSON.stringify(form) })
    setForm((f) => ({ ...f, title: '', instructions: '', file_id: null }))
    setMsg('Homework posted.')
    load()
  }

  return (
    <div>
      <div className="page-header">
        <div>
          <h1>📖 Homework</h1>
          {prefill?.label && <div className="muted">Pre-selected from timetable: <strong>{prefill.label}</strong></div>}
        </div>
      </div>
      {msg && <div className="alert alert-ok">{msg}</div>}
      {canEdit && (
        <div className="card" style={{ marginBottom: 16 }}>
          <h3>Post Homework (with optional secure PDF/Image/TXT attachment)</h3>
          <form onSubmit={create}>
            <div className="form-row">
              <select value={form.division_id} onChange={(e) => setForm({ ...form, division_id: e.target.value })}>
                {meta.divisions.map((d) => <option key={d.id} value={d.id}>{d.standard_label}-{d.name}</option>)}
              </select>
              <select value={form.subject_id} onChange={(e) => setForm({ ...form, subject_id: e.target.value })}>
                {meta.subjects.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
              <input placeholder="Title" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} required />
              <input type="date" value={form.due_date} onChange={(e) => setForm({ ...form, due_date: e.target.value })} required />
            </div>
            <div className="form-row">
              <input placeholder="Instructions" value={form.instructions} onChange={(e) => setForm({ ...form, instructions: e.target.value })} required />
              <input type="file" accept=".pdf,.png,.jpg,.jpeg,.txt" onChange={onFile} />
            </div>
            <button className="btn btn-primary">Post Homework</button>
          </form>
        </div>
      )}
      <div className="card">
        {rows.map((h) => (
          <div key={h.id} style={{ padding: '10px 0', borderBottom: '1px solid var(--border)' }}>
            <div className="row-gap" style={{ justifyContent: 'space-between' }}>
              <strong>{h.title}</strong>
              <span className="badge badge-blue">Due {h.due_date}</span>
            </div>
            <div className="muted">{h.subject_name} · {h.teacher_name}</div>
            <p style={{ margin: '6px 0' }}>{h.instructions}</p>
            {h.file_id && <a className="btn btn-sm" href={`/api/files/${h.file_id}`}>📎 Download {h.file_name}</a>}
          </div>
        ))}
        {!rows.length && <p className="muted">No homework found.</p>}
      </div>
    </div>
  )
}

export function MarksPage({ user, activeChild }) {
  const [rows, setRows] = useState([])
  useEffect(() => {
    const q = user.role === 'Parent' && activeChild ? `?student_id=${activeChild.id}` : ''
    api(`/api/erp/marks${q}`).then((d) => setRows(d.marks || [])).catch(() => {})
  }, [user.role, activeChild?.id])
  return (
    <div>
      <div className="page-header"><h1>🎓 Examinations &amp; Results</h1></div>
      <div className="card">
        <table>
          <thead><tr><th>Student</th><th>Exam</th><th>Subject</th><th>Marks</th><th>%</th><th>Grade</th><th>Status</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td>{r.student_name}</td><td>{r.exam_name} ({r.exam_type_name})</td><td>{r.subject_name}</td>
                <td>{r.marks_obtained} / {r.max_marks}</td><td>{r.percentage}%</td>
                <td><span className="badge badge-blue">{r.grade}</span></td>
                <td><span className={`badge ${r.passed ? 'badge-green' : 'badge-yellow'}`}>{r.passed ? 'Meets School Cutoff' : 'Review (Verify Board Rules)'}</span></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

export function FeesPage({ user, activeChild }) {
  const isAdmin = user?.role === 'Admin'
  const [tab, setTab] = useState('invoices')
  const [rows, setRows] = useState([])
  const [categories, setCategories] = useState([])
  const [students, setStudents] = useState([])
  const [accounting, setAccounting] = useState({ income: 0, pending: 0, expenses: 0, net_balance: 0, defaulters: [] })
  const [expenses, setExpenses] = useState([])
  const [filterStatus, setFilterStatus] = useState('All')
  const [search, setSearch] = useState('')
  const [payModes, setPayModes] = useState({})
  const [receipt, setReceipt] = useState(null)
  const [invForm, setInvForm] = useState({
    student_id: '',
    fee_category_id: '',
    title: '',
    amount: '',
    concession: '0',
    due_date: new Date(Date.now() + 15 * 86400000).toISOString().slice(0, 10),
  })
  const [expForm, setExpForm] = useState({
    category: 'Utilities',
    description: '',
    amount: '',
    expense_date: new Date().toISOString().slice(0, 10),
  })
  const [msg, setMsg] = useState('')
  const [err, setErr] = useState('')

  const load = () => {
    const q = user.role === 'Parent' && activeChild ? `?student_id=${activeChild.id}` : ''
    api(`/api/erp/fees${q}`).then((d) => setRows(d.fees || [])).catch(() => {})
    api('/api/erp/fee-categories').then((d) => {
      const cats = d.categories || []
      setCategories(cats)
      if (!invForm.fee_category_id && cats[0]) setInvForm((f) => ({ ...f, fee_category_id: String(cats[0].id) }))
    }).catch(() => {})
    if (isAdmin) {
      api('/api/erp/students').then((d) => {
        const list = d.students || []
        setStudents(list)
        if (!invForm.student_id && list[0]) setInvForm((f) => ({ ...f, student_id: String(list[0].id) }))
      }).catch(() => {})
      api('/api/extras/accounting/summary').then(setAccounting).catch(() => {})
      api('/api/extras/expenses').then((d) => setExpenses(d.expenses || [])).catch(() => {})
    }
  }
  useEffect(load, [user.role, activeChild?.id])

  async function createInvoice(e) {
    e.preventDefault(); setMsg(''); setErr('')
    try {
      await api('/api/erp/fees', { method: 'POST', body: JSON.stringify(invForm) })
      setMsg('Fee invoice created.')
      setInvForm((f) => ({ ...f, title: '', amount: '', concession: '0' }))
      load()
    } catch (e2) { setErr(e2.message) }
  }

  async function pay(id) {
    setMsg(''); setErr('')
    try {
      const mode = payModes[id] || 'UPI'
      const r = await api(`/api/erp/fees/${id}/pay`, { method: 'POST', body: JSON.stringify({ payment_mode: mode }) })
      setMsg(`Payment recorded (${mode}). Receipt generated: ${r.receipt_no}.`)
      load()
    } catch (e2) { setErr(e2.message) }
  }

  async function viewReceipt(id) {
    setErr('')
    try {
      const r = await api(`/api/erp/fees/${id}/receipt`)
      setReceipt(r)
    } catch (e2) { setErr(e2.message) }
  }

  async function addExpense(e) {
    e.preventDefault(); setMsg(''); setErr('')
    try {
      await api('/api/extras/expenses', { method: 'POST', body: JSON.stringify(expForm) })
      setMsg('School expense recorded.')
      setExpForm((f) => ({ ...f, description: '', amount: '' }))
      load()
    } catch (e2) { setErr(e2.message) }
  }

  const totalInvoiced = rows.reduce((a, r) => a + (Number(r.amount) - Number(r.concession || 0)), 0)
  const totalCollected = rows.filter((r) => r.status === 'Paid').reduce((a, r) => a + (Number(r.amount) - Number(r.concession || 0)), 0)
  const totalPending = rows.filter((r) => r.status === 'Pending').reduce((a, r) => a + (Number(r.amount) - Number(r.concession || 0)), 0)
  const totalOverdue = rows.filter((r) => r.status === 'Overdue').reduce((a, r) => a + (Number(r.amount) - Number(r.concession || 0)), 0)

  const filtered = rows.filter((r) => {
    if (filterStatus !== 'All' && r.status !== filterStatus) return false
    const q = search.trim().toLowerCase()
    if (!q) return true
    return `${r.student_name} ${r.title} ${r.category_name} ${r.receipt_no || ''}`.toLowerCase().includes(q)
  })

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <div className="page-header no-print">
        <div>
          <h1>Fees, Receipts &amp; Accounting</h1>
          <div className="muted">Generate invoices, record fee payments with receipts, print vouchers, and track expenses &amp; defaulters.</div>
        </div>
        {isAdmin && (
          <div className="pill-tabs">
            <button type="button" className={`pill-tab ${tab === 'invoices' ? 'active' : ''}`} onClick={() => setTab('invoices')}>Invoices &amp; Receipts</button>
            <button type="button" className={`pill-tab ${tab === 'accounting' ? 'active' : ''}`} onClick={() => setTab('accounting')}>Accounting &amp; Defaulters</button>
          </div>
        )}
      </div>

      {msg && <div className="alert alert-ok no-print">{msg}</div>}
      {err && <div className="alert alert-error no-print">{err}</div>}

      {receipt && (
        <div className="card" style={{ borderTop: '4px solid #2563EB' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 10 }}>
            <div>
              <div style={{ fontSize: 11, fontWeight: 700, color: '#2563EB', textTransform: 'uppercase' }}>Official Fee Receipt</div>
              <h2 style={{ margin: '4px 0' }}>{receipt.school_name}</h2>
              <div className="muted" style={{ fontSize: 12.5 }}>Receipt No: <strong>{receipt.receipt.receipt_no}</strong> · Paid On: {receipt.receipt.paid_at || '—'}</div>
            </div>
            <div className="row-gap no-print">
              <button type="button" className="btn btn-primary btn-sm" onClick={() => window.print()}>Print Receipt</button>
              <button type="button" className="btn btn-sm" onClick={() => setReceipt(null)}>Close</button>
            </div>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 10, marginTop: 14, fontSize: 13.5 }}>
            <div><span className="muted">Student:</span> <strong>{receipt.receipt.student_name}</strong></div>
            <div><span className="muted">Class:</span> <strong>{receipt.receipt.class_label}</strong></div>
            <div><span className="muted">Reg No:</span> <strong>{receipt.receipt.reg_no}</strong></div>
            <div><span className="muted">Category:</span> <strong>{receipt.receipt.category_name}</strong></div>
            <div><span className="muted">Invoice:</span> <strong>{receipt.receipt.title}</strong></div>
            <div><span className="muted">Payment Mode:</span> <strong>{receipt.receipt.payment_mode || 'UPI'}</strong></div>
          </div>
          <div style={{ marginTop: 14, padding: '12px 16px', background: '#EFF6FF', borderRadius: 10, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <strong style={{ color: '#0F172A' }}>Net Amount Paid</strong>
            <strong style={{ fontSize: 20, color: '#2563EB' }}>₹{Number(receipt.receipt.net_amount).toLocaleString('en-IN')}</strong>
          </div>
        </div>
      )}

      {tab === 'invoices' && (
        <>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 14 }} className="no-print">
            <div className="card" style={{ textAlign: 'center' }}><div style={{ fontSize: 22, fontWeight: 800, color: '#0F172A' }}>₹{totalInvoiced.toLocaleString('en-IN')}</div><div className="muted" style={{ fontSize: 12 }}>Total Invoiced</div></div>
            <div className="card" style={{ textAlign: 'center' }}><div style={{ fontSize: 22, fontWeight: 800, color: '#059669' }}>₹{totalCollected.toLocaleString('en-IN')}</div><div className="muted" style={{ fontSize: 12 }}>Collected</div></div>
            <div className="card" style={{ textAlign: 'center' }}><div style={{ fontSize: 22, fontWeight: 800, color: '#D97706' }}>₹{totalPending.toLocaleString('en-IN')}</div><div className="muted" style={{ fontSize: 12 }}>Pending</div></div>
            <div className="card" style={{ textAlign: 'center' }}><div style={{ fontSize: 22, fontWeight: 800, color: '#DC2626' }}>₹{totalOverdue.toLocaleString('en-IN')}</div><div className="muted" style={{ fontSize: 12 }}>Overdue</div></div>
          </div>

          {isAdmin && (
            <div className="card no-print">
              <h3 style={{ marginTop: 0 }}>Create New Fee Invoice</h3>
              <form onSubmit={createInvoice} className="form-row">
                <select value={invForm.student_id} onChange={(e) => setInvForm({ ...invForm, student_id: e.target.value })} required>
                  <option value="">Select Student</option>
                  {students.map((s) => <option key={s.id} value={s.id}>{s.full_name} ({s.standard_label}-{s.division_name})</option>)}
                </select>
                <select value={invForm.fee_category_id} onChange={(e) => setInvForm({ ...invForm, fee_category_id: e.target.value })} required>
                  {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
                <input placeholder="Invoice Title (e.g. Term 2 Tuition)" value={invForm.title} onChange={(e) => setInvForm({ ...invForm, title: e.target.value })} required />
                <input type="number" min="1" placeholder="Amount (₹)" value={invForm.amount} onChange={(e) => setInvForm({ ...invForm, amount: e.target.value })} style={{ width: 120 }} required />
                <input type="number" min="0" placeholder="Concession" value={invForm.concession} onChange={(e) => setInvForm({ ...invForm, concession: e.target.value })} style={{ width: 110 }} />
                <input type="date" value={invForm.due_date} onChange={(e) => setInvForm({ ...invForm, due_date: e.target.value })} required />
                <button className="btn btn-primary btn-sm">Create Invoice</button>
              </form>
            </div>
          )}

          <div className="card no-print">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, marginBottom: 12 }}>
              <input placeholder="Search student, invoice, receipt no…" value={search} onChange={(e) => setSearch(e.target.value)} style={{ minWidth: 240 }} />
              <div className="pill-tabs">
                {['All', 'Paid', 'Pending', 'Overdue'].map((st) => (
                  <button key={st} type="button" className={`pill-tab ${filterStatus === st ? 'active' : ''}`} onClick={() => setFilterStatus(st)}>{st}</button>
                ))}
              </div>
            </div>
            <div style={{ overflowX: 'auto' }}>
              <table>
                <thead><tr><th>Student</th><th>Invoice</th><th>Category</th><th>Net Due</th><th>Due</th><th>Status</th><th>Receipt / Action</th></tr></thead>
                <tbody>
                  {filtered.map((r) => (
                    <tr key={r.id}>
                      <td><strong>{r.student_name}</strong><div className="muted" style={{ fontSize: 11 }}>{r.reg_no}</div></td>
                      <td>{r.title}</td>
                      <td>{r.category_name}</td>
                      <td><strong>₹{(r.amount - r.concession).toLocaleString('en-IN')}</strong></td>
                      <td>{r.due_date}</td>
                      <td><span className={`badge ${badgeStatus(r.status)}`}>{r.status}</span></td>
                      <td>
                        {r.status !== 'Paid' ? (
                          <div className="row-gap" style={{ flexWrap: 'nowrap' }}>
                            <select
                              value={payModes[r.id] || 'UPI'}
                              onChange={(e) => setPayModes((p) => ({ ...p, [r.id]: e.target.value }))}
                              style={{ padding: '5px 8px', fontSize: 12 }}
                            >
                              <option>UPI</option><option>Cash</option><option>Bank Transfer</option><option>Cheque</option><option>Online</option>
                            </select>
                            <button type="button" className="btn btn-primary btn-sm" onClick={() => pay(r.id)}>Pay</button>
                          </div>
                        ) : (
                          <button type="button" className="btn btn-sm" onClick={() => viewReceipt(r.id)}>
                            {r.receipt_no} · Print
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                  {filtered.length === 0 && <tr><td colSpan={7} className="muted">No invoices match the current filter.</td></tr>}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {tab === 'accounting' && isAdmin && (
        <div style={{ display: 'grid', gap: 16 }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 14 }}>
            <div className="card" style={{ textAlign: 'center' }}><div style={{ fontSize: 22, fontWeight: 800, color: '#059669' }}>₹{Number(accounting.income).toLocaleString('en-IN')}</div><div className="muted" style={{ fontSize: 12 }}>Fee Income</div></div>
            <div className="card" style={{ textAlign: 'center' }}><div style={{ fontSize: 22, fontWeight: 800, color: '#D97706' }}>₹{Number(accounting.pending).toLocaleString('en-IN')}</div><div className="muted" style={{ fontSize: 12 }}>Pending Dues</div></div>
            <div className="card" style={{ textAlign: 'center' }}><div style={{ fontSize: 22, fontWeight: 800, color: '#DC2626' }}>₹{Number(accounting.expenses).toLocaleString('en-IN')}</div><div className="muted" style={{ fontSize: 12 }}>Total Expenses</div></div>
            <div className="card" style={{ textAlign: 'center' }}><div style={{ fontSize: 22, fontWeight: 800, color: '#2563EB' }}>₹{Number(accounting.net_balance).toLocaleString('en-IN')}</div><div className="muted" style={{ fontSize: 12 }}>Net Balance</div></div>
          </div>

          <div className="card">
            <h3 style={{ marginTop: 0 }}>Record School Expense</h3>
            <form onSubmit={addExpense} className="form-row">
              <select value={expForm.category} onChange={(e) => setExpForm({ ...expForm, category: e.target.value })}>
                <option>Utilities</option><option>Maintenance</option><option>Stationery</option><option>Events</option><option>Salary</option><option>Misc</option>
              </select>
              <input placeholder="Description *" value={expForm.description} onChange={(e) => setExpForm({ ...expForm, description: e.target.value })} required style={{ minWidth: 220 }} />
              <input type="number" min="1" placeholder="Amount (₹)" value={expForm.amount} onChange={(e) => setExpForm({ ...expForm, amount: e.target.value })} style={{ width: 130 }} required />
              <input type="date" value={expForm.expense_date} onChange={(e) => setExpForm({ ...expForm, expense_date: e.target.value })} required />
              <button className="btn btn-primary btn-sm">Add Expense</button>
            </form>
          </div>

          <div className="grid-2">
            <div className="card">
              <h3 style={{ marginTop: 0 }}>Expense Ledger ({expenses.length})</h3>
              <table>
                <thead><tr><th>Date</th><th>Category</th><th>Description</th><th>Amount</th></tr></thead>
                <tbody>
                  {expenses.map((ex) => (
                    <tr key={ex.id}><td>{ex.expense_date}</td><td>{ex.category}</td><td>{ex.description}</td><td><strong>₹{Number(ex.amount).toLocaleString('en-IN')}</strong></td></tr>
                  ))}
                  {expenses.length === 0 && <tr><td colSpan={4} className="muted">No school expenses recorded yet.</td></tr>}
                </tbody>
              </table>
            </div>

            <div className="card">
              <h3 style={{ marginTop: 0 }}>Fee Defaulters ({(accounting.defaulters || []).length})</h3>
              <table>
                <thead><tr><th>Student</th><th>Invoice</th><th>Due Date</th><th>Due</th><th>Status</th></tr></thead>
                <tbody>
                  {(accounting.defaulters || []).map((df) => (
                    <tr key={df.id}>
                      <td><strong>{df.student_name}</strong></td>
                      <td>{df.title}</td>
                      <td>{df.due_date}</td>
                      <td>₹{Number(df.net_due).toLocaleString('en-IN')}</td>
                      <td><span className={`badge ${badgeStatus(df.status)}`}>{df.status}</span></td>
                    </tr>
                  ))}
                  {(accounting.defaulters || []).length === 0 && <tr><td colSpan={5} className="muted">No pending or overdue fees!</td></tr>}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

export function StaffPage() {
  const [rows, setRows] = useState([])
  useEffect(() => { api('/api/erp/staff').then((d) => setRows(d.staff || [])).catch(() => {}) }, [])
  return (
    <div>
      <div className="page-header"><h1>👩‍🏫 Teacher &amp; Staff Management</h1></div>
      <div className="card">
        <table>
          <thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Designation</th><th>Qualification</th><th>Joining</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}><td><strong>{r.full_name}</strong></td><td>{r.email}</td><td>{r.role_name}</td><td>{r.designation || '—'}</td><td>{r.qualification || '—'}</td><td>{r.joining_date || '—'}</td></tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

export function CommunicationPage({ user, activeChild, view }) {
  const isAdmin = user.role === 'Admin'
  const [tab, setTab] = useState('notices')
  const [notices, setNotices] = useState([])
  const [messages, setMessages] = useState([])
  const [contacts, setContacts] = useState([])
  const [complaints, setComplaints] = useState([])
  const [noticeForm, setNoticeForm] = useState({ title: '', body: '', scope: view === 'tp-com-ann' || view === 'tp-cls-ann' ? 'Class' : 'School' })
  const [msgForm, setMsgForm] = useState({ recipient_id: '', body: '' })
  const [subjectTag, setSubjectTag] = useState('General')
  const [searchQuery, setSearchQuery] = useState('')
  const [ticketForm, setTicketForm] = useState({ category: 'Academics', description: '' })
  const [replyMap, setReplyMap] = useState({})
  const [msg, setMsg] = useState('')
  const [err, setErr] = useState('')

  const parentContacts = contacts.filter((c) => c.role_name === 'Parent')
  const visibleContacts = (view === 'tp-com-parents' || view === 'tp-com-class') ? parentContacts : contacts

  const load = () => {
    setErr('')
    api('/api/erp/notices').then((d) => setNotices(d.notices || [])).catch((e) => setErr(e.message))
    api('/api/erp/messages').then((d) => setMessages(d.messages || [])).catch((e) => setErr(e.message))
    api('/api/erp/messages/contacts').then((d) => {
      const list = d.contacts || []
      setContacts(list)
      const preferred = (view === 'tp-com-parents' || view === 'tp-com-class')
        ? list.filter((c) => c.role_name === 'Parent')
        : list
      if (preferred[0]) {
        setMsgForm((f) => ({
          ...f,
          recipient_id: f.recipient_id && preferred.some((c) => String(c.id) === String(f.recipient_id))
            ? f.recipient_id
            : String(preferred[0].id),
        }))
      }
    }).catch((e) => setErr(e.message))
    if (!view) {
      api('/api/extras/complaints').then((d) => setComplaints(d.complaints || [])).catch(() => {})
    }
  }
  useEffect(load, [view])

  async function postNotice(e) {
    e.preventDefault(); setMsg(''); setErr('')
    try {
      const forcedScope = (view === 'tp-com-ann' || view === 'tp-cls-ann') ? 'Class' : (view === 'tp-com-notices' ? 'School' : noticeForm.scope)
      await api('/api/erp/notices', { method: 'POST', body: JSON.stringify({ ...noticeForm, scope: forcedScope }) })
      setNoticeForm({ title: '', body: '', scope: forcedScope })
      setMsg(forcedScope === 'Class' ? 'Class announcement published.' : 'School notice published.')
      load()
    } catch (e2) { setErr(e2.message) }
  }
  async function sendMsg(e) {
    e.preventDefault(); setMsg(''); setErr('')
    if (!msgForm.recipient_id) { setErr('Please select a recipient first.'); return }
    try {
      const finalBody = view === 'tp-com-subj' && subjectTag.trim()
        ? `[${subjectTag.trim()}] ${msgForm.body}`
        : msgForm.body
      await api('/api/erp/messages', { method: 'POST', body: JSON.stringify({ recipient_id: msgForm.recipient_id, body: finalBody, student_id: activeChild?.id }) })
      setMsgForm((f) => ({ ...f, body: '' }))
      setMsg('Message sent.')
      load()
    } catch (e2) { setErr(e2.message) }
  }
  async function submitTicket(e) {
    e.preventDefault(); setMsg(''); setErr('')
    try {
      await api('/api/extras/complaints', { method: 'POST', body: JSON.stringify(ticketForm) })
      setTicketForm({ category: 'Academics', description: '' })
      setMsg('Support request / feedback submitted.')
      load()
    } catch (e2) { setErr(e2.message) }
  }
  async function updateTicket(id, status) {
    setMsg(''); setErr('')
    try {
      await api(`/api/extras/complaints/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status, admin_response: replyMap[id] || '' }),
      })
      setMsg(`Request updated to ${status}.`)
      load()
    } catch (e2) { setErr(e2.message) }
  }

  if (view === 'tp-com-class') {
    const filtered = parentContacts.filter((c) => !searchQuery.trim() || c.full_name.toLowerCase().includes(searchQuery.toLowerCase()))
    return (
      <div style={{ display: 'grid', gap: 16 }}>
        <div className="page-header">
          <div>
            <h1>My Class Parents</h1>
            <div className="muted">Directory of parent contacts you can message directly.</div>
          </div>
          <input placeholder="Search parent name…" value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)} style={{ maxWidth: 260 }} />
        </div>
        {msg && <div className="alert alert-ok">{msg}</div>}
        {err && <div className="alert alert-error">{err}</div>}
        <div className="grid-2">
          <div className="card">
            <h3 style={{ marginTop: 0 }}>Parents ({filtered.length})</h3>
            <table className="table">
              <thead><tr><th>Parent Name</th><th>Role</th><th>Action</th></tr></thead>
              <tbody>
                {filtered.map((c) => (
                  <tr key={c.id}>
                    <td><strong>{c.full_name}</strong></td>
                    <td><span className="badge badge-blue">{c.role_name}</span></td>
                    <td><button type="button" className="btn btn-sm btn-primary" onClick={() => setMsgForm((f) => ({ ...f, recipient_id: String(c.id) }))}>Message</button></td>
                  </tr>
                ))}
                {filtered.length === 0 && <tr><td colSpan={3} className="muted">No parent accounts found.</td></tr>}
              </tbody>
            </table>
          </div>
          <div className="card">
            <h3 style={{ marginTop: 0 }}>Quick Message</h3>
            <form onSubmit={sendMsg} style={{ display: 'grid', gap: 8 }}>
              <select value={msgForm.recipient_id} onChange={(e) => setMsgForm({ ...msgForm, recipient_id: e.target.value })}>
                <option value="">Select parent…</option>
                {parentContacts.map((c) => <option key={c.id} value={c.id}>{c.full_name}</option>)}
              </select>
              <textarea rows="3" placeholder="Write a message to parent…" value={msgForm.body} onChange={(e) => setMsgForm({ ...msgForm, body: e.target.value })} required />
              <button className="btn btn-primary btn-sm" style={{ width: 'fit-content' }}>Send to Parent</button>
            </form>
          </div>
        </div>
      </div>
    )
  }

  if (view === 'tp-com-parents') {
    const parentIds = new Set(parentContacts.map((c) => Number(c.id)))
    const parentMsgs = messages.filter((m) => parentIds.has(Number(m.sender_id)) || parentIds.has(Number(m.recipient_id)))
    return (
      <div style={{ display: 'grid', gap: 16 }}>
        <div className="page-header">
          <div>
            <h1>Parent Messages</h1>
            <div className="muted">Direct one-to-one messages with parents.</div>
          </div>
        </div>
        {msg && <div className="alert alert-ok">{msg}</div>}
        {err && <div className="alert alert-error">{err}</div>}
        <div className="card">
          <h3 style={{ marginTop: 0 }}>Send Message to Parent</h3>
          <form onSubmit={sendMsg} style={{ display: 'grid', gap: 8, marginBottom: 16, maxWidth: 640 }}>
            <select value={msgForm.recipient_id} onChange={(e) => setMsgForm({ ...msgForm, recipient_id: e.target.value })}>
              <option value="">Select parent…</option>
              {visibleContacts.map((c) => <option key={c.id} value={c.id}>{c.full_name} ({c.role_name})</option>)}
            </select>
            <textarea rows="3" placeholder="Write a message to the parent…" value={msgForm.body} onChange={(e) => setMsgForm({ ...msgForm, body: e.target.value })} required />
            <button className="btn btn-primary btn-sm" style={{ width: 'fit-content' }}>Send Message</button>
          </form>
          <h3 style={{ marginTop: 0 }}>Recent Parent Threads ({parentMsgs.length})</h3>
          {parentMsgs.map((m) => (
            <div key={m.id} style={{ padding: '8px 0', borderBottom: '1px solid var(--border)' }}>
              <div className="muted" style={{ fontSize: 12 }}>{m.sender_name} → {m.recipient_name} · {m.created_at ? new Date(m.created_at).toLocaleString() : ''}</div>
              <div style={{ fontSize: 13.5 }}>{m.body}</div>
            </div>
          ))}
          {parentMsgs.length === 0 && <div className="muted">No parent messages yet.</div>}
        </div>
      </div>
    )
  }

  if (view === 'tp-com-subj') {
    const subjMsgs = messages.filter((m) => String(m.body || '').startsWith('['))
    return (
      <div style={{ display: 'grid', gap: 16 }}>
        <div className="page-header">
          <div>
            <h1>Subject-wise Communication</h1>
            <div className="muted">Send subject-tagged updates to parents or staff.</div>
          </div>
        </div>
        {msg && <div className="alert alert-ok">{msg}</div>}
        {err && <div className="alert alert-error">{err}</div>}
        <div className="card">
          <form onSubmit={sendMsg} style={{ display: 'grid', gap: 8, marginBottom: 16, maxWidth: 640 }}>
            <div className="form-row">
              <input placeholder="Subject (e.g. Mathematics)" value={subjectTag} onChange={(e) => setSubjectTag(e.target.value)} required style={{ flex: 1 }} />
              <select value={msgForm.recipient_id} onChange={(e) => setMsgForm({ ...msgForm, recipient_id: e.target.value })} style={{ flex: 1 }}>
                <option value="">Select recipient…</option>
                {contacts.map((c) => <option key={c.id} value={c.id}>{c.full_name} ({c.role_name})</option>)}
              </select>
            </div>
            <textarea rows="3" placeholder="Subject update, homework reminder, or note…" value={msgForm.body} onChange={(e) => setMsgForm({ ...msgForm, body: e.target.value })} required />
            <button className="btn btn-primary btn-sm" style={{ width: 'fit-content' }}>Send Subject Update</button>
          </form>
          <h3 style={{ marginTop: 0 }}>Subject-tagged Messages ({subjMsgs.length})</h3>
          {subjMsgs.map((m) => (
            <div key={m.id} style={{ padding: '8px 0', borderBottom: '1px solid var(--border)' }}>
              <div className="muted" style={{ fontSize: 12 }}>{m.sender_name} → {m.recipient_name} · {m.created_at ? new Date(m.created_at).toLocaleString() : ''}</div>
              <div style={{ fontSize: 13.5 }}>{m.body}</div>
            </div>
          ))}
          {subjMsgs.length === 0 && <div className="muted">No subject-wise messages sent yet.</div>}
        </div>
      </div>
    )
  }

  if (view === 'tp-com-ann' || view === 'tp-cls-ann') {
    const classNotices = notices.filter((n) => n.scope === 'Class')
    return (
      <div style={{ display: 'grid', gap: 16 }}>
        <div className="page-header">
          <div>
            <h1>Class Announcements</h1>
            <div className="muted">Post announcements visible to class parents and students.</div>
          </div>
        </div>
        {msg && <div className="alert alert-ok">{msg}</div>}
        {err && <div className="alert alert-error">{err}</div>}
        <div className="card">
          {(isAdmin || user.role === 'Teacher') && (
            <form onSubmit={postNotice} style={{ display: 'grid', gap: 8, marginBottom: 16, maxWidth: 680 }}>
              <input placeholder="Announcement title" value={noticeForm.title} onChange={(e) => setNoticeForm({ ...noticeForm, title: e.target.value })} required />
              <textarea rows="3" placeholder="Write class announcement…" value={noticeForm.body} onChange={(e) => setNoticeForm({ ...noticeForm, body: e.target.value })} required />
              <button className="btn btn-primary btn-sm" style={{ width: 'fit-content' }}>Publish Class Announcement</button>
            </form>
          )}
          <h3 style={{ marginTop: 0 }}>Published Class Announcements ({classNotices.length})</h3>
          {classNotices.map((n) => (
            <div key={n.id} style={{ padding: '10px 0', borderBottom: '1px solid var(--border)' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                <strong>{n.title}</strong> <span className="badge badge-blue">Class</span>
              </div>
              <div style={{ margin: '4px 0', fontSize: 13.5 }}>{n.body}</div>
              <div className="muted" style={{ fontSize: 12 }}>{n.author_name}</div>
            </div>
          ))}
          {classNotices.length === 0 && <div className="muted">No class announcements yet.</div>}
        </div>
      </div>
    )
  }

  if (view === 'tp-com-notices') {
    const schoolNotices = notices.filter((n) => n.scope === 'School')
    return (
      <div style={{ display: 'grid', gap: 16 }}>
        <div className="page-header">
          <div>
            <h1>School Notices</h1>
            <div className="muted">Official school-wide circulars and announcements.</div>
          </div>
        </div>
        {msg && <div className="alert alert-ok">{msg}</div>}
        {err && <div className="alert alert-error">{err}</div>}
        <div className="card">
          {isAdmin && (
            <form onSubmit={postNotice} style={{ display: 'grid', gap: 8, marginBottom: 16, maxWidth: 680 }}>
              <input placeholder="Notice title" value={noticeForm.title} onChange={(e) => setNoticeForm({ ...noticeForm, title: e.target.value })} required />
              <textarea rows="3" placeholder="Write school-wide notice…" value={noticeForm.body} onChange={(e) => setNoticeForm({ ...noticeForm, body: e.target.value })} required />
              <button className="btn btn-primary btn-sm" style={{ width: 'fit-content' }}>Publish School Notice</button>
            </form>
          )}
          <h3 style={{ marginTop: 0 }}>School Notice Board ({schoolNotices.length})</h3>
          {schoolNotices.map((n) => (
            <div key={n.id} style={{ padding: '10px 0', borderBottom: '1px solid var(--border)' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                <strong>{n.title}</strong> <span className="badge badge-blue">School</span>
              </div>
              <div style={{ margin: '4px 0', fontSize: 13.5 }}>{n.body}</div>
              <div className="muted" style={{ fontSize: 12 }}>{n.author_name}</div>
            </div>
          ))}
          {schoolNotices.length === 0 && <div className="muted">No school notices published yet.</div>}
        </div>
      </div>
    )
  }

  if (view === 'tp-com-hist') {
    const filtered = messages.filter((m) => {
      const q = searchQuery.trim().toLowerCase()
      if (!q) return true
      return `${m.sender_name} ${m.recipient_name} ${m.body}`.toLowerCase().includes(q)
    })
    return (
      <div style={{ display: 'grid', gap: 16 }}>
        <div className="page-header">
          <div>
            <h1>Message History</h1>
            <div className="muted">Full log of all messages sent and received.</div>
          </div>
          <input placeholder="Search messages or people…" value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)} style={{ maxWidth: 280 }} />
        </div>
        {err && <div className="alert alert-error">{err}</div>}
        <div className="card">
          <table className="table">
            <thead><tr><th>From</th><th>To</th><th>Message</th><th>Date</th></tr></thead>
            <tbody>
              {filtered.map((m) => (
                <tr key={m.id}>
                  <td><strong>{m.sender_name}</strong></td>
                  <td>{m.recipient_name}</td>
                  <td>{m.body}</td>
                  <td className="muted" style={{ fontSize: 12 }}>{m.created_at ? new Date(m.created_at).toLocaleString() : '—'}</td>
                </tr>
              ))}
              {filtered.length === 0 && <tr><td colSpan={4} className="muted">No matching messages found.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
    )
  }

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <div className="page-header">
        <div>
          <h1>Notices, Chat &amp; School Helpdesk</h1>
          <div className="muted">Broadcast school notices, direct-message parents &amp; staff, and resolve feedback tickets.</div>
        </div>
        <div className="pill-tabs">
          <button type="button" className={`pill-tab ${tab === 'notices' ? 'active' : ''}`} onClick={() => setTab('notices')}>Notices &amp; Messages</button>
          <button type="button" className={`pill-tab ${tab === 'helpdesk' ? 'active' : ''}`} onClick={() => setTab('helpdesk')}>Helpdesk &amp; Feedback ({complaints.length})</button>
        </div>
      </div>

      {msg && <div className="alert alert-ok">{msg}</div>}
      {err && <div className="alert alert-error">{err}</div>}

      {tab === 'notices' && (
        <div className="grid-2">
          <div className="card">
            <h3 style={{ marginTop: 0 }}>School Notices</h3>
            {(isAdmin || user.role === 'Teacher') && (
              <form onSubmit={postNotice} style={{ display: 'grid', gap: 8, marginBottom: 14 }}>
                <div className="form-row">
                  <input placeholder="Notice title" value={noticeForm.title} onChange={(e) => setNoticeForm({ ...noticeForm, title: e.target.value })} required style={{ flex: 1 }} />
                  {isAdmin && (
                    <select value={noticeForm.scope} onChange={(e) => setNoticeForm({ ...noticeForm, scope: e.target.value })}>
                      <option value="School">Whole School</option>
                      <option value="Class">Class Only</option>
                    </select>
                  )}
                </div>
                <textarea rows="2" placeholder="Notice message" value={noticeForm.body} onChange={(e) => setNoticeForm({ ...noticeForm, body: e.target.value })} required />
                <button className="btn btn-primary btn-sm" style={{ width: 'fit-content' }}>Publish Notice</button>
              </form>
            )}
            {notices.map((n) => (
              <div key={n.id} style={{ padding: '10px 0', borderBottom: '1px solid var(--border)' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                  <strong>{n.title}</strong> <span className="badge badge-blue">{n.scope}</span>
                </div>
                <div style={{ margin: '4px 0', fontSize: 13.5 }}>{n.body}</div>
                <div className="muted" style={{ fontSize: 12 }}>{n.author_name}</div>
              </div>
            ))}
            {notices.length === 0 && <div className="muted">No notices published yet.</div>}
          </div>

          <div className="card">
            <h3 style={{ marginTop: 0 }}>Direct Messages</h3>
            <form onSubmit={sendMsg} style={{ display: 'grid', gap: 8, marginBottom: 14 }}>
              <select value={msgForm.recipient_id} onChange={(e) => setMsgForm({ ...msgForm, recipient_id: e.target.value })}>
                {contacts.map((c) => <option key={c.id} value={c.id}>{c.full_name} ({c.role_name})</option>)}
              </select>
              <textarea rows="2" placeholder="Write a message…" value={msgForm.body} onChange={(e) => setMsgForm({ ...msgForm, body: e.target.value })} required />
              <button className="btn btn-primary btn-sm" style={{ width: 'fit-content' }}>Send Message</button>
            </form>
            {messages.map((m) => (
              <div key={m.id} style={{ padding: '8px 0', borderBottom: '1px solid var(--border)' }}>
                <div className="muted" style={{ fontSize: 12 }}>{m.sender_name} → {m.recipient_name}</div>
                <div style={{ fontSize: 13.5 }}>{m.body}</div>
              </div>
            ))}
            {messages.length === 0 && <div className="muted">No direct messages yet.</div>}
          </div>
        </div>
      )}

      {tab === 'helpdesk' && (
        <div style={{ display: 'grid', gap: 16 }}>
          <div className="card">
            <h3 style={{ marginTop: 0 }}>Submit Feedback or Helpdesk Request</h3>
            <form onSubmit={submitTicket} style={{ display: 'grid', gap: 10, maxWidth: 680 }}>
              <select value={ticketForm.category} onChange={(e) => setTicketForm({ ...ticketForm, category: e.target.value })} style={{ width: 'fit-content' }}>
                <option>Academics</option><option>Transport</option><option>Fees &amp; Receipts</option><option>Safety &amp; Campus</option><option>General</option>
              </select>
              <textarea rows={3} placeholder="Describe your question, request, or feedback…" value={ticketForm.description} onChange={(e) => setTicketForm({ ...ticketForm, description: e.target.value })} required />
              <button className="btn btn-primary btn-sm" style={{ width: 'fit-content' }}>Submit Request</button>
            </form>
          </div>

          <div className="card">
            <h3 style={{ marginTop: 0 }}>Helpdesk Tickets ({complaints.length})</h3>
            <div style={{ overflowX: 'auto' }}>
              <table>
                <thead><tr><th>From</th><th>Category</th><th>Details</th><th>Status</th><th>Response / Action</th></tr></thead>
                <tbody>
                  {complaints.map((c) => (
                    <tr key={c.id}>
                      <td><strong>{c.submitted_by_name}</strong></td>
                      <td><span className="badge badge-blue">{c.category}</span></td>
                      <td style={{ maxWidth: 280 }}>{c.description}</td>
                      <td><span className={`badge ${c.status === 'Resolved' ? 'badge-green' : c.status === 'In Progress' ? 'badge-gold' : 'badge-red'}`}>{c.status}</span></td>
                      <td>
                        {isAdmin ? (
                          <div style={{ display: 'grid', gap: 6, minWidth: 210 }}>
                            <input
                              placeholder="Official response…"
                              value={replyMap[c.id] ?? c.admin_response ?? ''}
                              onChange={(e) => setReplyMap((m) => ({ ...m, [c.id]: e.target.value }))}
                            />
                            <div className="row-gap">
                              <button type="button" className="btn btn-sm" onClick={() => updateTicket(c.id, 'In Progress')}>In Progress</button>
                              <button type="button" className="btn btn-primary btn-sm" onClick={() => updateTicket(c.id, 'Resolved')}>Resolve</button>
                            </div>
                          </div>
                        ) : (
                          <span className="muted" style={{ fontSize: 12.5 }}>{c.admin_response || 'Awaiting response'}</span>
                        )}
                      </td>
                    </tr>
                  ))}
                  {complaints.length === 0 && <tr><td colSpan={5} className="muted">No helpdesk requests submitted yet.</td></tr>}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

export function AuditPage() {
  const [logs, setLogs] = useState([])
  const [search, setSearch] = useState('')
  const [actionFilter, setActionFilter] = useState('')
  useEffect(() => { api('/api/erp/audit-logs').then((d) => setLogs(d.logs || [])).catch(() => {}) }, [])

  const actions = [...new Set(logs.map((l) => l.action).filter(Boolean))].sort()
  const filtered = logs.filter((l) => {
    if (actionFilter && l.action !== actionFilter) return false
    const q = search.trim().toLowerCase()
    if (!q) return true
    return `${l.actor_name || ''} ${l.action} ${l.entity_type || ''} ${l.details || ''}`.toLowerCase().includes(q)
  })

  function exportCsv() {
    const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`
    const csv = [['Time', 'Actor', 'Action', 'Entity', 'Details'].map(esc).join(','), ...filtered.map((l) => [l.created_at, l.actor_name || 'System', l.action, l.entity_type, l.details].map(esc).join(','))].join('\n')
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `audit-logs-${new Date().toISOString().slice(0, 10)}.csv`
    a.click()
    URL.revokeObjectURL(url)
  }

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <div className="page-header">
        <div>
          <h1>System Audit Logs</h1>
          <div className="muted">Immutable trail of school administration, attendance, fee, exam, and security actions.</div>
        </div>
        <button type="button" className="btn btn-primary btn-sm" onClick={exportCsv}>Export CSV</button>
      </div>
      <div className="card">
        <div className="form-row" style={{ marginBottom: 12 }}>
          <input placeholder="Search actor, entity, details…" value={search} onChange={(e) => setSearch(e.target.value)} style={{ minWidth: 240 }} />
          <select value={actionFilter} onChange={(e) => setActionFilter(e.target.value)}>
            <option value="">All Actions ({logs.length})</option>
            {actions.map((a) => <option key={a} value={a}>{a}</option>)}
          </select>
        </div>
        <div style={{ overflowX: 'auto' }}>
          <table>
            <thead><tr><th>Time</th><th>Actor</th><th>Action</th><th>Entity</th><th>Details</th></tr></thead>
            <tbody>
              {filtered.map((l) => (
                <tr key={l.id}>
                  <td style={{ fontSize: 12 }}>{l.created_at}</td>
                  <td><strong>{l.actor_name || 'System'}</strong></td>
                  <td><span className="badge badge-blue">{l.action}</span></td>
                  <td>{l.entity_type}</td>
                  <td style={{ fontSize: 12.5 }}>{l.details}</td>
                </tr>
              ))}
              {filtered.length === 0 && <tr><td colSpan={5} className="muted">No audit entries match this filter.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}
