import React, { useEffect, useState } from 'react'
import { Bell, Calendar, BookOpen, GraduationCap, FileText, Users, ShieldCheck, CheckSquare, FlaskConical } from 'lucide-react'
import { api } from '../api.js'
import FamilyHubSection from './FamilyHubSection.jsx'
import { AnimatedCounter, EmptyState } from '../components/DesignSystem.jsx'

function renderStatValue(val) {
  if (typeof val === 'number') return <AnimatedCounter value={val} />
  if (typeof val === 'string' && /^\d+$/.test(val.trim())) return <AnimatedCounter value={Number(val.trim())} />
  if (typeof val === 'string' && /^\d+(\.\d+)?%$/.test(val.trim())) return <AnimatedCounter value={Number(val.trim().slice(0, -1))} suffix="%" />
  return <span className="tabular">{val}</span>
}

export default function Dashboard({
  user,
  activeChild,
  onNavigate,
  onSelectChild,
  onOpenChildMode,
  onOpenPinModal,
  onOpenProfilePicker,
}) {
  const [stats, setStats] = useState([])
  const [dayPlan, setDayPlan] = useState(null)
  const [selectedDay, setSelectedDay] = useState('')
  const [notifMsg, setNotifMsg] = useState('')
  const [notifs, setNotifs] = useState([])
  const [unreadCount, setUnreadCount] = useState(0)
  const [browserPerm, setBrowserPerm] = useState(typeof Notification !== 'undefined' ? Notification.permission : 'unsupported')

  const isTeacher = user.role === 'Teacher'
  const isParent = user.role === 'Parent'

  useEffect(() => {
    const q = isParent && activeChild ? `?student_id=${activeChild.id}` : ''
    api(`/api/erp/dashboard${q}`).then((d) => setStats(d.stats || [])).catch(() => {})
  }, [user.role, activeChild?.id])

  function loadDayTimetable(day = '') {
    const q = day ? `?day=${encodeURIComponent(day)}` : ''
    api(`/api/teacher/timetable/day${q}`)
      .then((d) => {
        setDayPlan(d)
        setSelectedDay(d.selected_day)
      })
      .catch(() => {})
  }

  function loadNotifications(firePopup = false) {
    if (!isTeacher) return
    api('/api/teacher/notifications').then((d) => {
      const list = d.notifications || []
      setUnreadCount(d.unread_count || 0)
      setNotifs(list)
      if (firePopup && list[0] && list[0].is_read === 0 && typeof Notification !== 'undefined' && Notification.permission === 'granted') {
        new Notification(list[0].title, { body: list[0].body })
      }
    }).catch(() => {})
  }

  async function enableBrowserAlerts() {
    if (typeof Notification === 'undefined') {
      setNotifMsg('Browser notifications are not supported in this browser.')
      return
    }
    const perm = await Notification.requestPermission()
    setBrowserPerm(perm)
    setNotifMsg(perm === 'granted' ? 'Direct browser/phone notifications enabled!' : 'Notification permission was blocked by the browser.')
  }

  async function testDirectNotification() {
    await api('/api/teacher/notifications/test', { method: 'POST' })
    setNotifMsg('Test notification sent to your bell & dashboard' + (browserPerm === 'granted' ? '!' : '.'))
    loadNotifications(true)
  }

  async function markRead(id) {
    await api(`/api/teacher/notifications/${id}/read`, { method: 'PATCH' })
    loadNotifications(false)
  }

  async function markAllRead() {
    await api('/api/teacher/notifications/read-all', { method: 'PATCH' })
    loadNotifications(false)
  }

  useEffect(() => {
    if (isTeacher || user.role === 'Admin') {
      loadDayTimetable()
      loadNotifications(false)
    }
    if (!isTeacher) return undefined
    const t = setInterval(() => loadNotifications(false), 30000)
    return () => clearInterval(t)
  }, [user.role])

  return (
    <div style={{ display: 'grid', gap: 18 }}>
      <div className="page-header" style={{ marginBottom: 0 }}>
        <div>
          <h1>Welcome, {user.full_name}</h1>
          <div className="muted">
            Role: <strong>{user.role}</strong>
            {isParent && activeChild && ` · Viewing: ${activeChild.full_name} (${activeChild.standard_label}-${activeChild.division_name})`}
            {isTeacher && ` · ${user.assigned_divisions?.length || 0} assigned subject-classes`}
          </div>
        </div>
      </div>

      <div className="grid-4">
        {stats.map((s) => (
          <div className="card" key={s.label}>
            <div className="muted" style={{ fontSize: 12.5, fontWeight: 600 }}>{s.label}</div>
            <div className="stat-value">{renderStatValue(s.value)}</div>
          </div>
        ))}
      </div>

      {isParent && (
        <FamilyHubSection
          user={user}
          activeChild={activeChild}
          onSelectChild={onSelectChild}
          onOpenChildMode={onOpenChildMode}
          onOpenPinModal={onOpenPinModal}
          onOpenProfilePicker={onOpenProfilePicker}
          onNavigate={onNavigate}
        />
      )}

      {(isTeacher || user.role === 'Admin') && dayPlan && (
        <div className="card">
          <div className="page-header" style={{ marginBottom: 12 }}>
            <div>
              <h3 style={{ margin: 0, display: 'flex', alignItems: 'center', gap: 8, color: 'var(--navy)' }}>
                <Calendar size={18} color="#2B7192" /> {isTeacher ? 'My' : 'School'} Day-Wise Timetable — {selectedDay}
              </h3>
              <div className="muted" style={{ fontSize: 12.5 }}>Automatically opens today ({dayPlan.today}).</div>
            </div>
            <div className="row-gap">
              {dayPlan.days.map((d) => (
                <button key={d} className={`btn btn-sm ${selectedDay === d ? 'btn-primary' : ''}`} onClick={() => loadDayTimetable(d)}>
                  {d.slice(0, 3)}
                </button>
              ))}
            </div>
          </div>

          <div style={{ overflowX: 'auto' }}>
            <table>
              <thead>
                <tr><th>Time</th><th>Class</th><th>Subject</th><th>Room</th>{user.role === 'Admin' && <th>Teacher</th>}</tr>
              </thead>
              <tbody>
                {dayPlan.periods.map((p) => (
                  <tr key={p.id}>
                    <td><strong>{p.start_time} – {p.end_time}</strong></td>
                    <td>{p.standard_label}-{p.division_name}</td>
                    <td>{p.subject_name}</td>
                    <td>{p.room_name}</td>
                    {user.role === 'Admin' && <td>{p.teacher_name}</td>}
                  </tr>
                ))}
                {!dayPlan.periods.length && (
                  <tr><td colSpan={user.role === 'Admin' ? 5 : 4} className="muted">No classes scheduled for {selectedDay}.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {isTeacher && (
        <div className="card">
          <div className="row-gap" style={{ justifyContent: 'space-between', marginBottom: 8 }}>
            <h3 style={{ margin: 0, display: 'flex', alignItems: 'center', gap: 8, color: 'var(--navy)' }}>
              <Bell size={18} color="#2B7192" /> Direct Class Notifications
            </h3>
            <div className="row-gap">
              <span className={`badge ${unreadCount > 0 ? 'badge-red' : 'badge-green'}`}>
                {unreadCount} unread
              </span>
              <span className={`badge ${browserPerm === 'granted' ? 'badge-green' : 'badge-yellow'}`}>
                {browserPerm === 'granted' ? 'Browser Alerts ON' : 'Alerts Off'}
              </span>
            </div>
          </div>
          <p className="muted" style={{ marginTop: 0 }}>
            Automatic reminders appear here <strong>10 minutes before each class</strong>.
          </p>
          {notifMsg && <div className="alert alert-ok">{notifMsg}</div>}
          <div className="row-gap" style={{ marginBottom: 12 }}>
            {browserPerm !== 'granted' && (
              <button className="btn btn-primary btn-sm" onClick={enableBrowserAlerts}>
                Enable Browser Alerts
              </button>
            )}
            <button className="btn btn-sm" onClick={testDirectNotification}>Send Test Notification</button>
            {unreadCount > 0 && (
              <button className="btn btn-sm" onClick={markAllRead}>Mark All Read</button>
            )}
          </div>

          {notifs.length > 0 ? (
            <div>
              {notifs.slice(0, 6).map((n) => (
                <div
                  key={n.id}
                  className="row-gap"
                  style={{
                    justifyContent: 'space-between',
                    padding: '10px 12px',
                    borderBottom: '1px solid var(--border)',
                    background: n.is_read ? 'transparent' : 'var(--navy-soft)',
                    borderRadius: 8,
                    marginBottom: 4,
                  }}
                >
                  <div>
                    <strong>{n.title}</strong>: {n.body}
                    <div className="muted" style={{ fontSize: '0.78rem' }}>{n.created_at}</div>
                  </div>
                  {!n.is_read && <button className="btn btn-sm" onClick={() => markRead(n.id)}>Mark Read</button>}
                </div>
              ))}
            </div>
          ) : (
            <EmptyState icon={Bell} title="All caught up" description="Automatic class reminders appear here 10 minutes before each scheduled period." />
          )}
        </div>
      )}

      <div className="card">
        <h3 style={{ color: 'var(--navy)' }}>Quick Access</h3>
        <div className="row-gap">
          <button className="btn btn-primary btn-sm" onClick={() => onNavigate('attendance')}><CheckSquare size={14} /> Attendance</button>
          <button className="btn btn-sm" onClick={() => onNavigate('homework')}><FileText size={14} /> Homework</button>
          <button className="btn btn-sm" onClick={() => onNavigate('marks')}><GraduationCap size={14} /> Exams &amp; Results</button>
          <button className="btn btn-sm" onClick={() => onNavigate('timetable')}><Calendar size={14} /> Timetable</button>
          <button className="btn btn-sm" onClick={() => onNavigate('library')}><BookOpen size={14} /> Library</button>
          {isParent && (
            <button className="btn btn-sm" onClick={() => onNavigate('interactive-labs')}><FlaskConical size={14} /> Interactive Labs</button>
          )}
          {user.role === 'Admin' && (
            <>
              <button className="btn btn-sm" onClick={() => onNavigate('stu-dashboard')}><Users size={14} /> Students</button>
              <button className="btn btn-sm" onClick={() => onNavigate('audit')}><ShieldCheck size={14} /> Audit Logs</button>
            </>
          )}
        </div>
      </div>
    </div>
  )
}
