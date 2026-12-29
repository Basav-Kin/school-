import React, { Suspense, lazy, useEffect, useState } from 'react'
import {
  BookOpen,
  Calendar,
  CalendarClock,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  CreditCard,
  FileText,
  FlaskConical,
  Globe,
  GraduationCap,
  LayoutDashboard,
  Library,
  LogOut,
  MessageSquare,
  PlayCircle,
  Settings,
  ShieldCheck,
  TrendingUp,
  Trophy,
  Users,
  X,
} from 'lucide-react'
import { api } from './api.js'
import Login from './pages/Login.jsx'
import Dashboard from './pages/Dashboard.jsx'
import TodayScreen from './pages/TodayScreen.jsx'
import DailyScheduler from './pages/DailyScheduler.jsx'
import PrivacyCenter from './pages/PrivacyCenter.jsx'
import {
  AttendancePage,
  CommunicationPage,
  FeesPage,
  HomeworkPage,
  StudentsPage,
  AuditPage,
} from './pages/ErpPages.jsx'
import { LibraryPage } from './pages/ExtrasPages.jsx'
import RootAdminPage from './pages/RootAdminPage.jsx'
import RootDashboard from './pages/RootDashboard.jsx'
import StaffManagementPage from './pages/StaffManagementPage.jsx'
import TimetableManagementPage from './pages/TimetableManagementPage.jsx'
import ClassTimetableView from './pages/ClassTimetableView.jsx'
import SchoolCalendarActions from './pages/SchoolCalendarActions.jsx'
import AttendanceManagementPage from './pages/AttendanceManagementPage.jsx'
import StudentManagementPage from './pages/StudentManagementPage.jsx'
import TeacherPortalPage from './pages/TeacherPortalPage.jsx'
import StudentMyQuizzesPage from './pages/StudentMyQuizzesPage.jsx'
import { ChildMySubjectsView, ChildMyProgressView } from './pages/ChildLearningViews.jsx'
import PublicWebsite from './pages/PublicWebsite.jsx'
import WebsiteManagementPage from './pages/WebsiteManagementPage.jsx'
import ToppersManagementPage, { InternalToppersView } from './pages/ToppersManagementPage.jsx'
import ExamsHubPage from './pages/ExamsHubPage.jsx'
import NotificationBar from './components/NotificationBar.jsx'
import { ParentProfilePicker, ParentPinModal } from './components/ParentProfilePicker.jsx'
import SecuritySettingsPanel from './components/SecuritySettingsPanel.jsx'
import { SkeletonBlock } from './components/DesignSystem.jsx'

const InteractiveLabsPage = lazy(() => import('./pages/InteractiveLabsPage.jsx'))

export default function App() {
  const [user, setUser] = useState(null)
  const [checking, setChecking] = useState(true)
  const [page, setPage] = useState('dashboard')
  const [pageHistory, setPageHistory] = useState([])
  const [activeChildId, setActiveChildId] = useState(null)
  const [navPrefill, setNavPrefill] = useState(null)
  const [menuOpen, setMenuOpen] = useState(false)
  const [sidebarOpen, setSidebarOpen] = useState(true)
  const [adminMenuOpen, setAdminMenuOpen] = useState(false)
  const [timetableMenuOpen, setTimetableMenuOpen] = useState(false)
  const [attMenuOpen, setAttMenuOpen] = useState(false)
  const [stuMenuOpen, setStuMenuOpen] = useState(false)
  const [webMenuOpen, setWebMenuOpen] = useState(false)
  const [childMode, setChildMode] = useState(false)
  const [showProfilePicker, setShowProfilePicker] = useState(false)
  const [pinModal, setPinModal] = useState(null) // { mode: 'setup'|'change'|'unlock', pendingChildId?: number }
  const [showLogin, setShowLogin] = useState(() => {
    try {
      const sp = new URLSearchParams(window.location.search)
      return window.location.pathname === '/login' || sp.has('invite')
    } catch { return false }
  })
  const [tpOpenGroup, setTpOpenGroup] = useState('Dashboard')

  // Section 3B — Students (5 items)
  const STUDENT_SUBMENU = [
    { id: 'stu-dashboard', label: 'Students Dashboard' },
    { id: 'stu-all', label: 'All Students' },
    { id: 'stu-add', label: 'Add New Student' },
    { id: 'stu-profile', label: 'Student Profile' },
    { id: 'stu-assign', label: 'Assign Class & Division' },
  ]
  const STUDENT_SUBMENU_IDS = new Set([
    ...STUDENT_SUBMENU.map((x) => x.id),
    'stu-parents', 'stu-promote', 'stu-docs', 'stu-io', 'stu-progress',
  ])

  // Section 3B — Timetable (8 sidebar items; extra 6 live in Dashboard Header Dropdown)
  const TIMETABLE_SUBMENU = [
    { id: 'tt-dashboard', label: 'Timetable Dashboard' },
    { id: 'tt-create', label: 'Create Timetable' },
    { id: 'tt-teacher', label: 'Teacher-wise Timetable' },
    { id: 'tt-my', label: 'My Teaching Timetable' },
    { id: 'tt-subject', label: 'Subject-wise Timetable' },
    { id: 'tt-allocation', label: 'Teacher & Classroom Allocation' },
    { id: 'tt-weekly', label: 'Weekly / Monthly View' },
    { id: 'tt-settings', label: 'Timetable Settings' },
  ]
  const TIMETABLE_SUBMENU_IDS = new Set([
    ...TIMETABLE_SUBMENU.map((x) => x.id),
    'tt-class', 'tt-periods', 'tt-substitution', 'tt-student', 'tt-notifications', 'tt-reports',
  ])

  // Section 3B — Student Attendance (7 unique items)
  const ATTENDANCE_SUBMENU = [
    { id: 'att-mark', label: 'Mark Attendance' },
    { id: 'att-dashboard', label: 'Attendance Dashboard' },
    { id: 'att-calendar', label: 'Attendance Calendar' },
    { id: 'att-low', label: 'Low Attendance' },
    { id: 'att-leave-req', label: 'Leave Management' },
    { id: 'att-rep-monthly', label: 'Reports & Export' },
    { id: 'att-set-rules', label: 'Attendance Settings' },
  ]
  const ATTENDANCE_SUBMENU_IDS = new Set([
    ...ATTENDANCE_SUBMENU.map((x) => x.id),
    'att-today', 'att-class', 'att-student', 'att-daily-reg', 'att-monthly-reg',
    'att-absent', 'att-late', 'att-halfday', 'att-std-reports', 'att-div-reports',
    'att-subject', 'att-defaulters', 'att-corrections', 'att-pending',
    'att-leave-review', 'att-leave-approved', 'att-leave-rejected', 'att-leave-hist',
    'att-rep-daily', 'att-rep-annual', 'att-rep-pct', 'att-rep-compare', 'att-export',
    'att-set-days', 'att-set-holidays', 'att-set-late', 'att-set-half', 'att-set-lock',
  ])

  // Section 3B — Website Management (includes Toppers Management)
  const WEBSITE_SUBMENU = [
    { id: 'web-dashboard', label: 'Website Dashboard' },
    { id: 'web-banners', label: 'Banner Management' },
    { id: 'web-toppers', label: 'Toppers Management' },
    { id: 'web-info', label: 'School Info & About' },
    { id: 'web-announcements', label: 'Public Announcements' },
    { id: 'web-enquiries', label: 'Admission Enquiries' },
    { id: 'web-gallery', label: 'School Gallery' },
    { id: 'web-contact', label: 'Contact & SEO Settings' },
    { id: 'web-preview', label: 'Website Preview' },
  ]
  const WEBSITE_SUBMENU_IDS = new Set(WEBSITE_SUBMENU.map((x) => x.id))

  // Section 3B — Admin Management (3 sidebar items; full 10 pills inside Admin Overview)
  const ADMIN_SUBMENU = [
    { id: 'admin-overview', label: 'Admin Overview' },
    { id: 'admin-suspended', label: 'Suspended / Deactivated Admins' },
    { id: 'admin-settings', label: 'Admin Settings' },
  ]
  const ADMIN_SUBMENU_IDS = new Set([
    ...ADMIN_SUBMENU.map((x) => x.id),
    'admin-create', 'admin-all', 'admin-departments', 'admin-permissions',
    'admin-logs', 'admin-sessions', 'admin-invitations',
  ])

  const TOPPERS_SUBMENU_IDS = new Set([
    'top-dashboard', 'top-overall', 'top-standard', 'top-division', 'top-subject',
    'top-exam', 'top-year', 'top-merit', 'top-achievements', 'top-review',
    'top-publish', 'top-published', 'top-archived', 'top-reports', 'top-settings',
  ])

  const STAFF_SUBMENU_IDS = new Set([
    'staff-all', 'staff-add', 'staff-teaching', 'staff-nonteaching', 'staff-profiles',
    'staff-depts', 'staff-ta-all', 'staff-ta-subject', 'staff-ta-class',
    'staff-ta-by-teacher', 'staff-ta-by-class', 'staff-ta-workload', 'staff-ta-history',
    'staff-attendance', 'staff-leaves', 'staff-workload', 'staff-responsibilities',
    'staff-performance', 'staff-payroll', 'staff-slips', 'staff-appraisals',
    'staff-docs', 'staff-certs', 'staff-reports', 'staff-settings',
  ])

  // Section 3C — Teacher Portal
  const TEACHER_SIDEBAR_GROUPS = [
    {
      title: 'Dashboard', icon: LayoutDashboard,
      items: [
        { id: 'tp-dashboard', label: 'My Dashboard' },
        { id: 'tp-today', label: "Today's Overview" },
        { id: 'tp-notif', label: 'Notifications' },
        { id: 'tp-tasks', label: 'Pending Tasks' },
      ],
    },
    {
      title: 'My Classes', icon: Users,
      items: [
        { id: 'tp-cls-assigned', label: 'Assigned Classes' },
        { id: 'tp-cls-mine', label: 'My Class (Class Teacher)' },
        { id: 'tp-cls-list', label: 'Class-wise Student List' },
        { id: 'tp-cls-profiles', label: 'Student Profiles' },
        { id: 'tp-cls-perf', label: 'Class Performance' },
        { id: 'tp-cls-act', label: 'Class Activities' },
        { id: 'tp-cls-ann', label: 'Class Announcements' },
      ],
    },
    {
      title: 'My Subjects', icon: BookOpen,
      items: [
        { id: 'tp-sub-assigned', label: 'Assigned Subjects' },
        { id: 'tp-sub-classes', label: 'Subject-wise Classes' },
        { id: 'tp-sub-students', label: 'Subject-wise Students' },
        { id: 'tp-sub-chapters', label: 'Chapter Management' },
        { id: 'tp-sub-syllabus', label: 'Syllabus Progress' },
        { id: 'tp-sub-materials', label: 'Teaching Materials' },
      ],
    },
    {
      title: 'Timetable', icon: Calendar,
      items: [
        { id: 'tp-tt-my', label: 'My Timetable' },
        { id: 'tp-tt-class', label: 'Class-wise Timetable' },
        { id: 'tp-tt-subject', label: 'Subject-wise Timetable' },
        { id: 'tp-tt-free', label: 'Free Periods' },
        { id: 'tp-tt-sub', label: 'Substitution Schedule' },
      ],
    },
    {
      title: 'Student Attendance', icon: CheckSquare,
      items: [
        { id: 'tp-att-mark', label: 'Mark Attendance' },
        { id: 'tp-att-today', label: "Today's Attendance" },
        { id: 'tp-att-class', label: 'Class-wise' },
        { id: 'tp-att-student', label: 'Student-wise' },
        { id: 'tp-att-hist', label: 'History' },
        { id: 'tp-att-absent', label: 'Absent' },
        { id: 'tp-att-late', label: 'Late' },
        { id: 'tp-att-rep', label: 'Reports' },
        { id: 'tp-att-corr', label: 'Correction Requests' },
      ],
    },
    {
      title: 'Homework & Assignments', icon: FileText,
      items: [
        { id: 'tp-hw-create', label: 'Create' },
        { id: 'tp-hw-assign', label: 'Assign' },
        { id: 'tp-hw-mine', label: 'My Homework' },
        { id: 'tp-hw-subs', label: 'Student Submissions' },
        { id: 'tp-hw-eval', label: 'Check & Evaluate' },
        { id: 'tp-hw-feedback', label: 'Feedback' },
        { id: 'tp-hw-pending', label: 'Pending Submissions' },
        { id: 'tp-hw-reports', label: 'Reports' },
      ],
    },
    {
      title: 'Quiz Management', icon: CheckSquare,
      items: [
        { id: 'qz-dashboard', label: 'Quiz Dashboard' },
        { id: 'qz-create', label: 'Create / Upload Quiz' },
        { id: 'qz-mine', label: 'My Created Quizzes' },
        { id: 'qz-assign-class', label: 'Assign Quiz to Class' },
        { id: 'qz-assign-students', label: 'Assign Quiz to Selected Students' },
        { id: 'qz-active', label: 'Active Quizzes' },
        { id: 'qz-scheduled', label: 'Scheduled Quizzes' },
        { id: 'qz-attempts', label: 'Student Quiz Attempts' },
        { id: 'qz-results', label: 'Quiz Results & Marks' },
        { id: 'qz-pending', label: 'Pending Quiz Attempts' },
        { id: 'qz-reports', label: 'Quiz Performance Reports' },
        { id: 'qz-settings', label: 'Quiz Settings' },
      ],
    },
    {
      title: 'Examinations & Results', icon: GraduationCap,
      items: [
        { id: 'marks', label: 'Results Dashboard' },
        { id: 'tp-ex-enter', label: 'Enter / Update Marks' },
        { id: 'tp-ex-card', label: 'Report Cards & Hall Tickets' },
      ],
    },
    {
      title: 'Student Progress', icon: TrendingUp,
      items: [
        { id: 'tp-cls-perf', label: 'Class & Student Progress' },
        { id: 'stu-profile', label: 'View Student Profile' },
      ],
    },
    {
      title: 'Communication', icon: MessageSquare,
      items: [
        { id: 'tp-com-parents', label: 'Parent Messages' },
        { id: 'tp-com-class', label: 'My Class Parents' },
        { id: 'tp-com-subj', label: 'Subject-wise Communication' },
        { id: 'tp-com-ann', label: 'Class Announcements' },
        { id: 'tp-com-notices', label: 'School Notices' },
        { id: 'tp-com-hist', label: 'Message History' },
      ],
    },
    {
      title: 'Leave & Attendance', icon: CalendarClock,
      items: [
        { id: 'tp-lv-att', label: 'My Staff Attendance' },
        { id: 'tp-lv-checkin', label: 'Check In / Check Out' },
        { id: 'tp-lv-apply', label: 'Apply for Leave' },
        { id: 'tp-lv-mine', label: 'My Leave Requests' },
        { id: 'tp-lv-hist', label: 'Leave History' },
      ],
    },
    {
      title: 'Study Materials', icon: Library,
      items: [
        { id: 'tp-mat-upload', label: 'Upload Study Materials' },
        { id: 'tp-mat-mine', label: 'My Uploaded Materials' },
        { id: 'tp-mat-textbook', label: 'Textbook Resources' },
        { id: 'tp-mat-notes', label: 'Notes & Worksheets' },
        { id: 'tp-mat-share', label: 'Share with Assigned Classes' },
      ],
    },
    {
      title: 'My Profile', icon: ShieldCheck,
      items: [
        { id: 'tp-prof-personal', label: 'Personal Information' },
        { id: 'tp-prof-work', label: 'Professional Details' },
        { id: 'tp-prof-resp', label: 'My Responsibilities' },
        { id: 'tp-prof-class', label: 'My Class Teacher Assignment' },
        { id: 'tp-prof-subject', label: 'My Subject Assignments' },
        { id: 'tp-prof-docs', label: 'My Documents' },
      ],
    },
    {
      title: 'Account Settings', icon: Settings,
      items: [
        { id: 'tp-set-pw', label: 'Change Password' },
        { id: 'tp-set-sec', label: 'Security Settings' },
        { id: 'tp-set-logins', label: 'Login History' },
        { id: 'tp-set-logout', label: 'Logout' },
      ],
    },
  ]
  const TEACHER_SIDEBAR_IDS = new Set(
    TEACHER_SIDEBAR_GROUPS.flatMap((g) => g.items.map((x) => x.id))
      .filter((id) => id !== 'marks' && id !== 'stu-profile')
  )

  function toggleMenu() {
    if (window.innerWidth <= 900) setMenuOpen((v) => !v)
    else setSidebarOpen((v) => !v)
  }

  function resolveInitialChildId(u) {
    const kids = u?.children || []
    if (!kids.length) return null
    if (u?.session_mode === 'child' && u?.locked_child_id) {
      const locked = kids.find((c) => Number(c.id) === Number(u.locked_child_id))
      if (locked) return locked.id
    }
    try {
      const saved = Number(localStorage.getItem(`active_child_${u.id}`))
      if (saved && kids.some((c) => Number(c.id) === saved)) return saved
    } catch {}
    return kids[0].id
  }

  function selectChild(childId) {
    const id = Number(childId)
    setActiveChildId(id)
    if (user?.id) {
      try { localStorage.setItem(`active_child_${user.id}`, String(id)) } catch {}
    }
  }

  useEffect(() => {
    api('/api/auth/me')
      .then((d) => {
        const u = d.user
        setUser(u)
        const cid = resolveInitialChildId(u)
        if (cid) setActiveChildId(cid)
        if (u?.role === 'Parent' && u?.session_mode === 'child') {
          setChildMode(true)
          setPage('today')
        } else if (u?.role === 'Teacher') {
          setPage('tp-today')
        }
      })
      .catch(() => setUser(null))
      .finally(() => setChecking(false))
  }, [])

  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') setMenuOpen(false) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  function handleLogin(u) {
    setUser(u)
    setPageHistory([])
    const cid = resolveInitialChildId(u)
    setActiveChildId(cid)
    if (u?.role === 'Parent' && u?.session_mode === 'child') {
      setChildMode(true)
      setShowProfilePicker(false)
      setPage('today')
    } else if (u?.role === 'Parent') {
      setChildMode(false)
      setShowProfilePicker(Boolean(u?.children?.length > 0))
      setPage('dashboard')
    } else {
      setChildMode(false)
      setShowProfilePicker(false)
      setPage(u?.role === 'Teacher' ? 'tp-today' : 'dashboard')
    }
  }

  function go(id, prefill = null) {
    if (id !== page) {
      setPageHistory((prev) => [...prev.slice(-20), page])
    }
    setNavPrefill(prefill)
    setPage(id)
    setMenuOpen(false)
    window.scrollTo({ top: 0, behavior: 'auto' })
  }

  function goBack() {
    setPageHistory((prev) => {
      if (!prev.length) return prev
      const next = [...prev]
      const target = next.pop()
      setNavPrefill(null)
      setPage(target)
      setMenuOpen(false)
      window.scrollTo({ top: 0, behavior: 'auto' })
      return next
    })
  }

  async function logout() {
    await api('/api/auth/logout', { method: 'POST' })
    setUser(null)
    setActiveChildId(null)
    setChildMode(false)
    setShowProfilePicker(false)
    setPinModal(null)
    setPageHistory([])
    setPage('dashboard')
  }

  async function enterChildSpace(targetChildId = null) {
    const sid = Number(targetChildId || activeChildId || user?.children?.[0]?.id)
    if (!sid) return
    if (!user?.has_pin) {
      setPinModal({ mode: 'setup', pendingChildId: sid })
      return
    }
    try {
      await api('/api/parent/mode/child', { method: 'POST', body: JSON.stringify({ student_id: sid }) })
      selectChild(sid)
      setChildMode(true)
      setShowProfilePicker(false)
      setUser((prev) => prev ? { ...prev, session_mode: 'child', locked_child_id: sid } : prev)
      go('today')
    } catch (err) {
      if (String(err.message || '').toLowerCase().includes('pin')) {
        setPinModal({ mode: 'setup', pendingChildId: sid })
      }
    }
  }

  function exitChildSpace() {
    setPinModal({ mode: 'unlock' })
  }

  async function handlePinModalSuccess(res) {
    const currentModal = pinModal
    setPinModal(null)
    if (currentModal?.mode === 'setup' || currentModal?.mode === 'change') {
      setUser((prev) => prev ? { ...prev, has_pin: true } : prev)
      if (currentModal?.pendingChildId) {
        try {
          await api('/api/parent/mode/child', { method: 'POST', body: JSON.stringify({ student_id: currentModal.pendingChildId }) })
          selectChild(currentModal.pendingChildId)
          setChildMode(true)
          setShowProfilePicker(false)
          setUser((prev) => prev ? { ...prev, has_pin: true, session_mode: 'child', locked_child_id: currentModal.pendingChildId } : prev)
          go('today')
        } catch {}
      }
      return
    }
    if (currentModal?.mode === 'unlock' && res?.session_mode === 'parent') {
      setChildMode(false)
      setUser((prev) => prev ? { ...prev, session_mode: 'parent', locked_child_id: null } : prev)
      setShowProfilePicker(true)
      go('dashboard')
    }
  }

  if (checking) return <div className="login-wrap muted">Loading School ERP…</div>
  if (!user) {
    return showLogin
      ? <Login onLogin={handleLogin} onBack={() => setShowLogin(false)} />
      : <PublicWebsite onOpenLogin={() => setShowLogin(true)} />
  }
  if (user.role === 'Parent' && showProfilePicker && !childMode) {
    return (
      <>
        <ParentProfilePicker
          user={user}
          activeChildId={activeChildId}
          onSelectParent={() => { setShowProfilePicker(false); go('dashboard') }}
          onSelectChild={(child) => enterChildSpace(child.id)}
          onLinkChild={() => { setShowProfilePicker(false); go('dashboard') }}
          onBack={() => setShowProfilePicker(false)}
          onSignOut={logout}
        />
        {pinModal && (
          <ParentPinModal
            mode={pinModal.mode}
            onClose={() => setPinModal(null)}
            onSuccess={handlePinModalSuccess}
          />
        )}
      </>
    )
  }

  const activeChild = user.children?.find((c) => c.id === activeChildId) || user.children?.[0] || null
  const isRootAdmin = Boolean(user.is_root_admin)
  const isAdmin = user.role === 'Admin'
  const isSubAdmin = isAdmin && !isRootAdmin
  const isTeacher = user.role === 'Teacher'
  const isParent = user.role === 'Parent'
  const allowedSections = isSubAdmin && Array.isArray(user.allowed_sections)
    ? new Set(user.allowed_sections)
    : null

  const canSeeSection = (id) => {
    if (isRootAdmin) return true
    if (id === 'root-admin' || ADMIN_SUBMENU_IDS.has(id) || id === 'website-mgmt' || WEBSITE_SUBMENU_IDS.has(id)) return false
    if (STAFF_SUBMENU_IDS.has(id)) return isAdmin && (!allowedSections || allowedSections.has('staff'))
    if (TIMETABLE_SUBMENU_IDS.has(id)) return !allowedSections || allowedSections.has('timetable')
    if (ATTENDANCE_SUBMENU_IDS.has(id)) return isAdmin && (!allowedSections || allowedSections.has('attendance'))
    if (STUDENT_SUBMENU_IDS.has(id)) return (isAdmin || isTeacher) && (!allowedSections || allowedSections.has('students'))
    if (!allowedSections) return true
    return allowedSections.has(id)
  }

  const adminSections = [
    {
      title: 'Core',
      items: [
        { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
        { id: 'students', label: 'Students', icon: Users },
      ],
    },
    {
      title: 'School Work',
      items: [
        { id: 'timetable', label: 'Timetable', icon: Calendar },
        { id: 'tt-calendar', label: 'School Calendar', icon: CalendarClock },
        { id: 'attendance', label: 'Student Attendance', icon: CheckSquare },
        { id: 'homework', label: 'Homework', icon: FileText },
        { id: 'marks', label: 'Exams & Results', icon: GraduationCap },
        { id: 'fees', label: 'Fees & Receipts', icon: CreditCard },
        { id: 'comms', label: 'Notices & Chat', icon: MessageSquare },
        { id: 'library', label: 'Library', icon: Library },
      ],
    },
    {
      title: 'Administration',
      items: [
        ...(isRootAdmin ? [{ id: 'website-mgmt', label: 'Website Management', icon: Globe }] : []),
        ...(isRootAdmin ? [{ id: 'root-admin', label: 'Admin Management', icon: ShieldCheck }] : []),
        ...(isAdmin ? [{ id: 'staff', label: 'Staff Management', icon: Users }] : []),
        ...(isAdmin ? [{ id: 'audit', label: 'Audit Logs', icon: ShieldCheck }] : []),
        { id: 'security', label: 'Security & 2FA', icon: ShieldCheck },
      ],
    },
  ]

  const parentItems = [
    { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
    { id: 'attendance', label: 'Attendance', icon: CheckSquare },
    { id: 'homework', label: 'Homework', icon: FileText },
    { id: 'marks', label: 'Exams', icon: GraduationCap },
    { id: 'fees', label: 'Fees', icon: CreditCard },
    { id: 'comms', label: 'Messages', icon: MessageSquare },
    { id: 'tt-calendar', label: 'School Calendar', icon: CalendarClock },
    { id: 'privacy', label: 'Privacy & Consent', icon: ShieldCheck },
    { id: 'security', label: 'Security & 2FA', icon: ShieldCheck },
    { id: 'scheduler', label: 'Daily Planner', icon: Calendar },
    { id: 'my-quizzes', label: 'My Quizzes', icon: CheckSquare },
    { id: 'interactive-labs', label: 'Interactive Labs', icon: FlaskConical },
  ]

  const childItems = [
    { id: 'today', label: 'My Learning Dashboard', icon: PlayCircle },
    { id: 'interactive-labs', label: 'Interactive Labs', icon: FlaskConical },
    { id: 'cls-subjects', label: 'My Subjects', icon: BookOpen },
    { id: 'timetable', label: 'My Timetable', icon: Calendar },
    { id: 'attendance', label: 'My Attendance', icon: CheckSquare },
    { id: 'homework', label: 'My Homework', icon: FileText },
    { id: 'my-quizzes', label: 'My Quizzes', icon: CheckSquare },
    { id: 'marks', label: 'My Exam Results', icon: GraduationCap },
    { id: 'tt-calendar', label: 'School Calendar', icon: CalendarClock },
    { id: 'comms', label: 'Notices & Messages', icon: MessageSquare },
    { id: 'cls-progress', label: 'My Progress', icon: Trophy },
  ]

  const initials = (user.full_name || 'U').split(' ').map((w) => w[0]).slice(0, 2).join('').toUpperCase()

  return (
    <div className="app-shell">
      {menuOpen && <div className="sidebar-backdrop" onClick={() => setMenuOpen(false)} />}

      <aside className={`sidebar ${menuOpen ? 'open' : ''} ${sidebarOpen ? '' : 'collapsed'}`}>
        <div className="sidebar-brand-row">
          <div className="brand-link" onClick={() => go(isTeacher ? 'tp-today' : 'dashboard')}>
            <div className="brand-icon-box">
              <GraduationCap size={19} />
            </div>
            <div>
              <div className="brand-name">School ERP</div>
              <div className="brand-sub">Management Portal</div>
            </div>
          </div>
          <button type="button" className="icon-btn-light mobile-only" onClick={() => setMenuOpen(false)} aria-label="Close menu">
            <X size={18} />
          </button>
        </div>

        {isParent && user.children?.length > 0 && !childMode && (
          <div className="child-switcher">
            <div className="child-switcher-label">Selected Child</div>
            <select
              value={activeChild?.id || ''}
              onChange={(e) => selectChild(e.target.value)}
            >
              {user.children.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.full_name} (Std {c.std_number}-{c.division_name})
                </option>
              ))}
            </select>
            <div className="row-gap" style={{ marginTop: 8, gap: 6 }}>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                style={{ flex: 1 }}
                onClick={() => enterChildSpace(activeChild?.id)}
              >
                Open Child Mode
              </button>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setShowProfilePicker(true)}
                title="Switch Profile"
              >
                Switch
              </button>
            </div>
          </div>
        )}

        {isParent && childMode && activeChild && (
          <div className="child-switcher">
            <div className="child-switcher-label">Child Learning Space</div>
            <div style={{ fontWeight: 700, color: '#0F172A', fontSize: 13.5 }}>{activeChild.full_name}</div>
            <div style={{ fontSize: 11.5, color: '#64748B' }}>
              Standard {activeChild.std_number}-{activeChild.division_name}
            </div>
          </div>
        )}

        <div className="sidebar-scroll">
          {isParent && childMode ? (
            <div className="nav-section">
              <div className="nav-section-title">Child Learning Space</div>
              {childItems.map(({ id, label, icon: Icon }) => (
                <button key={id} type="button" className={`nav-btn ${page === id ? 'active' : ''}`} onClick={() => go(id)}>
                  <Icon size={17} strokeWidth={2} />
                  <span>{label}</span>
                </button>
              ))}
            </div>
          ) : isParent ? (
            <div className="nav-section">
              <div className="nav-section-title">Parent Portal</div>
              {parentItems.map(({ id, label, icon: Icon }) => (
                <button key={id} type="button" className={`nav-btn ${page === id ? 'active' : ''}`} onClick={() => go(id)}>
                  <Icon size={17} strokeWidth={2} />
                  <span>{label}</span>
                </button>
              ))}
            </div>
          ) : isTeacher ? (
            <div className="nav-section">
              <div className="nav-section-title">Teacher Portal</div>
              {TEACHER_SIDEBAR_GROUPS.map(({ title, icon: Icon, items }) => {
                const isOpen = tpOpenGroup === title
                const anyActive = items.some((it) => it.id === page)
                return (
                  <div key={title}>
                    <button
                      type="button"
                      className={`nav-btn ${anyActive ? 'active' : ''}`}
                      onClick={() => setTpOpenGroup(isOpen ? '' : title)}
                      style={{ justifyContent: 'space-between' }}
                    >
                      <span style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                        <Icon size={17} strokeWidth={2} />
                        <span>{title}</span>
                      </span>
                      {isOpen ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
                    </button>
                    {isOpen && (
                      <div style={{ display: 'grid', gap: 2, paddingLeft: 20, marginTop: 2, marginBottom: 4 }}>
                        {items.map((sub) => (
                          <button
                            key={`${title}-${sub.id}`}
                            type="button"
                            className={`nav-btn ${page === sub.id ? 'active' : ''}`}
                            onClick={() => (sub.id === 'tp-set-logout' ? logout() : go(sub.id))}
                            style={{ fontSize: 12.2, padding: '6px 10px' }}
                          >
                            <span>{sub.label}</span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          ) : adminSections.map((sec) => {
            const visibleItems = sec.items.filter((item) => canSeeSection(item.id))
            if (!visibleItems.length) return null
            return (
              <div key={sec.title} className="nav-section">
                <div className="nav-section-title">{sec.title}</div>
                {visibleItems.map(({ id, label, icon: Icon }) => {
                  if (id === 'students') {
                    const active = page === 'students' || STUDENT_SUBMENU_IDS.has(page)
                    return (
                      <ExpandableNav
                        key={id}
                        icon={Icon}
                        label={label}
                        active={active}
                        open={stuMenuOpen}
                        onToggle={() => setStuMenuOpen((v) => !v)}
                        items={STUDENT_SUBMENU}
                        page={page}
                        go={go}
                      />
                    )
                  }
                  if (id === 'timetable') {
                    const active = page === 'timetable' || TIMETABLE_SUBMENU_IDS.has(page)
                    return (
                      <ExpandableNav
                        key={id}
                        icon={Icon}
                        label={label}
                        active={active}
                        open={timetableMenuOpen}
                        onToggle={() => setTimetableMenuOpen((v) => !v)}
                        items={TIMETABLE_SUBMENU}
                        page={page}
                        go={go}
                      />
                    )
                  }
                  if (id === 'attendance') {
                    const active = page === 'attendance' || ATTENDANCE_SUBMENU_IDS.has(page)
                    return (
                      <ExpandableNav
                        key={id}
                        icon={Icon}
                        label={label}
                        active={active}
                        open={attMenuOpen}
                        onToggle={() => setAttMenuOpen((v) => !v)}
                        items={ATTENDANCE_SUBMENU}
                        page={page}
                        go={go}
                      />
                    )
                  }
                  if (id === 'website-mgmt' && isRootAdmin) {
                    const active = WEBSITE_SUBMENU_IDS.has(page) || TOPPERS_SUBMENU_IDS.has(page)
                    return (
                      <ExpandableNav
                        key={id}
                        icon={Icon}
                        label={label}
                        active={active}
                        open={webMenuOpen}
                        onToggle={() => setWebMenuOpen((v) => !v)}
                        items={WEBSITE_SUBMENU}
                        page={page}
                        go={go}
                      />
                    )
                  }
                  if (id === 'root-admin' && isRootAdmin) {
                    const active = page === 'root-admin' || ADMIN_SUBMENU_IDS.has(page)
                    return (
                      <ExpandableNav
                        key={id}
                        icon={Icon}
                        label={label}
                        active={active}
                        open={adminMenuOpen}
                        onToggle={() => setAdminMenuOpen((v) => !v)}
                        items={ADMIN_SUBMENU}
                        page={page}
                        go={go}
                      />
                    )
                  }
                  if (id === 'staff') {
                    const active = page === 'staff' || STAFF_SUBMENU_IDS.has(page)
                    return (
                      <button
                        key={id}
                        type="button"
                        className={`nav-btn ${active ? 'active' : ''}`}
                        onClick={() => go('staff-all')}
                      >
                        <Icon size={17} strokeWidth={2} />
                        <span>{label}</span>
                      </button>
                    )
                  }
                  return (
                    <button
                      key={id}
                      type="button"
                      className={`nav-btn ${page === id ? 'active' : ''}`}
                      onClick={() => go(id)}
                    >
                      <Icon size={17} strokeWidth={2} />
                      <span>{label}</span>
                    </button>
                  )
                })}
              </div>
            )
          })}
        </div>

        <div className="sidebar-footer">
          {isParent && childMode ? (
            <button type="button" className="nav-btn active" onClick={exitChildSpace}>
              <ShieldCheck size={17} strokeWidth={2} />
              <span>Exit to Parent Portal</span>
            </button>
          ) : (
            <>
              <div className="user-row">
                <div className="user-avatar">{initials}</div>
                <div className="user-chip">
                  <strong>{user.full_name}</strong>
                  <span>{isRootAdmin ? 'Root Admin' : user.role} · {user.email}</span>
                </div>
              </div>
              <button type="button" className="nav-btn" onClick={logout}>
                <LogOut size={17} strokeWidth={2} />
                <span>Sign Out</span>
              </button>
            </>
          )}
        </div>
      </aside>

      <div className="content-col">
        <NotificationBar
          user={user}
          activeChild={activeChild}
          onNavigate={go}
          menuOpen={menuOpen}
          sidebarOpen={sidebarOpen}
          onToggleMenu={toggleMenu}
          canGoBack={pageHistory.length > 0}
          onBack={goBack}
        />
        <main className="main">
          {isSubAdmin && !canSeeSection(page) ? (
            <div className="card">
              <h2>Access Restricted</h2>
              <p className="muted">
                The Root Admin has not granted your Sub Admin account access to the <strong>{page}</strong> section.
              </p>
            </div>
          ) : (
            <>
              {isTeacher && TEACHER_SIDEBAR_IDS.has(page) && (
                <TeacherPortalPage view={page} user={user} onNavigate={go} onLogout={logout} navPrefill={navPrefill} />
              )}
              {page === 'today' && isParent && <TodayScreen user={user} activeChild={activeChild} onNavigate={go} />}
              {page === 'interactive-labs' && (
                <Suspense fallback={<div style={{ display: 'grid', gap: 14 }}><SkeletonBlock height={48} /><SkeletonBlock height={340} /></div>}>
                  <InteractiveLabsPage activeChild={activeChild} />
                </Suspense>
              )}
              {page === 'dashboard' && (
                isRootAdmin
                  ? <RootDashboard onNavigate={go} />
                  : (
                    <Dashboard
                      user={user}
                      activeChild={activeChild}
                      onNavigate={go}
                      onSelectChild={selectChild}
                      onOpenChildMode={enterChildSpace}
                      onOpenPinModal={(m) => setPinModal({ mode: m })}
                      onOpenProfilePicker={() => setShowProfilePicker(true)}
                    />
                  )
              )}
              {(page === 'students' || STUDENT_SUBMENU_IDS.has(page)) && (
                isParent
                  ? <StudentsPage user={user} />
                  : <StudentManagementPage view={STUDENT_SUBMENU_IDS.has(page) ? page : 'stu-dashboard'} user={user} onNavigate={go} />
              )}
              {page === 'tt-calendar' && (
                <div style={{ display: 'grid', gap: 16 }}>
                  <SchoolCalendarActions user={user} />
                  <TimetableManagementPage view="tt-weekly" user={user} onNavigate={go} />
                </div>
              )}
              {(page === 'timetable' || TIMETABLE_SUBMENU_IDS.has(page)) && (
                isParent
                  ? (
                    <div>
                      <div className="page-header">
                        <div>
                          <h1>{activeChild ? `${activeChild.full_name}'s Weekly Timetable` : 'Class Timetable'}</h1>
                          <div className="muted">Weekly schedule with timings, subjects, teachers, rooms &amp; substitutions.</div>
                        </div>
                      </div>
                      <ClassTimetableView
                        meta={{ divisions: activeChild ? [{ id: activeChild.division_id, std_number: activeChild.std_number, division_name: activeChild.division_name }] : [] }}
                        defaultDivisionId={activeChild?.division_id}
                        lockToDivision={true}
                      />
                    </div>
                  )
                  : <TimetableManagementPage view={TIMETABLE_SUBMENU_IDS.has(page) ? page : 'tt-dashboard'} user={user} onNavigate={go} />
              )}
              {(page === 'attendance' || ATTENDANCE_SUBMENU_IDS.has(page)) && (
                isAdmin
                  ? <AttendanceManagementPage view={ATTENDANCE_SUBMENU_IDS.has(page) ? page : 'att-dashboard'} user={user} onNavigate={go} />
                  : <AttendancePage user={user} activeChild={activeChild} />
              )}
              {page === 'homework' && <HomeworkPage user={user} activeChild={activeChild} prefill={navPrefill} />}
              {page === 'marks' && <ExamsHubPage user={user} activeChild={activeChild} />}
              {page === 'fees' && !isTeacher && <FeesPage user={user} activeChild={activeChild} />}
              {page === 'comms' && <CommunicationPage user={user} activeChild={activeChild} />}
              {page === 'library' && <LibraryPage user={user} />}
              {page === 'scheduler' && isParent && <DailyScheduler activeChild={activeChild} />}
              {page === 'cls-subjects' && isParent && <ChildMySubjectsView activeChild={activeChild} onNavigate={go} />}
              {page === 'cls-progress' && isParent && <ChildMyProgressView activeChild={activeChild} />}
              {page === 'my-quizzes' && isParent && <StudentMyQuizzesPage activeChild={activeChild} />}
              {page === 'privacy' && isParent && <PrivacyCenter activeChild={activeChild} />}
              {TOPPERS_SUBMENU_IDS.has(page) && isRootAdmin && (
                <ToppersManagementPage view={page} user={user} onNavigate={go} />
              )}
              {page === 'school-toppers' && <InternalToppersView />}
              {WEBSITE_SUBMENU_IDS.has(page) && isRootAdmin && (
                <WebsiteManagementPage view={page} user={user} onNavigate={go} />
              )}
              {(page === 'root-admin' || ADMIN_SUBMENU_IDS.has(page)) && isRootAdmin && (
                <RootAdminPage view={ADMIN_SUBMENU_IDS.has(page) ? page : 'admin-overview'} onNavigate={go} />
              )}
              {(page === 'staff' || STAFF_SUBMENU_IDS.has(page)) && isAdmin && (
                <StaffManagementPage view={STAFF_SUBMENU_IDS.has(page) ? page : 'staff-all'} onNavigate={go} />
              )}
              {page === 'audit' && isAdmin && <AuditPage />}
              {page === 'security' && !childMode && <SecuritySettingsPanel user={user} />}
            </>
          )}
        </main>
      </div>
      {pinModal && (
        <ParentPinModal
          mode={pinModal.mode}
          onClose={() => setPinModal(null)}
          onSuccess={handlePinModalSuccess}
        />
      )}
    </div>
  )
}

function ExpandableNav({ icon: Icon, label, active, open, onToggle, items, page, go }) {
  return (
    <div>
      <button
        type="button"
        className={`nav-btn ${active ? 'active' : ''}`}
        onClick={onToggle}
        style={{ justifyContent: 'space-between' }}
      >
        <span style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <Icon size={17} strokeWidth={2} />
          <span>{label}</span>
        </span>
        {open ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
      </button>
      {open && (
        <div style={{ display: 'grid', gap: 2, paddingLeft: 20, marginTop: 2, marginBottom: 4 }}>
          {items.map((sub) => (
            <button
              key={sub.id}
              type="button"
              className={`nav-btn ${page === sub.id ? 'active' : ''}`}
              onClick={() => go(sub.id)}
              style={{ fontSize: 12.3, padding: '6px 10px' }}
            >
              <span>{sub.label}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
