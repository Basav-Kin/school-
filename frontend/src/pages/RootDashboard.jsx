import React, { useEffect, useState } from 'react'
import {
  Activity,
  AlertTriangle,
  BookOpen,
  Bot,
  Calendar,
  CheckCircle2,
  ClipboardCheck,
  CreditCard,
  Globe,
  GraduationCap,
  Layers,
  RefreshCw,
  Server,
  ShieldCheck,
  Sparkles,
  Trophy,
  Users,
} from 'lucide-react'
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { api } from '../api.js'
import InteractiveThreeBanner from '../components/InteractiveThreeBanner.jsx'
import { AnimatedCounter, SkeletonBlock } from '../components/DesignSystem.jsx'

function formatUptime(sec) {
  const h = Math.floor(sec / 3600)
  const m = Math.floor((sec % 3600) / 60)
  const s = sec % 60
  if (h > 0) return `${h}h ${m}m`
  if (m > 0) return `${m}m ${s}s`
  return `${s}s`
}

export default function RootDashboard({ onNavigate }) {
  const [data, setData] = useState(null)
  const [err, setErr] = useState('')
  const [msg, setMsg] = useState('')
  const [loading, setLoading] = useState(true)

  function load() {
    setLoading(true)
    setErr('')
    api('/api/root-admin/dashboard')
      .then((d) => setData(d))
      .catch((e) => setErr(e.message))
      .finally(() => setLoading(false))
  }

  useEffect(load, [])

  async function toggleGlobalBannerToppers() {
    if (!data?.toppers_summary) return
    setMsg(''); setErr('')
    const nextVal = data.toppers_summary.banner_enabled ? 'false' : 'true'
    try {
      await api('/api/toppers/admin/settings', {
        method: 'PUT',
        body: JSON.stringify({ settings: { public_banner_toppers_enabled: nextVal } }),
      })
      setMsg(nextVal === 'true' ? 'Public banner toppers strip enabled.' : 'Public banner toppers strip disabled.')
      load()
    } catch (e) { setErr(e.message) }
  }

  async function toggleTopperBanner(topper) {
    setMsg(''); setErr('')
    try {
      await api(`/api/toppers/admin/${topper.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ show_in_public_banner: !topper.show_in_public_banner }),
      })
      setMsg(`Updated public banner visibility for ${topper.student_name}.`)
      load()
    } catch (e) { setErr(e.message) }
  }

  if (loading && !data) {
    return (
      <div style={{ display: 'grid', gap: 16 }}>
        <SkeletonBlock height={50} width="40%" />
        <div className="grid-4">
          {[0, 1, 2, 3].map((i) => <SkeletonBlock key={i} height={116} />)}
        </div>
        <div className="grid-2">
          <SkeletonBlock height={280} />
          <SkeletonBlock height={280} />
        </div>
      </div>
    )
  }
  if (err && !data) {
    return <div className="alert alert-error">{err}</div>
  }
  if (!data) return null

  const {
    counts,
    attendance,
    attendance_trend = [],
    fees,
    fee_series = [],
    toppers_summary = { banner_enabled: true, public_enabled: true, top3: [] },
    upcoming_exams,
    learning_academy,
    ai_teacher,
    textbook_status,
    pending_approvals,
    recent_activities,
    system_health,
  } = data

  const feeTotal = Math.max((fees.collected || 0) + (fees.pending || 0), 1)
  const feePct = Math.round(((fees.collected || 0) / feeTotal) * 100)
  const lessonsApprovedPct = textbook_status.daily_lessons_total > 0
    ? Math.round((textbook_status.daily_lessons_approved / textbook_status.daily_lessons_total) * 100)
    : 0

  return (
    <div style={{ display: 'grid', gap: 18 }}>
      <div className="page-header" style={{ marginBottom: 0 }}>
        <div>
          <h1 style={{ display: 'flex', alignItems: 'center', gap: 10, color: 'var(--navy)' }}>
            <ShieldCheck size={25} color="#173B64" /> Admin Executive Dashboard
          </h1>
          <div className="muted">
            Live school-wide analytics, finance, attendance trends, toppers banner controls, and system health.
          </div>
        </div>
        <div className="row-gap">
          <button type="button" className="btn btn-sm" onClick={load}>
            <RefreshCw size={14} /> Refresh
          </button>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => onNavigate?.('admin-overview')}>
            <ShieldCheck size={14} /> Admin Management
          </button>
        </div>
      </div>

      {msg && <div className="alert alert-ok" style={{ marginBottom: 0 }}>{msg}</div>}
      {err && <div className="alert alert-error" style={{ marginBottom: 0 }}>{err}</div>}

      {/* 4 Hero KPI Cards */}
      <div className="grid-4">
        <HeroKpi
          icon={Users}
          iconBg="#EBF1F7"
          iconFg="#173B64"
          label="Total Students"
          value={counts.total_students}
          sub={`${counts.active_students} active enrolled`}
          onClick={() => onNavigate?.('stu-dashboard')}
        />
        <HeroKpi
          icon={GraduationCap}
          iconBg="#ECF3EE"
          iconFg="#54836A"
          label="Teachers"
          value={counts.total_teachers}
          sub={`${counts.total_sub_admins} sub-admins · ${counts.total_parents} parents`}
          onClick={() => onNavigate?.('staff-all')}
        />
        <HeroKpi
          icon={Layers}
          iconBg="#FBF2DF"
          iconFg="#B47E1E"
          label="Classes"
          value={counts.total_divisions}
          sub={`${counts.total_standards} standards · ${counts.total_subjects} subjects`}
          onClick={() => onNavigate?.('tt-dashboard')}
        />
        <HeroKpi
          icon={CheckCircle2}
          iconBg="#E9F2F6"
          iconFg="#2B7192"
          label={attendance.is_fallback ? `Attendance (${attendance.date})` : "Today's Attendance"}
          value={Number(attendance.percentage || 0)}
          suffix="%"
          sub={`${attendance.present_count}/${attendance.total_marked} marked`}
          onClick={() => onNavigate?.('att-dashboard')}
        />
      </div>

      {/* Charts Row: Fee Collection Statistics (BarChart) & Attendance Trend (AreaChart) */}
      <div className="grid-2">
        <div className="card">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
            <div>
              <h3 style={{ margin: 0, display: 'flex', alignItems: 'center', gap: 8, color: 'var(--navy)' }}>
                <CreditCard size={18} color="#2B7192" /> Fee Collection Statistics
              </h3>
              <div className="muted tabular" style={{ fontSize: 12 }}>
                Collected ₹{Number(fees.collected || 0).toLocaleString('en-IN')} · Pending ₹{Number(fees.pending || 0).toLocaleString('en-IN')} ({feePct}%)
              </div>
            </div>
            <button type="button" className="btn btn-sm" onClick={() => onNavigate?.('fees')}>Fees</button>
          </div>
          <div style={{ width: '100%', height: 220 }}>
            <ResponsiveContainer>
              <BarChart data={fee_series.length ? fee_series : [{ category: 'No Data', collected: 0, pending: 0 }]}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E7E4DC" />
                <XAxis dataKey="category" tick={{ fontSize: 11, fill: '#64748B' }} />
                <YAxis tick={{ fontSize: 11, fill: '#64748B' }} />
                <Tooltip />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <Bar dataKey="collected" name="Collected (₹)" fill="#173B64" radius={[6, 6, 0, 0]} />
                <Bar dataKey="pending" name="Pending (₹)" fill="#E8B75B" radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="card">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
            <div>
              <h3 style={{ margin: 0, display: 'flex', alignItems: 'center', gap: 8, color: 'var(--navy)' }}>
                <Activity size={18} color="#2B7192" /> Attendance Trend
              </h3>
              <div className="muted" style={{ fontSize: 12 }}>Daily school-wide attendance percentage</div>
            </div>
            <button type="button" className="btn btn-sm" onClick={() => onNavigate?.('att-dashboard')}>Reports</button>
          </div>
          <div style={{ width: '100%', height: 220 }}>
            <ResponsiveContainer>
              <AreaChart data={attendance_trend.length ? attendance_trend : [{ date: attendance.date || 'Today', percentage: attendance.percentage || 0 }]}>
                <defs>
                  <linearGradient id="attFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#2B7192" stopOpacity={0.28} />
                    <stop offset="95%" stopColor="#2B7192" stopOpacity={0.02} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="#E7E4DC" />
                <XAxis dataKey="date" tick={{ fontSize: 11, fill: '#64748B' }} />
                <YAxis domain={[0, 100]} tick={{ fontSize: 11, fill: '#64748B' }} />
                <Tooltip />
                <Area type="monotone" dataKey="percentage" name="Attendance %" stroke="#2B7192" strokeWidth={2.5} fill="url(#attFill)" />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* System Alerts + Pending Approvals + Textbook Status */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: 16 }}>
        <div className="card">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
            <AlertTriangle size={17} color="#B47E1E" />
            <strong>System Alerts ({system_health.alerts?.length || 0})</strong>
            <span className={`badge ${system_health.status === 'Healthy' ? 'badge-green' : 'badge-yellow'}`} style={{ marginLeft: 'auto' }}>
              {system_health.status}
            </span>
          </div>
          <div style={{ display: 'grid', gap: 8 }}>
            {(system_health.alerts || []).map((al, i) => (
              <div key={i} style={{ fontSize: 13, display: 'flex', alignItems: 'center', gap: 8 }}>
                <span className={`badge ${al.level === 'danger' ? 'badge-red' : al.level === 'warning' ? 'badge-yellow' : al.level === 'ok' ? 'badge-green' : 'badge-blue'}`}>
                  {al.level.toUpperCase()}
                </span>
                <span style={{ color: '#0F172A' }}>{al.message}</span>
              </div>
            ))}
          </div>
        </div>

        <div className="card">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
            <h3 style={{ display: 'flex', alignItems: 'center', gap: 8, margin: 0 }}>
              <ClipboardCheck size={18} color="#2563EB" /> Pending Approvals ({pending_approvals.total})
            </h3>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6, fontSize: 13 }}>
            <StatRow label="Content Hub" value={pending_approvals.breakdown.content_hub} />
            <StatRow label="Daily News" value={pending_approvals.breakdown.daily_news} />
            <StatRow label="GK Items" value={pending_approvals.breakdown.gk_items} />
            <StatRow label="Admissions" value={pending_approvals.breakdown.admissions} />
            <StatRow label="Attendance Fixes" value={pending_approvals.breakdown.attendance_corrections} />
            <StatRow label="Staff Leaves" value={pending_approvals.breakdown.staff_leaves} />
            <StatRow label="Mistake Reports" value={pending_approvals.breakdown.content_reports} />
          </div>
        </div>

        <div className="card">
          <h3 style={{ display: 'flex', alignItems: 'center', gap: 8, margin: '0 0 10px' }}>
            <BookOpen size={18} color="#2563EB" /> Textbook &amp; Syllabus Status
          </h3>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6, fontSize: 13 }}>
            <StatRow label="Chapters" value={textbook_status.chapters_total} />
            <StatRow label="Topics" value={textbook_status.topics_total} />
            <StatRow label="Completed Ch." value={textbook_status.chapters_completed} />
            <StatRow label="Uploaded PDFs" value={textbook_status.uploaded_files} />
            <StatRow label="Daily Lessons" value={textbook_status.daily_lessons_total} />
            <StatRow label="Pending Review" value={textbook_status.daily_lessons_pending} />
          </div>
          <ProgressBar label={`Approved daily lessons (${lessonsApprovedPct}%)`} pct={lessonsApprovedPct} />
        </div>
      </div>

      {/* School Toppers (Top 3 + global & per-topper Public Banner toggles) + Upcoming Exams */}
      <div className="grid-2">
        <div className="card">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
            <div>
              <h3 style={{ display: 'flex', alignItems: 'center', gap: 8, margin: 0 }}>
                <Trophy size={18} color="#2563EB" /> School Toppers (Top 3)
              </h3>
              <div className="muted" style={{ fontSize: 12 }}>Control public hero banner toppers strip</div>
            </div>
            <div className="row-gap">
              <button
                type="button"
                className={`btn btn-sm ${toppers_summary.banner_enabled ? 'btn-primary' : ''}`}
                onClick={toggleGlobalBannerToppers}
              >
                <Globe size={13} /> Banner: {toppers_summary.banner_enabled ? 'ON' : 'OFF'}
              </button>
              <button type="button" className="btn btn-sm" onClick={() => onNavigate?.('web-toppers')}>Manage</button>
            </div>
          </div>

          {toppers_summary.top3?.length > 0 ? (
            <div style={{ display: 'grid', gap: 8 }}>
              {toppers_summary.top3.map((t) => (
                <div
                  key={t.id}
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    padding: '10px 12px',
                    borderRadius: 12,
                    border: '1px solid #E2E8F0',
                    background: '#F8FAFC',
                    gap: 10,
                  }}
                >
                  <div>
                    <div style={{ fontWeight: 700, fontSize: 13.5 }}>
                      #{t.rank_no} {t.student_name} <span className="badge badge-blue" style={{ marginLeft: 4 }}>{t.percentage}%</span>
                    </div>
                    <div className="muted" style={{ fontSize: 11.5 }}>
                      {t.class_label || t.category} · {t.review_status}
                    </div>
                  </div>
                  <button
                    type="button"
                    className={`btn btn-sm ${t.show_in_public_banner ? 'btn-primary' : ''}`}
                    onClick={() => toggleTopperBanner(t)}
                  >
                    {t.show_in_public_banner ? 'In Banner' : 'Hidden'}
                  </button>
                </div>
              ))}
            </div>
          ) : (
            <div className="muted">
              No topper records yet. Open <strong>Website Management → Toppers Management</strong> to calculate or add toppers.
            </div>
          )}
        </div>

        <div className="card">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
            <h3 style={{ display: 'flex', alignItems: 'center', gap: 8, margin: 0 }}>
              <Calendar size={18} color="#2563EB" /> {upcoming_exams.is_recent_fallback ? 'Scheduled / Recent Exams' : 'Upcoming Examinations'}
            </h3>
            <button type="button" className="btn btn-sm" onClick={() => onNavigate?.('marks')}>Exams Hub</button>
          </div>
          {upcoming_exams.items?.length > 0 ? (
            <table>
              <thead><tr><th>Examination</th><th>Type</th><th>Start Date</th></tr></thead>
              <tbody>
                {upcoming_exams.items.map((ex) => (
                  <tr key={ex.id}>
                    <td><strong>{ex.name}</strong></td>
                    <td><span className="badge badge-blue">{ex.exam_type}</span></td>
                    <td>{ex.start_date}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <div className="muted">No examinations scheduled yet.</div>
          )}
        </div>
      </div>

      {/* Learning Academy Activity + AI Teacher Usage + System Health */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 16 }}>
        <div className="card">
          <h3 style={{ display: 'flex', alignItems: 'center', gap: 8, margin: '0 0 12px' }}>
            <Sparkles size={18} color="#2563EB" /> Learning Academy Activity
          </h3>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6, fontSize: 13 }}>
            <StatRow label="Abacus Attempts" value={learning_academy.abacus_attempts} />
            <StatRow label="Vedic Maths" value={learning_academy.vedic_sessions} />
            <StatRow label="Brain Gym Plays" value={learning_academy.brain_gym_scores} />
            <StatRow label="Lessons Done" value={learning_academy.daily_lessons_completed} />
            <StatRow label="Quiz Attempts" value={learning_academy.quiz_attempts} />
            <StatRow label="Writing Posts" value={learning_academy.writing_submissions} />
            <StatRow label="Maths Stars" value={learning_academy.total_maths_stars} />
            <StatRow label="GK Correct" value={learning_academy.total_gk_correct} />
          </div>
        </div>

        <div className="card">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
            <h3 style={{ display: 'flex', alignItems: 'center', gap: 8, margin: 0 }}>
              <Bot size={18} color="#2563EB" /> AI Teacher Usage
            </h3>
            <span className="badge badge-blue">{ai_teacher.total_queries} sessions</span>
          </div>
          {ai_teacher.by_character?.length > 0 ? (
            <div style={{ display: 'grid', gap: 6, marginBottom: 10, fontSize: 13 }}>
              {ai_teacher.by_character.map((c) => (
                <StatRow key={c.character_key} label={c.character_key} value={`${c.queries} queries`} />
              ))}
            </div>
          ) : (
            <div className="muted">No AI Teacher sessions yet.</div>
          )}
        </div>

        <div className="card">
          <h3 style={{ display: 'flex', alignItems: 'center', gap: 8, margin: '0 0 12px' }}>
            <Server size={18} color="#2563EB" /> System Health
          </h3>
          <div style={{ display: 'grid', gap: 6, fontSize: 13 }}>
            <StatRow label="API Status" value={system_health.status} />
            <StatRow label="Database" value={data.data_source === 'postgres' || data.data_source === 'supabase' ? 'PostgreSQL' : `SQLite (${system_health.db_size_kb} KB)`} />
            <StatRow label="Server Uptime" value={formatUptime(system_health.uptime_seconds)} />
            <StatRow label="Memory (RSS)" value={`${system_health.memory_mb} MB`} />
            <StatRow label="Node Runtime" value={system_health.node_version} />
            <StatRow label="Section Locks" value={system_health.section_locks_enforced ? 'Enforced' : 'Off'} />
          </div>
        </div>
      </div>

      {/* Interactive 3D School Network Banner */}
      <div className="card" style={{ padding: 0, overflow: 'hidden', position: 'relative' }}>
        <div style={{ padding: '18px 20px 0', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
          <div>
            <h3 style={{ margin: 0 }}>Interactive 3D School Network</h3>
            <div className="muted" style={{ fontSize: 12.5 }}>Live interconnected portal connecting Administration, Faculty, Classrooms, and Families.</div>
          </div>
          <span className="badge badge-blue">Three.js WebGL</span>
        </div>
        <InteractiveThreeBanner variant="dashboard" height={200} />
      </div>

      {/* Recent Administrative Activities */}
      <div className="card">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
          <h3 style={{ display: 'flex', alignItems: 'center', gap: 8, margin: 0 }}>
            <Activity size={18} color="#2563EB" /> Recent Administrative Activities
          </h3>
          <button type="button" className="btn btn-sm" onClick={() => onNavigate?.('audit')}>Full Audit Log</button>
        </div>
        {recent_activities?.length > 0 ? (
          <div style={{ overflowX: 'auto' }}>
            <table>
              <thead>
                <tr><th>Time (UTC)</th><th>User</th><th>Role</th><th>Action</th><th>Details</th></tr>
              </thead>
              <tbody>
                {recent_activities.map((a) => (
                  <tr key={a.id}>
                    <td style={{ whiteSpace: 'nowrap', fontSize: 12 }}>{a.created_at}</td>
                    <td><strong>{a.full_name || 'System'}</strong></td>
                    <td>{a.role_name || '—'}</td>
                    <td><span className="badge badge-blue">{a.action}</span></td>
                    <td style={{ fontSize: 12 }}>{a.details || `${a.entity_type}${a.entity_id ? ` #${a.entity_id}` : ''}`}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="muted">No recent administrative activity.</div>
        )}
      </div>
    </div>
  )
}

function HeroKpi({ icon: Icon, iconBg, iconFg, label, value, suffix = '', sub, onClick }) {
  return (
    <button type="button" className="kpi-hero" onClick={onClick}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <span style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--text-muted)' }}>{label}</span>
        <div className="kpi-icon" style={{ background: iconBg, color: iconFg }}>
          <Icon size={19} />
        </div>
      </div>
      <div style={{ fontSize: 28, fontWeight: 800, color: 'var(--navy)', lineHeight: 1.1, fontFamily: 'var(--font-display)' }}>
        <AnimatedCounter value={value} suffix={suffix} />
      </div>
      <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>{sub}</div>
    </button>
  )
}

function StatRow({ label, value }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '5px 0', borderBottom: '1px dashed #E2E8F0' }}>
      <span className="muted" style={{ fontSize: 12.5 }}>{label}</span>
      <strong style={{ color: '#0F172A', fontSize: 13 }}>{value}</strong>
    </div>
  )
}

function ProgressBar({ label, pct }) {
  const safePct = Math.max(0, Math.min(100, Number(pct) || 0))
  return (
    <div style={{ marginTop: 10 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, marginBottom: 4 }}>
        <span className="muted">{label}</span>
      </div>
      <div style={{ height: 8, borderRadius: 999, background: '#E7E4DC', overflow: 'hidden' }}>
        <div style={{ height: '100%', width: `${safePct}%`, background: '#173B64', borderRadius: 999, transition: 'width 0.45s cubic-bezier(0.16, 1, 0.3, 1)' }} />
      </div>
    </div>
  )
}
