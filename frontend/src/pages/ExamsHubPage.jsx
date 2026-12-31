import React, { useEffect, useMemo, useState } from 'react'
import {
  Award,
  BarChart3,
  CalendarPlus,
  CheckCircle2,
  ClipboardEdit,
  FileText,
  GraduationCap,
  IdCard,
  Printer,
  RefreshCw,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Trophy,
} from 'lucide-react'
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { api } from '../api.js'

export default function ExamsHubPage({ user, activeChild }) {
  const isAdmin = user?.role === 'Admin'
  const isTeacher = user?.role === 'Teacher'
  const isParent = user?.role === 'Parent'

  const tabs = useMemo(() => {
    const base = [
      { id: 'results', label: 'Results Dashboard', icon: BarChart3 },
    ]
    if (isAdmin || isTeacher) {
      base.push({ id: 'marks', label: 'Enter / Update Marks', icon: ClipboardEdit })
    }
    if (isAdmin) {
      base.push({ id: 'schedule', label: 'Exam Dashboard & Schedule', icon: CalendarPlus })
    }
    base.push(
      { id: 'report-cards', label: 'Report Cards', icon: FileText },
      { id: 'hall-tickets', label: 'Hall Tickets', icon: IdCard },
      { id: 'ranks', label: 'Rank List & Toppers', icon: Trophy },
    )
    if (isAdmin) {
      base.push({ id: 'grades', label: 'Grade Scale & Rules', icon: SlidersHorizontal })
    }
    return base
  }, [isAdmin, isTeacher])

  const [tab, setTab] = useState('results')
  const [meta, setMeta] = useState({
    academic_years: [],
    exam_types: [],
    exams: [],
    divisions: [],
    subjects: [],
    rooms: [],
    teachers: [],
    grade_scales: [],
    assigned_pairs: null,
  })
  const [examId, setExamId] = useState('')
  const [divisionId, setDivisionId] = useState('')
  const [subjectId, setSubjectId] = useState('')
  const [maxMarks, setMaxMarks] = useState('50')
  const [minPassMarks, setMinPassMarks] = useState('18')

  const [dashboard, setDashboard] = useState({
    kpis: { students_evaluated: 0, entries: 0, avg_pct: 0, pass_rate: 0, highest_pct: 0 },
    by_subject: [],
    by_class: [],
    grade_distribution: [],
  })
  const [marksRows, setMarksRows] = useState([])
  const [schedules, setSchedules] = useState([])
  const [ranks, setRanks] = useState([])
  const [gradeScales, setGradeScales] = useState([])

  // Students for report card selector
  const [students, setStudents] = useState([])
  const [reportStudentId, setReportStudentId] = useState('')
  const [reportCard, setReportCard] = useState(null)
  const [hallTickets, setHallTickets] = useState({ school_name: '', exam: null, tickets: [] })

  // Admin forms
  const [examForm, setExamForm] = useState({
    name: '',
    exam_type_id: '',
    academic_year_id: '',
    start_date: new Date().toISOString().slice(0, 10),
  })
  const [schedForm, setSchedForm] = useState({
    exam_id: '',
    division_id: '',
    subject_id: '',
    exam_date: new Date().toISOString().slice(0, 10),
    start_time: '09:30',
    end_time: '11:30',
    room_id: '',
    invigilator_user_id: '',
    max_marks: '50',
    min_pass_marks: '18',
    notes: '',
  })

  const [msg, setMsg] = useState('')
  const [err, setErr] = useState('')
  const [loading, setLoading] = useState(false)

  function loadMeta() {
    api('/api/exam-mgmt/meta')
      .then((d) => {
        setMeta(d)
        setGradeScales(d.grade_scales || [])
        const firstExam = d.exams?.[0]?.id ? String(d.exams[0].id) : ''
        const firstDiv = d.divisions?.[0]?.id ? String(d.divisions[0].id) : ''
        const firstSub = d.subjects?.[0]?.id ? String(d.subjects[0].id) : ''
        if (!examId && firstExam) setExamId(firstExam)
        if (!divisionId && firstDiv) setDivisionId(firstDiv)
        if (!subjectId && firstSub) setSubjectId(firstSub)
        setExamForm((f) => ({
          ...f,
          exam_type_id: f.exam_type_id || String(d.exam_types?.[0]?.id || ''),
          academic_year_id: f.academic_year_id || String(d.academic_years?.[0]?.id || ''),
        }))
        setSchedForm((f) => ({
          ...f,
          exam_id: f.exam_id || firstExam,
          division_id: f.division_id || firstDiv,
          subject_id: f.subject_id || firstSub,
        }))
      })
      .catch((e) => setErr(e.message))

    if (isParent) {
      const children = user?.children || []
      setStudents(children)
      const target = activeChild?.id || children[0]?.id
      if (target) setReportStudentId(String(target))
    } else {
      api('/api/student-mgmt/students')
        .then((d) => {
          const list = d.students || []
          setStudents(list)
          if (!reportStudentId && list[0]?.id) setReportStudentId(String(list[0].id))
        })
        .catch(() => {})
    }
  }

  useEffect(loadMeta, [user?.id, activeChild?.id])

  // Keep Teacher subject dropdown locked to valid assigned pairs for chosen division
  const teacherAllowedSubjects = useMemo(() => {
    if (!isTeacher || !Array.isArray(meta.assigned_pairs)) return meta.subjects
    if (!divisionId) return meta.subjects
    const allowedSubIds = new Set(
      meta.assigned_pairs
        .filter((p) => String(p.division_id) === String(divisionId))
        .map((p) => Number(p.subject_id)),
    )
    return meta.subjects.filter((s) => allowedSubIds.has(Number(s.id)))
  }, [isTeacher, meta.assigned_pairs, meta.subjects, divisionId])

  useEffect(() => {
    if (isTeacher && teacherAllowedSubjects.length > 0) {
      const stillValid = teacherAllowedSubjects.some((s) => String(s.id) === String(subjectId))
      if (!stillValid) setSubjectId(String(teacherAllowedSubjects[0].id))
    }
  }, [isTeacher, teacherAllowedSubjects, subjectId])

  function loadTabData() {
    setErr('')
    if (tab === 'results') {
      const qs = new URLSearchParams()
      if (examId) qs.set('exam_id', examId)
      if (divisionId) qs.set('division_id', divisionId)
      api(`/api/exam-mgmt/dashboard?${qs.toString()}`).then(setDashboard).catch((e) => setErr(e.message))
    } else if (tab === 'marks' && (isAdmin || isTeacher)) {
      if (!examId || !divisionId || !subjectId) {
        setMarksRows([])
        return
      }
      setLoading(true)
      api(`/api/exam-mgmt/marks/sheet?exam_id=${examId}&division_id=${divisionId}&subject_id=${subjectId}`)
        .then((d) => {
          const rows = d.rows || []
          setMarksRows(rows)
          if (rows[0]?.max_marks) setMaxMarks(String(rows[0].max_marks))
          if (rows[0]?.min_pass_marks) setMinPassMarks(String(rows[0].min_pass_marks))
        })
        .catch((e) => {
          setMarksRows([])
          setErr(e.message)
        })
        .finally(() => setLoading(false))
    } else if (tab === 'schedule') {
      const qs = new URLSearchParams()
      if (examId) qs.set('exam_id', examId)
      if (divisionId) qs.set('division_id', divisionId)
      api(`/api/exam-mgmt/schedules?${qs.toString()}`).then((d) => setSchedules(d.schedules || [])).catch((e) => setErr(e.message))
    } else if (tab === 'report-cards') {
      if (!examId || !reportStudentId) { setReportCard(null); return }
      api(`/api/exam-mgmt/report-card/${reportStudentId}/${examId}`)
        .then(setReportCard)
        .catch((e) => { setReportCard(null); setErr(e.message) })
    } else if (tab === 'hall-tickets') {
      if (!examId) { setHallTickets({ school_name: '', exam: null, tickets: [] }); return }
      const qs = new URLSearchParams()
      if (divisionId && !isParent) qs.set('division_id', divisionId)
      if (isParent && activeChild?.id) qs.set('student_id', String(activeChild.id))
      api(`/api/exam-mgmt/hall-tickets/${examId}?${qs.toString()}`)
        .then(setHallTickets)
        .catch((e) => setErr(e.message))
    } else if (tab === 'ranks') {
      const qs = new URLSearchParams()
      if (examId) qs.set('exam_id', examId)
      if (isParent) {
        if (!activeChild?.id) {
          setRanks([])
          return
        }
        qs.set('student_id', String(activeChild.id))
      } else if (divisionId) {
        qs.set('division_id', divisionId)
      }
      api(`/api/exam-mgmt/rank-list?${qs.toString()}`).then((d) => setRanks(d.ranks || [])).catch((e) => setErr(e.message))
    } else if (tab === 'grades') {
      api('/api/exam-mgmt/grade-scales').then((d) => setGradeScales(d.grade_scales || [])).catch((e) => setErr(e.message))
    }
  }

  useEffect(loadTabData, [tab, examId, divisionId, subjectId, reportStudentId, activeChild?.id])

  async function saveBulkMarks() {
    setMsg(''); setErr('')
    try {
      const r = await api('/api/exam-mgmt/marks/bulk', {
        method: 'POST',
        body: JSON.stringify({
          exam_id: Number(examId),
          division_id: Number(divisionId),
          subject_id: Number(subjectId),
          max_marks: Number(maxMarks || 50),
          min_pass_marks: Number(minPassMarks || 18),
          entries: marksRows.map((row) => ({
            student_id: row.student_id,
            marks_obtained: row.marks_obtained,
          })),
        }),
      })
      setMsg(`Saved marks for ${r.saved} student(s).`)
      loadTabData()
    } catch (e) { setErr(e.message) }
  }

  async function createExam(e) {
    e.preventDefault(); setMsg(''); setErr('')
    try {
      await api('/api/exam-mgmt/exams', { method: 'POST', body: JSON.stringify(examForm) })
      setMsg(`Created exam: ${examForm.name}`)
      setExamForm((f) => ({ ...f, name: '' }))
      loadMeta()
    } catch (e2) { setErr(e2.message) }
  }

  async function deleteExam(id) {
    if (!window.confirm('Delete this exam and its associated schedule/marks?')) return
    setMsg(''); setErr('')
    try {
      await api(`/api/exam-mgmt/exams/${id}`, { method: 'DELETE' })
      setMsg('Exam deleted.')
      loadMeta()
    } catch (e2) { setErr(e2.message) }
  }

  async function createSchedule(e) {
    e.preventDefault(); setMsg(''); setErr('')
    try {
      await api('/api/exam-mgmt/schedules', {
        method: 'POST',
        body: JSON.stringify({
          ...schedForm,
          exam_id: Number(schedForm.exam_id || examId),
          division_id: Number(schedForm.division_id),
          subject_id: Number(schedForm.subject_id),
          room_id: schedForm.room_id ? Number(schedForm.room_id) : null,
          invigilator_user_id: schedForm.invigilator_user_id ? Number(schedForm.invigilator_user_id) : null,
          max_marks: Number(schedForm.max_marks || 50),
          min_pass_marks: Number(schedForm.min_pass_marks || 18),
        }),
      })
      setMsg('Exam schedule slot saved (no class, room, or invigilator clashes).')
      loadTabData()
    } catch (e2) { setErr(e2.message) }
  }

  async function deleteSchedule(id) {
    setMsg(''); setErr('')
    try {
      await api(`/api/exam-mgmt/schedules/${id}`, { method: 'DELETE' })
      setMsg('Schedule slot removed.')
      loadTabData()
    } catch (e2) { setErr(e2.message) }
  }

  async function syncToppers() {
    setMsg(''); setErr('')
    try {
      const r = await api('/api/exam-mgmt/sync-toppers', {
        method: 'POST',
        body: JSON.stringify({ exam_id: examId ? Number(examId) : null }),
      })
      setMsg(`Synced to School Toppers: ${r.created} new pending record(s) added from ${r.evaluated} eligible students.`)
    } catch (e2) { setErr(e2.message) }
  }

  async function saveGradeScales(e) {
    e.preventDefault(); setMsg(''); setErr('')
    try {
      const r = await api('/api/exam-mgmt/grade-scales', {
        method: 'PUT',
        body: JSON.stringify({ grade_scales: gradeScales }),
      })
      setGradeScales(r.grade_scales || [])
      setMsg('Grade scale rules updated.')
    } catch (e2) { setErr(e2.message) }
  }

  function updateRowMark(studentId, value) {
    setMarksRows((prev) =>
      prev.map((row) => {
        if (row.student_id !== studentId) return row
        const mm = Number(maxMarks || 50)
        const num = value === '' ? '' : Number(value)
        const pct = num !== '' && Number.isFinite(num) && mm > 0 ? Math.round((num / mm) * 1000) / 10 : null
        return { ...row, marks_obtained: value, percentage: pct }
      }),
    )
  }

  const k = dashboard.kpis || {}

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <div className="page-header no-print">
        <div>
          <h1 style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <GraduationCap size={25} color="#2563EB" /> Exams &amp; Results
          </h1>
          <div className="muted">
            {isAdmin
              ? 'Unified examination schedules, clash checks, marks entry, printable report cards, hall tickets, rank lists & grading rules.'
              : isTeacher
                ? 'View results, enter marks strictly for your assigned classes & subjects, and print report cards or hall tickets.'
                : 'View exam performance, printable report cards, hall tickets, and class rankings.'}
          </div>
        </div>
        <div className="row-gap" style={{ flexWrap: 'wrap' }}>
          <button type="button" className="btn btn-sm" onClick={() => { loadMeta(); loadTabData() }}>
            <RefreshCw size={14} /> Refresh
          </button>
          {(tab === 'report-cards' || tab === 'hall-tickets') && (
            <button type="button" className="btn btn-primary btn-sm" onClick={() => window.print()}>
              <Printer size={14} /> Print
            </button>
          )}
        </div>
      </div>

      {/* Horizontal Pill Tab Bar */}
      <div className="pill-tabs no-print" role="tablist" aria-label="Exams & Results views">
        {tabs.map((t) => {
          const Icon = t.icon
          return (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              className={`pill-tab ${tab === t.id ? 'active' : ''}`}
              onClick={() => { setMsg(''); setErr(''); setTab(t.id) }}
            >
              <Icon size={14} />
              <span>{t.label}</span>
            </button>
          )
        })}
      </div>

      {msg && <div className="alert alert-ok no-print">{msg}</div>}
      {err && <div className="alert alert-error no-print">{err}</div>}

      {/* Shared Context Filter Bar */}
      {tab !== 'grades' && (
        <div className="card no-print" style={{ padding: '14px 18px' }}>
          <div className="form-row">
            <label style={{ display: 'grid', gap: 4, minWidth: 200 }}>
              <span className="muted" style={{ fontSize: 11, fontWeight: 600 }}>Examination</span>
              <select value={examId} onChange={(e) => setExamId(e.target.value)}>
                {tab === 'results' || tab === 'ranks' ? <option value="">All Examinations</option> : null}
                {(meta.exams || []).map((ex) => (
                  <option key={ex.id} value={ex.id}>{ex.name} ({ex.exam_type_name})</option>
                ))}
              </select>
            </label>
            {!isParent && tab !== 'report-cards' && (
              <label style={{ display: 'grid', gap: 4, minWidth: 180 }}>
                <span className="muted" style={{ fontSize: 11, fontWeight: 600 }}>Class &amp; Division</span>
                <select value={divisionId} onChange={(e) => setDivisionId(e.target.value)}>
                  {tab !== 'marks' && <option value="">All Classes</option>}
                  {(meta.divisions || []).map((d) => (
                    <option key={d.id} value={d.id}>{d.class_label}</option>
                  ))}
                </select>
              </label>
            )}
            {tab === 'marks' && (isAdmin || isTeacher) && (
              <label style={{ display: 'grid', gap: 4, minWidth: 180 }}>
                <span className="muted" style={{ fontSize: 11, fontWeight: 600 }}>Subject</span>
                <select value={subjectId} onChange={(e) => setSubjectId(e.target.value)}>
                  {teacherAllowedSubjects.length === 0 && <option value="">No assigned subjects</option>}
                  {teacherAllowedSubjects.map((s) => (
                    <option key={s.id} value={s.id}>{s.name}</option>
                  ))}
                </select>
              </label>
            )}
            {tab === 'report-cards' && (
              <label style={{ display: 'grid', gap: 4, minWidth: 240 }}>
                <span className="muted" style={{ fontSize: 11, fontWeight: 600 }}>Student</span>
                <select value={reportStudentId} onChange={(e) => setReportStudentId(e.target.value)}>
                  {students.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.full_name} {s.class_label ? `(${s.class_label})` : ''} {s.reg_no ? `· ${s.reg_no}` : ''}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
        </div>
      )}

      {/* 1. RESULTS DASHBOARD */}
      {tab === 'results' && (
        <div style={{ display: 'grid', gap: 16 }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 14 }}>
            <MetricCard label="Students Evaluated" value={k.students_evaluated ?? 0} tone="#2563EB" />
            <MetricCard label="Marks Recorded" value={k.entries ?? 0} tone="#0F172A" />
            <MetricCard label="Average Score" value={`${k.avg_pct ?? 0}%`} tone="#2563EB" />
            <MetricCard label="Pass Rate" value={`${k.pass_rate ?? 0}%`} tone="#059669" />
            <MetricCard label="Highest Score" value={`${k.highest_pct ?? 0}%`} tone="#D97706" />
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: 16 }}>
            <div className="card">
              <h3 style={{ marginTop: 0 }}>Average % by Subject</h3>
              {dashboard.by_subject.length === 0 ? (
                <div className="muted" style={{ padding: '24px 0' }}>No exam marks recorded for this filter yet.</div>
              ) : (
                <div style={{ width: '100%', height: 260 }}>
                  <ResponsiveContainer>
                    <BarChart data={dashboard.by_subject}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                      <XAxis dataKey="subject" tick={{ fill: '#475569', fontSize: 12 }} />
                      <YAxis domain={[0, 100]} tick={{ fill: '#64748B', fontSize: 12 }} />
                      <Tooltip />
                      <Bar dataKey="avg_pct" name="Average %" fill="#2563EB" radius={[6, 6, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>

            <div className="card">
              <h3 style={{ marginTop: 0 }}>Grade Distribution</h3>
              {dashboard.grade_distribution.length === 0 ? (
                <div className="muted" style={{ padding: '24px 0' }}>No grade rules or marks available yet.</div>
              ) : (
                <div style={{ width: '100%', height: 260 }}>
                  <ResponsiveContainer>
                    <BarChart data={dashboard.grade_distribution}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                      <XAxis dataKey="grade" tick={{ fill: '#475569', fontSize: 12 }} />
                      <YAxis allowDecimals={false} tick={{ fill: '#64748B', fontSize: 12 }} />
                      <Tooltip />
                      <Bar dataKey="count" name="Entries" fill="#059669" radius={[6, 6, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>
          </div>

          <div className="card">
            <h3 style={{ marginTop: 0 }}>Class-wise Average Performance</h3>
            <table>
              <thead><tr><th>Class &amp; Division</th><th>Entries</th><th>Average %</th></tr></thead>
              <tbody>
                {dashboard.by_class.map((c) => (
                  <tr key={c.class_label}>
                    <td><strong>{c.class_label}</strong></td>
                    <td>{c.count}</td>
                    <td><span className={`badge ${c.avg_pct >= 60 ? 'badge-green' : 'badge-gold'}`}>{c.avg_pct}%</span></td>
                  </tr>
                ))}
                {dashboard.by_class.length === 0 && <tr><td colSpan={3} className="muted">No class results available yet.</td></tr>}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 2. ENTER / UPDATE MARKS (Bulk Entry + Teacher RBAC) */}
      {tab === 'marks' && (isAdmin || isTeacher) && (
        <div className="card">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12, marginBottom: 14 }}>
            <div>
              <h3 style={{ margin: 0 }}>Bulk Marks Entry</h3>
              <div className="muted" style={{ fontSize: 12.5 }}>
                {isTeacher
                  ? 'Strictly scoped to classes and subjects assigned to you in the timetable.'
                  : 'Enter marks for all active students in the selected class and subject.'}
              </div>
            </div>
            <div className="row-gap" style={{ flexWrap: 'wrap' }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
                <span className="muted">Max</span>
                <input type="number" min="1" value={maxMarks} onChange={(e) => setMaxMarks(e.target.value)} style={{ width: 76 }} />
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
                <span className="muted">Pass</span>
                <input type="number" min="0" value={minPassMarks} onChange={(e) => setMinPassMarks(e.target.value)} style={{ width: 76 }} />
              </label>
              <button type="button" className="btn btn-primary btn-sm" onClick={saveBulkMarks} disabled={marksRows.length === 0}>
                <CheckCircle2 size={14} /> Save All Marks
              </button>
            </div>
          </div>

          {isTeacher && meta.divisions.length === 0 ? (
            <div className="alert alert-error">
              You do not have any assigned classes or subjects in the timetable yet. Contact Admin to assign your schedule before entering marks.
            </div>
          ) : loading ? (
            <div className="muted">Loading marks sheet…</div>
          ) : (
            <div style={{ overflowX: 'auto' }}>
              <table>
                <thead><tr><th>Roll</th><th>Student</th><th>Reg No</th><th>Marks (/{maxMarks || 50})</th><th>%</th><th>Grade</th></tr></thead>
                <tbody>
                  {marksRows.map((r) => (
                    <tr key={r.student_id}>
                      <td>{r.roll_no ?? '—'}</td>
                      <td><strong>{r.full_name}</strong></td>
                      <td className="muted" style={{ fontSize: 12 }}>{r.reg_no}</td>
                      <td>
                        <input
                          type="number"
                          min="0"
                          max={Number(maxMarks || 50)}
                          step="0.5"
                          value={r.marks_obtained}
                          onChange={(e) => updateRowMark(r.student_id, e.target.value)}
                          placeholder="—"
                          style={{ width: 96 }}
                        />
                      </td>
                      <td>{r.percentage !== null && r.percentage !== undefined ? `${r.percentage}%` : '—'}</td>
                      <td><span className="badge badge-blue">{r.grade || '—'}</span></td>
                    </tr>
                  ))}
                  {marksRows.length === 0 && (
                    <tr><td colSpan={6} className="muted">No active students found for the selected class.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* 3. EXAM DASHBOARD & SCHEDULE (Admin Only) */}
      {tab === 'schedule' && isAdmin && (
        <div style={{ display: 'grid', gap: 16 }}>
          <div className="card">
            <h3 style={{ marginTop: 0 }}>Create New Examination</h3>
            <form onSubmit={createExam} className="form-row">
              <input
                placeholder="Exam Name (e.g. Unit Test 2)"
                value={examForm.name}
                onChange={(e) => setExamForm({ ...examForm, name: e.target.value })}
                required
                style={{ minWidth: 220 }}
              />
              <select value={examForm.exam_type_id} onChange={(e) => setExamForm({ ...examForm, exam_type_id: e.target.value })} required>
                {(meta.exam_types || []).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
              </select>
              <select value={examForm.academic_year_id} onChange={(e) => setExamForm({ ...examForm, academic_year_id: e.target.value })}>
                {(meta.academic_years || []).map((ay) => <option key={ay.id} value={ay.id}>{ay.name}</option>)}
              </select>
              <input type="date" value={examForm.start_date} onChange={(e) => setExamForm({ ...examForm, start_date: e.target.value })} required />
              <button className="btn btn-primary btn-sm"><CalendarPlus size={14} /> Create Exam</button>
            </form>

            <div style={{ overflowX: 'auto', marginTop: 14 }}>
              <table>
                <thead><tr><th>Exam Name</th><th>Type</th><th>Academic Year</th><th>Start Date</th><th>Action</th></tr></thead>
                <tbody>
                  {(meta.exams || []).map((ex) => (
                    <tr key={ex.id}>
                      <td><strong>{ex.name}</strong></td>
                      <td>{ex.exam_type_name}</td>
                      <td>{ex.academic_year_name || '—'}</td>
                      <td>{ex.start_date}</td>
                      <td>
                        <button type="button" className="btn btn-danger btn-sm" onClick={() => deleteExam(ex.id)}>
                          <Trash2 size={13} /> Delete
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="card">
            <h3 style={{ marginTop: 0 }}>Schedule Exam Paper (Automatic Class, Room &amp; Invigilator Clash Checks)</h3>
            <form onSubmit={createSchedule} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(175px, 1fr))', gap: 10 }}>
              <select value={schedForm.exam_id || examId} onChange={(e) => setSchedForm({ ...schedForm, exam_id: e.target.value })} required>
                <option value="">Select Exam</option>
                {(meta.exams || []).map((ex) => <option key={ex.id} value={ex.id}>{ex.name}</option>)}
              </select>
              <select value={schedForm.division_id} onChange={(e) => setSchedForm({ ...schedForm, division_id: e.target.value })} required>
                <option value="">Class &amp; Division</option>
                {(meta.divisions || []).map((d) => <option key={d.id} value={d.id}>{d.class_label}</option>)}
              </select>
              <select value={schedForm.subject_id} onChange={(e) => setSchedForm({ ...schedForm, subject_id: e.target.value })} required>
                <option value="">Subject</option>
                {(meta.subjects || []).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
              <input type="date" value={schedForm.exam_date} onChange={(e) => setSchedForm({ ...schedForm, exam_date: e.target.value })} required />
              <input type="time" value={schedForm.start_time} onChange={(e) => setSchedForm({ ...schedForm, start_time: e.target.value })} required />
              <input type="time" value={schedForm.end_time} onChange={(e) => setSchedForm({ ...schedForm, end_time: e.target.value })} required />
              <select value={schedForm.room_id} onChange={(e) => setSchedForm({ ...schedForm, room_id: e.target.value })}>
                <option value="">Room (Optional)</option>
                {(meta.rooms || []).map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
              </select>
              <select value={schedForm.invigilator_user_id} onChange={(e) => setSchedForm({ ...schedForm, invigilator_user_id: e.target.value })}>
                <option value="">Invigilator (Optional)</option>
                {(meta.teachers || []).map((t) => <option key={t.id} value={t.id}>{t.full_name}</option>)}
              </select>
              <input type="number" placeholder="Max Marks" value={schedForm.max_marks} onChange={(e) => setSchedForm({ ...schedForm, max_marks: e.target.value })} />
              <input type="number" placeholder="Pass Marks" value={schedForm.min_pass_marks} onChange={(e) => setSchedForm({ ...schedForm, min_pass_marks: e.target.value })} />
              <button className="btn btn-primary btn-sm">Add Schedule Slot</button>
            </form>

            <div style={{ overflowX: 'auto', marginTop: 14 }}>
              <table>
                <thead><tr><th>Date</th><th>Time</th><th>Exam</th><th>Class</th><th>Subject</th><th>Room</th><th>Invigilator</th><th>Action</th></tr></thead>
                <tbody>
                  {schedules.map((s) => (
                    <tr key={s.id}>
                      <td>{s.exam_date}</td>
                      <td>{s.start_time}–{s.end_time}</td>
                      <td>{s.exam_name}</td>
                      <td><strong>{s.class_label}</strong></td>
                      <td>{s.subject_name}</td>
                      <td>{s.room_name || '—'}</td>
                      <td>{s.invigilator_name || '—'}</td>
                      <td>
                        <button type="button" className="btn btn-danger btn-sm" onClick={() => deleteSchedule(s.id)}>
                          <Trash2 size={13} />
                        </button>
                      </td>
                    </tr>
                  ))}
                  {schedules.length === 0 && <tr><td colSpan={8} className="muted">No exam papers scheduled yet.</td></tr>}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* 4. REPORT CARDS (Printable) */}
      {tab === 'report-cards' && (
        <div className="card" style={{ borderTop: '4px solid #2563EB' }}>
          {!reportCard ? (
            <div className="muted">Select an exam and student to generate the printable report card.</div>
          ) : (
            <div style={{ display: 'grid', gap: 16 }}>
              <div style={{ textAlign: 'center', borderBottom: '1px solid #E2E8F0', paddingBottom: 14 }}>
                <div style={{ fontSize: 12, fontWeight: 700, color: '#2563EB', letterSpacing: '0.06em', textTransform: 'uppercase' }}>
                  Official Progress Report Card
                </div>
                <h2 style={{ margin: '6px 0 4px', color: '#0F172A' }}>{reportCard.school_name}</h2>
                <div className="muted" style={{ fontSize: 13 }}>
                  {reportCard.exam.name} ({reportCard.exam.exam_type_name}) · Academic Year {reportCard.student.academic_year || 'Current'}
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 10, fontSize: 13.5 }}>
                <div><span className="muted">Student:</span> <strong>{reportCard.student.full_name}</strong></div>
                <div><span className="muted">Reg No:</span> <strong>{reportCard.student.reg_no}</strong></div>
                <div><span className="muted">Class:</span> <strong>{reportCard.student.class_label || '—'}</strong></div>
                <div><span className="muted">Roll No:</span> <strong>{reportCard.student.roll_no ?? '—'}</strong></div>
              </div>

              <table>
                <thead><tr><th>Subject</th><th>Marks Obtained</th><th>Max Marks</th><th>Pass Marks</th><th>%</th><th>Grade</th><th>Status</th></tr></thead>
                <tbody>
                  {reportCard.subjects.map((sub, i) => (
                    <tr key={i}>
                      <td><strong>{sub.subject_name}</strong></td>
                      <td>{sub.marks_obtained}</td>
                      <td>{sub.max_marks}</td>
                      <td>{sub.min_pass_marks}</td>
                      <td>{sub.percentage}%</td>
                      <td><span className="badge badge-blue">{sub.grade}</span></td>
                      <td><span className={`badge ${sub.passed ? 'badge-green' : 'badge-red'}`}>{sub.passed ? 'Pass' : 'Needs Improvement'}</span></td>
                    </tr>
                  ))}
                  {reportCard.subjects.length === 0 && <tr><td colSpan={7} className="muted">No subject marks entered for this exam yet.</td></tr>}
                </tbody>
              </table>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 12, paddingTop: 6 }}>
                <MetricCard label="Total Marks" value={`${reportCard.summary.total_obtained} / ${reportCard.summary.total_max}`} tone="#0F172A" />
                <MetricCard label="Overall Percentage" value={`${reportCard.summary.percentage}%`} tone="#2563EB" />
                <MetricCard label="Final Grade" value={reportCard.summary.grade} tone="#059669" />
                <MetricCard label="Result" value={reportCard.summary.result} tone={reportCard.summary.result === 'PASS' ? '#059669' : '#D97706'} />
              </div>
            </div>
          )}
        </div>
      )}

      {/* 5. HALL TICKETS (Printable) */}
      {tab === 'hall-tickets' && (
        <div style={{ display: 'grid', gap: 16 }}>
          {(hallTickets.tickets || []).length === 0 ? (
            <div className="card muted">No hall tickets available for the selected exam and class.</div>
          ) : (
            (hallTickets.tickets || []).map((t) => (
              <div key={t.id} className="card" style={{ borderLeft: '4px solid #2563EB', breakInside: 'avoid' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 10, borderBottom: '1px solid #E2E8F0', paddingBottom: 10 }}>
                  <div>
                    <div style={{ fontSize: 11, fontWeight: 700, color: '#2563EB', textTransform: 'uppercase', letterSpacing: '0.06em' }}>Examination Hall Ticket</div>
                    <h3 style={{ margin: '2px 0' }}>{hallTickets.school_name}</h3>
                    <div className="muted" style={{ fontSize: 12.5 }}>{hallTickets.exam?.name} ({hallTickets.exam?.exam_type_name})</div>
                  </div>
                  <span className="badge badge-blue">Seat No: {t.seat_no}</span>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 8, margin: '12px 0', fontSize: 13 }}>
                  <div><span className="muted">Student:</span> <strong>{t.full_name}</strong></div>
                  <div><span className="muted">Class:</span> <strong>{t.class_label}</strong></div>
                  <div><span className="muted">Roll No:</span> <strong>{t.roll_no ?? '—'}</strong></div>
                  <div><span className="muted">Reg No:</span> <strong>{t.reg_no}</strong></div>
                </div>
                {(t.papers || []).length > 0 ? (
                  <table>
                    <thead><tr><th>Date</th><th>Time</th><th>Subject</th><th>Room</th></tr></thead>
                    <tbody>
                      {t.papers.map((p, idx) => (
                        <tr key={idx}>
                          <td>{p.exam_date}</td>
                          <td>{p.start_time}–{p.end_time}</td>
                          <td><strong>{p.subject_name}</strong></td>
                          <td>{p.room_name || 'TBA'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : (
                  <div className="muted" style={{ fontSize: 12 }}>No subject papers scheduled yet for {t.class_label}.</div>
                )}
              </div>
            ))
          )}
        </div>
      )}

      {/* 6. RANK LIST & TOPPERS (Tie-Aware) */}
      {tab === 'ranks' && (
        <div className="card">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, marginBottom: 12 }}>
            <div>
              <h3 style={{ margin: 0, display: 'flex', alignItems: 'center', gap: 8 }}>
                <Award size={18} color="#2563EB" /> Tie-Aware Rank List ({ranks.length})
              </h3>
              <div className="muted" style={{ fontSize: 12 }}>Students with identical percentages share the same rank.</div>
            </div>
            {isAdmin && (
              <button type="button" className="btn btn-primary btn-sm" onClick={syncToppers}>
                <Sparkles size={14} /> Sync to School Toppers
              </button>
            )}
          </div>
          <div style={{ overflowX: 'auto' }}>
            <table>
              <thead><tr><th>Rank</th><th>Student</th><th>Reg No</th><th>Class</th><th>Marks</th><th>Percentage</th><th>Grade</th></tr></thead>
              <tbody>
                {ranks.map((r) => (
                  <tr key={r.student_id}>
                    <td><span className={`badge ${r.rank_no <= 3 ? 'badge-green' : 'badge-blue'}`}>#{r.rank_no}</span></td>
                    <td><strong>{r.student_name}</strong></td>
                    <td className="muted" style={{ fontSize: 12 }}>{r.reg_no}</td>
                    <td>{r.class_label}</td>
                    <td>{r.total_marks} / {r.max_marks}</td>
                    <td><strong>{r.percentage}%</strong></td>
                    <td><span className="badge badge-blue">{r.grade}</span></td>
                  </tr>
                ))}
                {ranks.length === 0 && <tr><td colSpan={7} className="muted">No ranked results available for the selected filter.</td></tr>}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 7. GRADE SCALE & RULES (Admin Only) */}
      {tab === 'grades' && isAdmin && (
        <div className="card">
          <h3 style={{ marginTop: 0 }}>Grade Scale &amp; Rules</h3>
          <div className="muted" style={{ fontSize: 12.5, marginBottom: 14 }}>
            Configure percentage bands used automatically across report cards, bulk marks sheets, rank lists, and analytics.
          </div>
          <form onSubmit={saveGradeScales} style={{ display: 'grid', gap: 10, maxWidth: 600 }}>
            {gradeScales.map((g, idx) => (
              <div key={idx} className="form-row" style={{ alignItems: 'center' }}>
                <input
                  placeholder="Grade (e.g. A1)"
                  value={g.grade_label}
                  onChange={(e) => setGradeScales((prev) => prev.map((x, i) => (i === idx ? { ...x, grade_label: e.target.value } : x)))}
                  style={{ width: 110 }}
                  required
                />
                <input
                  type="number"
                  placeholder="Min %"
                  value={g.min_pct}
                  onChange={(e) => setGradeScales((prev) => prev.map((x, i) => (i === idx ? { ...x, min_pct: e.target.value } : x)))}
                  style={{ width: 100 }}
                  required
                />
                <input
                  type="number"
                  placeholder="Max %"
                  value={g.max_pct}
                  onChange={(e) => setGradeScales((prev) => prev.map((x, i) => (i === idx ? { ...x, max_pct: e.target.value } : x)))}
                  style={{ width: 100 }}
                  required
                />
                <button
                  type="button"
                  className="btn btn-danger btn-sm"
                  onClick={() => setGradeScales((prev) => prev.filter((_, i) => i !== idx))}
                >
                  <Trash2 size={13} />
                </button>
              </div>
            ))}
            <div className="row-gap" style={{ marginTop: 6 }}>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setGradeScales((prev) => [...prev, { grade_label: '', min_pct: 0, max_pct: 0 }])}
              >
                + Add Band
              </button>
              <button className="btn btn-primary btn-sm">Save Grade Rules</button>
            </div>
          </form>
        </div>
      )}
    </div>
  )
}

function MetricCard({ label, value, tone = '#0F172A' }) {
  return (
    <div className="card" style={{ padding: '14px 16px', textAlign: 'center' }}>
      <div style={{ fontSize: 22, fontWeight: 800, color: tone }}>{value}</div>
      <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>{label}</div>
    </div>
  )
}
