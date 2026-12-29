import React, { useEffect, useState } from 'react'
import { BookOpen, CheckSquare, CreditCard, KeyRound, Lock, ShieldCheck, UserPlus, Users } from 'lucide-react'
import { api } from '../api.js'

export default function FamilyHubSection({
  user,
  activeChild,
  onSelectChild,
  onOpenChildMode,
  onOpenPinModal,
  onOpenProfilePicker,
  onNavigate,
}) {
  const [family, setFamily] = useState([])
  const [requests, setRequests] = useState([])
  const [form, setForm] = useState({ reg_no: '', dob: '', relationship: 'Father', note: '' })
  const [msg, setMsg] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)

  function loadAll() {
    api('/api/parent/family-overview').then((d) => setFamily(d.children || [])).catch(() => {})
    api('/api/parent/link-requests').then((d) => setRequests(d.requests || [])).catch(() => {})
  }

  useEffect(loadAll, [user?.children?.length])

  async function submitLinkRequest(e) {
    e.preventDefault()
    setMsg('')
    setErr('')
    setBusy(true)
    try {
      const r = await api('/api/parent/link-requests', {
        method: 'POST',
        body: JSON.stringify(form),
      })
      setMsg(r.message || 'Link request submitted.')
      setForm({ reg_no: '', dob: '', relationship: 'Father', note: '' })
      loadAll()
    } catch (error) {
      setErr(error.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div style={{ display: 'grid', gap: 18 }}>
      {/* All Children Family Overview */}
      <div className="card">
        <div className="page-header" style={{ marginBottom: 14 }}>
          <div>
            <h3 style={{ margin: 0, display: 'flex', alignItems: 'center', gap: 8 }}>
              <Users size={18} color="#2563EB" /> All Children — Family Overview
            </h3>
            <div className="muted" style={{ fontSize: 12.5 }}>
              One single login manages all linked children. Switch profiles anytime or open PIN-locked Child Mode.
            </div>
          </div>
          <div className="row-gap">
            {onOpenProfilePicker && (
              <button type="button" className="btn btn-sm" onClick={onOpenProfilePicker}>
                Switch Profile
              </button>
            )}
            <button type="button" className="btn btn-sm" onClick={() => onOpenPinModal?.(user?.has_pin ? 'change' : 'setup')}>
              <KeyRound size={14} /> {user?.has_pin ? 'Change Parent PIN' : 'Set Parent PIN'}
            </button>
          </div>
        </div>

        {family.length > 0 ? (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 14 }}>
            {family.map((child) => {
              const isSelected = Number(child.id) === Number(activeChild?.id)
              return (
                <div
                  key={child.id}
                  style={{
                    border: isSelected ? '2px solid #2563EB' : '1px solid var(--border)',
                    borderRadius: 14,
                    padding: 16,
                    background: isSelected ? '#EFF6FF' : '#FFFFFF',
                    display: 'grid',
                    gap: 10,
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'start', gap: 8 }}>
                    <div>
                      <div style={{ fontWeight: 700, fontSize: 15, color: '#0F172A' }}>{child.full_name}</div>
                      <div className="muted" style={{ fontSize: 12 }}>
                        {child.class_label} · Reg: {child.reg_no} · {child.relationship || 'Child'}
                      </div>
                    </div>
                    {isSelected && <span className="badge badge-blue">Active</span>}
                  </div>

                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 8, fontSize: 12.5 }}>
                    <div style={{ background: '#FFFFFF', border: '1px solid var(--border)', borderRadius: 10, padding: '8px 10px' }}>
                      <div className="muted" style={{ fontSize: 11, display: 'flex', alignItems: 'center', gap: 4 }}>
                        <CheckSquare size={12} /> Attendance
                      </div>
                      <div style={{ fontWeight: 700, marginTop: 2 }}>
                        {child.attendance_pct !== null ? `${child.attendance_pct}%` : 'No data'}
                      </div>
                    </div>
                    <div style={{ background: '#FFFFFF', border: '1px solid var(--border)', borderRadius: 10, padding: '8px 10px' }}>
                      <div className="muted" style={{ fontSize: 11, display: 'flex', alignItems: 'center', gap: 4 }}>
                        <BookOpen size={12} /> Upcoming HW
                      </div>
                      <div style={{ fontWeight: 700, marginTop: 2 }}>{child.upcoming_homework}</div>
                    </div>
                    <div style={{ background: '#FFFFFF', border: '1px solid var(--border)', borderRadius: 10, padding: '8px 10px' }}>
                      <div className="muted" style={{ fontSize: 11, display: 'flex', alignItems: 'center', gap: 4 }}>
                        <CreditCard size={12} /> Pending Fees
                      </div>
                      <div style={{ fontWeight: 700, marginTop: 2, color: child.pending_fee_amount > 0 ? '#DC2626' : '#059669' }}>
                        {child.pending_fee_amount > 0 ? `₹${child.pending_fee_amount}` : 'Paid'}
                      </div>
                    </div>
                    <div style={{ background: '#FFFFFF', border: '1px solid var(--border)', borderRadius: 10, padding: '8px 10px' }}>
                      <div className="muted" style={{ fontSize: 11 }}>Library Books</div>
                      <div style={{ fontWeight: 700, marginTop: 2 }}>{child.issued_books} issued</div>
                    </div>
                  </div>

                  <div className="row-gap">
                    {!isSelected && (
                      <button type="button" className="btn btn-sm" onClick={() => onSelectChild?.(child.id)}>
                        Select Child
                      </button>
                    )}
                    <button type="button" className="btn btn-primary btn-sm" onClick={() => onOpenChildMode?.(child.id)}>
                      <Lock size={13} /> Open Child Mode
                    </button>
                    {child.pending_fee_amount > 0 && (
                      <button type="button" className="btn btn-sm" onClick={() => { onSelectChild?.(child.id); onNavigate?.('fees') }}>
                        Pay Fees
                      </button>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        ) : (
          <div className="alert alert-ok" style={{ margin: 0 }}>
            No children are linked to this account yet. Submit a <strong>Link a Child</strong> request below using your child&apos;s school Registration Number.
          </div>
        )}
      </div>

      {/* Parent PIN Security + Link Another Child */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: 16 }}>
        <div className="card">
          <h3 style={{ marginTop: 0, display: 'flex', alignItems: 'center', gap: 8 }}>
            <UserPlus size={18} color="#2563EB" /> Link Another Child
          </h3>
          <p className="muted" style={{ fontSize: 12.5, marginTop: 0 }}>
            Enter your child&apos;s Registration No (and optional DOB). The School Admin verifies and approves the link.
          </p>
          {msg && <div className="alert alert-ok" style={{ marginBottom: 10 }}>{msg}</div>}
          {err && <div className="alert alert-error" style={{ marginBottom: 10 }}>{err}</div>}
          <form onSubmit={submitLinkRequest} style={{ display: 'grid', gap: 10 }}>
            <div className="form-row">
              <input
                value={form.reg_no}
                onChange={(e) => setForm({ ...form, reg_no: e.target.value })}
                placeholder="Student Reg No (e.g. BTS-2026-001)"
                required
              />
              <input
                type="date"
                value={form.dob}
                onChange={(e) => setForm({ ...form, dob: e.target.value })}
                title="Date of Birth (optional verification)"
              />
            </div>
            <div className="form-row">
              <select
                value={form.relationship}
                onChange={(e) => setForm({ ...form, relationship: e.target.value })}
              >
                <option value="Father">Father</option>
                <option value="Mother">Mother</option>
                <option value="Guardian">Guardian</option>
                <option value="Parent">Parent</option>
              </select>
              <input
                value={form.note}
                onChange={(e) => setForm({ ...form, note: e.target.value })}
                placeholder="Optional note for school office"
              />
            </div>
            <div>
              <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>
                {busy ? 'Submitting…' : 'Submit Link Request'}
              </button>
            </div>
          </form>

          {requests.length > 0 && (
            <div style={{ marginTop: 14, overflowX: 'auto' }}>
              <table>
                <thead>
                  <tr><th>Reg No</th><th>Relation</th><th>Status</th><th>Date</th></tr>
                </thead>
                <tbody>
                  {requests.map((r) => (
                    <tr key={r.id}>
                      <td><strong>{r.reg_no}</strong></td>
                      <td>{r.relationship}</td>
                      <td>
                        <span className={`badge ${r.status === 'Approved' ? 'badge-green' : r.status === 'Rejected' ? 'badge-red' : 'badge-yellow'}`}>
                          {r.status}
                        </span>
                      </td>
                      <td className="muted" style={{ fontSize: 12 }}>{String(r.created_at || '').slice(0, 10)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="card">
          <h3 style={{ marginTop: 0, display: 'flex', alignItems: 'center', gap: 8 }}>
            <ShieldCheck size={18} color="#2563EB" /> Family Safety &amp; Child Mode PIN
          </h3>
          <p className="muted" style={{ fontSize: 13, marginTop: 0 }}>
            Your 4-digit Parent PIN is encrypted on the server and protects <strong>Fees</strong>, <strong>Privacy &amp; Consent</strong>, and switching between children while your child is using the app.
          </p>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: 12, borderRadius: 12, background: '#F8FAFC', border: '1px solid var(--border)', marginBottom: 12 }}>
            <div>
              <div style={{ fontWeight: 600, fontSize: 13.5 }}>Parent Lock PIN</div>
              <div className="muted" style={{ fontSize: 12 }}>
                {user?.has_pin ? 'Active — required to exit Child Learning Space' : 'Not set yet — set one before handing device to a child'}
              </div>
            </div>
            <span className={`badge ${user?.has_pin ? 'badge-green' : 'badge-yellow'}`}>
              {user?.has_pin ? 'Configured' : 'Setup Needed'}
            </span>
          </div>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => onOpenPinModal?.(user?.has_pin ? 'change' : 'setup')}>
            <KeyRound size={14} /> {user?.has_pin ? 'Change 4-Digit PIN' : 'Create 4-Digit PIN'}
          </button>
        </div>
      </div>
    </div>
  )
}
