import React, { useEffect, useState } from 'react'
import { api } from '../api.js'

export function TransportPage({ user }) {
  const [data, setData] = useState({ routes: [], vehicles: [], assignments: [] })
  const [form, setForm] = useState({ route_name: '', stops: '', monthly_fee: '900' })
  const load = () => api('/api/extras/transport').then(setData).catch(() => {})
  useEffect(load, [])

  async function addRoute(e) {
    e.preventDefault()
    await api('/api/extras/transport/routes', { method: 'POST', body: JSON.stringify(form) })
    setForm({ route_name: '', stops: '', monthly_fee: '900' })
    load()
  }

  return (
    <div>
      <div className="page-header"><h1>🚌 Transport (Routes &amp; Vehicles)</h1></div>
      {user.role === 'Admin' && (
        <div className="card" style={{ marginBottom: 16 }}>
          <h3>Add Transport Route</h3>
          <form onSubmit={addRoute} className="form-row">
            <input placeholder="Route Name" value={form.route_name} onChange={(e) => setForm({ ...form, route_name: e.target.value })} required />
            <input placeholder="Stops (e.g. A → B → School)" value={form.stops} onChange={(e) => setForm({ ...form, stops: e.target.value })} required />
            <input type="number" placeholder="Monthly Fee" value={form.monthly_fee} onChange={(e) => setForm({ ...form, monthly_fee: e.target.value })} />
            <button className="btn btn-primary">Add Route</button>
          </form>
        </div>
      )}
      <div className="card" style={{ marginBottom: 16 }}>
        <h3>Routes &amp; Vehicles</h3>
        <table>
          <thead><tr><th>Route</th><th>Stops</th><th>Vehicle</th><th>Driver</th><th>Fee / mo</th></tr></thead>
          <tbody>
            {data.routes.map((r) => (
              <tr key={r.id}>
                <td><strong>{r.route_name}</strong></td><td>{r.stops}</td>
                <td>{r.vehicle_no || '—'}</td><td>{r.driver_name ? `${r.driver_name} (${r.driver_phone})` : '—'}</td>
                <td>₹{r.monthly_fee}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="card">
        <h3>Student Assignments</h3>
        <table>
          <thead><tr><th>Student</th><th>Route</th><th>Vehicle</th><th>Pickup Stop</th></tr></thead>
          <tbody>
            {data.assignments.map((a) => (
              <tr key={a.student_id}><td>{a.student_name}</td><td>{a.route_name}</td><td>{a.vehicle_no || '—'}</td><td>{a.pickup_stop}</td></tr>
            ))}
            {!data.assignments.length && <tr><td colSpan="4" className="muted">No transport assignments.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  )
}

export function LibraryPage({ user }) {
  const [data, setData] = useState({ books: [], issues: [] })
  const [students, setStudents] = useState([])
  const [search, setSearch] = useState('')
  const [issueFilter, setIssueFilter] = useState('All')
  const [form, setForm] = useState({ isbn: '', title: '', author: '', category: 'Textbook', total_copies: '5' })
  const [issueForm, setIssueForm] = useState({
    book_id: '',
    student_id: '',
    due_date: new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10),
  })
  const [msg, setMsg] = useState('')
  const [err, setErr] = useState('')
  const canEdit = user.role === 'Admin' || user.role === 'Teacher'

  const load = () => {
    api('/api/extras/library')
      .then((d) => {
        setData(d)
        if (!issueForm.book_id) {
          const avail = (d.books || []).find((b) => b.available_copies > 0)
          if (avail) setIssueForm((f) => ({ ...f, book_id: String(avail.id) }))
        }
      })
      .catch((e) => setErr(e.message))
    if (canEdit) {
      api('/api/erp/students')
        .then((d) => {
          const list = d.students || []
          setStudents(list)
          if (!issueForm.student_id && list[0]) setIssueForm((f) => ({ ...f, student_id: String(list[0].id) }))
        })
        .catch(() => {})
    }
  }
  useEffect(load, [])

  async function addBook(e) {
    e.preventDefault(); setMsg(''); setErr('')
    try {
      await api('/api/extras/library/books', { method: 'POST', body: JSON.stringify(form) })
      setForm({ isbn: '', title: '', author: '', category: 'Textbook', total_copies: '5' })
      setMsg('Book added to library catalog.')
      load()
    } catch (e2) { setErr(e2.message) }
  }

  async function issueBook(e) {
    e.preventDefault(); setMsg(''); setErr('')
    try {
      await api('/api/extras/library/issues', {
        method: 'POST',
        body: JSON.stringify({
          book_id: Number(issueForm.book_id),
          student_id: Number(issueForm.student_id),
          due_date: issueForm.due_date,
        }),
      })
      setMsg('Book issued successfully and available stock updated.')
      load()
    } catch (e2) { setErr(e2.message) }
  }

  async function returnBook(id) {
    setMsg(''); setErr('')
    try {
      await api(`/api/extras/library/issues/${id}/return`, { method: 'PATCH' })
      setMsg('Book marked returned and added back to shelf stock.')
      load()
    } catch (e2) { setErr(e2.message) }
  }

  const today = new Date().toISOString().slice(0, 10)
  const totalCopies = data.books.reduce((a, b) => a + Number(b.total_copies || 0), 0)
  const availCopies = data.books.reduce((a, b) => a + Number(b.available_copies || 0), 0)
  const activeIssues = data.issues.filter((i) => i.status === 'Issued')
  const overdueIssues = activeIssues.filter((i) => i.due_date && i.due_date < today)

  const filteredBooks = data.books.filter((b) => {
    const q = search.trim().toLowerCase()
    if (!q) return true
    return `${b.title} ${b.author} ${b.category} ${b.isbn || ''}`.toLowerCase().includes(q)
  })
  const filteredIssues = data.issues.filter((i) => {
    if (issueFilter === 'Issued') return i.status === 'Issued'
    if (issueFilter === 'Returned') return i.status === 'Returned'
    if (issueFilter === 'Overdue') return i.status === 'Issued' && i.due_date && i.due_date < today
    return true
  })

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <div className="page-header">
        <div>
          <h1>Library Management</h1>
          <div className="muted">Catalog books, issue copies to students, monitor due dates, and track returns in real time.</div>
        </div>
      </div>

      {msg && <div className="alert alert-ok">{msg}</div>}
      {err && <div className="alert alert-error">{err}</div>}

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 14 }}>
        <div className="card" style={{ textAlign: 'center' }}><div style={{ fontSize: 24, fontWeight: 800, color: '#0F172A' }}>{data.books.length}</div><div className="muted" style={{ fontSize: 12 }}>Book Titles</div></div>
        <div className="card" style={{ textAlign: 'center' }}><div style={{ fontSize: 24, fontWeight: 800, color: '#2563EB' }}>{availCopies} / {totalCopies}</div><div className="muted" style={{ fontSize: 12 }}>Available Copies</div></div>
        <div className="card" style={{ textAlign: 'center' }}><div style={{ fontSize: 24, fontWeight: 800, color: '#059669' }}>{activeIssues.length}</div><div className="muted" style={{ fontSize: 12 }}>Currently Issued</div></div>
        <div className="card" style={{ textAlign: 'center' }}><div style={{ fontSize: 24, fontWeight: 800, color: overdueIssues.length > 0 ? '#DC2626' : '#64748B' }}>{overdueIssues.length}</div><div className="muted" style={{ fontSize: 12 }}>Overdue Returns</div></div>
      </div>

      {canEdit && (
        <div className="grid-2">
          <div className="card">
            <h3 style={{ marginTop: 0 }}>Add Book to Catalog</h3>
            <form onSubmit={addBook} style={{ display: 'grid', gap: 10 }}>
              <div className="form-row">
                <input placeholder="ISBN (optional)" value={form.isbn} onChange={(e) => setForm({ ...form, isbn: e.target.value })} />
                <input placeholder="Book Title *" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} required />
              </div>
              <div className="form-row">
                <input placeholder="Author *" value={form.author} onChange={(e) => setForm({ ...form, author: e.target.value })} required />
                <select value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>
                  <option>Textbook</option><option>Reference</option><option>Storybook</option><option>Science</option><option>General</option>
                </select>
                <input type="number" min="1" value={form.total_copies} onChange={(e) => setForm({ ...form, total_copies: e.target.value })} style={{ width: 90 }} />
              </div>
              <button className="btn btn-primary btn-sm" style={{ width: 'fit-content' }}>Add Book</button>
            </form>
          </div>

          <div className="card">
            <h3 style={{ marginTop: 0 }}>Issue Book to Student</h3>
            <form onSubmit={issueBook} style={{ display: 'grid', gap: 10 }}>
              <select value={issueForm.book_id} onChange={(e) => setIssueForm({ ...issueForm, book_id: e.target.value })} required>
                <option value="">Select Available Book</option>
                {data.books.filter((b) => b.available_copies > 0).map((b) => (
                  <option key={b.id} value={b.id}>{b.title} ({b.available_copies} avail.)</option>
                ))}
              </select>
              <select value={issueForm.student_id} onChange={(e) => setIssueForm({ ...issueForm, student_id: e.target.value })} required>
                <option value="">Select Student</option>
                {students.map((s) => (
                  <option key={s.id} value={s.id}>{s.full_name} ({s.standard_label}-{s.division_name})</option>
                ))}
              </select>
              <div className="form-row" style={{ alignItems: 'center' }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5 }}>
                  <span className="muted">Due Date</span>
                  <input type="date" value={issueForm.due_date} onChange={(e) => setIssueForm({ ...issueForm, due_date: e.target.value })} required />
                </label>
                <button className="btn btn-primary btn-sm" disabled={!data.books.some((b) => b.available_copies > 0)}>Issue Book</button>
              </div>
            </form>
          </div>
        </div>
      )}

      <div className="card">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, marginBottom: 12 }}>
          <h3 style={{ margin: 0 }}>Book Catalog ({filteredBooks.length})</h3>
          <input placeholder="Search title, author, category, ISBN…" value={search} onChange={(e) => setSearch(e.target.value)} style={{ minWidth: 240 }} />
        </div>
        <div style={{ overflowX: 'auto' }}>
          <table>
            <thead><tr><th>Title</th><th>Author</th><th>Category</th><th>ISBN</th><th>Stock</th></tr></thead>
            <tbody>
              {filteredBooks.map((b) => (
                <tr key={b.id}>
                  <td><strong>{b.title}</strong></td>
                  <td>{b.author}</td>
                  <td><span className="badge badge-blue">{b.category}</span></td>
                  <td className="muted" style={{ fontSize: 12 }}>{b.isbn || '—'}</td>
                  <td>
                    <span className={`badge ${b.available_copies > 0 ? 'badge-green' : 'badge-red'}`}>
                      {b.available_copies} / {b.total_copies}
                    </span>
                  </td>
                </tr>
              ))}
              {filteredBooks.length === 0 && <tr><td colSpan={5} className="muted">No matching books found.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>

      <div className="card">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, marginBottom: 12 }}>
          <h3 style={{ margin: 0 }}>Issue &amp; Return Register ({filteredIssues.length})</h3>
          <div className="pill-tabs">
            {['All', 'Issued', 'Overdue', 'Returned'].map((st) => (
              <button key={st} type="button" className={`pill-tab ${issueFilter === st ? 'active' : ''}`} onClick={() => setIssueFilter(st)}>
                {st}
              </button>
            ))}
          </div>
        </div>
        <div style={{ overflowX: 'auto' }}>
          <table>
            <thead><tr><th>Book</th><th>Student</th><th>Issued</th><th>Due</th><th>Status</th>{canEdit && <th>Action</th>}</tr></thead>
            <tbody>
              {filteredIssues.map((i) => {
                const isOverdue = i.status === 'Issued' && i.due_date && i.due_date < today
                return (
                  <tr key={i.id}>
                    <td><strong>{i.book_title}</strong></td>
                    <td>{i.student_name}</td>
                    <td>{i.issued_at}</td>
                    <td>{i.due_date}</td>
                    <td>
                      <span className={`badge ${i.status === 'Returned' ? 'badge-green' : isOverdue ? 'badge-red' : 'badge-gold'}`}>
                        {isOverdue ? 'Overdue' : i.status}
                      </span>
                    </td>
                    {canEdit && (
                      <td>
                        {i.status === 'Issued' && (
                          <button type="button" className="btn btn-primary btn-sm" onClick={() => returnBook(i.id)}>
                            Mark Returned
                          </button>
                        )}
                      </td>
                    )}
                  </tr>
                )
              })}
              {filteredIssues.length === 0 && <tr><td colSpan={canEdit ? 6 : 5} className="muted">No issue records match this filter.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}

export function ReportsPage() {
  const [data, setData] = useState(null)
  useEffect(() => { api('/api/extras/reports').then(setData).catch(() => {}) }, [])
  if (!data) return <div className="card muted">Loading analytics…</div>
  const s = data.summary
  return (
    <div>
      <div className="page-header"><h1>📊 Reports &amp; Analytics</h1></div>
      <div className="grid-4" style={{ marginBottom: 16 }}>
        <div className="card"><div className="muted">Active Students</div><div className="stat-value">{s.active_students} / {s.total_students}</div></div>
        <div className="card"><div className="muted">Attendance Rate</div><div className="stat-value">{s.attendance_rate_pct}%</div></div>
        <div className="card"><div className="muted">Fee Collection</div><div className="stat-value">{s.fee_collection_pct}%</div></div>
        <div className="card"><div className="muted">Avg Exam Score</div><div className="stat-value">{s.avg_exam_pct}%</div></div>
      </div>
      <div className="grid-2">
        <div className="card">
          <h3>Operational Snapshot</h3>
          <ul>
            <li><strong>Fees collected:</strong> ₹{Number(s.fee_collected).toLocaleString('en-IN')} / ₹{Number(s.fee_total).toLocaleString('en-IN')}</li>
            <li><strong>Books currently issued:</strong> {s.books_currently_issued}</li>
            <li><strong>Students using transport:</strong> {s.students_using_transport}</li>
          </ul>
        </div>
        <div className="card">
          <h3>Maharashtra State Board Subjects</h3>
          <div className="row-gap">
            {data.subjects.map((sub) => <span key={sub.code} className="badge badge-blue">{sub.name}</span>)}
          </div>
        </div>
      </div>
    </div>
  )
}
