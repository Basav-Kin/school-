import React, { useState } from 'react'
import { ArrowLeft, GraduationCap, KeyRound, Lock, LogOut, ShieldCheck, UserPlus, Users, X } from 'lucide-react'
import { api } from '../api.js'

const AVATAR_COLORS = ['#2563EB', '#059669', '#7C3AED', '#D97706', '#DC2626', '#0891B2']

function getInitials(name = '') {
  return name.split(' ').filter(Boolean).map((w) => w[0]).slice(0, 2).join('').toUpperCase() || 'ST'
}

export function ParentProfilePicker({ user, activeChildId, onSelectParent, onSelectChild, onLinkChild, onBack, onSignOut }) {
  const children = user?.children || []
  const parentInitials = getInitials(user?.full_name || 'Parent')

  return (
    <div style={{
      minHeight: '100vh',
      background: 'var(--bg)',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      padding: 24,
    }}>
      <div style={{ width: '100%', maxWidth: 820 }}>
        {(onBack || onSignOut) && (
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
            {onBack ? (
              <button
                type="button"
                className="btn btn-sm"
                onClick={onBack}
                style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
              >
                <ArrowLeft size={15} /> Back
              </button>
            ) : <span />}
            {onSignOut && (
              <button
                type="button"
                className="btn btn-sm"
                onClick={onSignOut}
                style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
              >
                <LogOut size={14} /> Sign Out
              </button>
            )}
          </div>
        )}
        <div style={{ textAlign: 'center', marginBottom: 28 }}>
          <div style={{
            width: 52, height: 52, borderRadius: 14, background: '#EFF6FF', color: '#2563EB',
            display: 'inline-flex', alignItems: 'center', justifyContent: 'center', marginBottom: 12,
          }}>
            <GraduationCap size={28} />
          </div>
          <h1 style={{ margin: '0 0 6px', fontSize: 28, color: 'var(--text)' }}>Who&apos;s using the app?</h1>
          <p className="muted" style={{ margin: 0, fontSize: 14.5 }}>
            One family login for <strong>{user?.full_name}</strong> · Choose Parent Mode or a child&apos;s learning profile.
          </p>
        </div>

        <div style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))',
          gap: 16,
          marginBottom: 20,
        }}>
          {/* Parent Mode card */}
          <button
            type="button"
            onClick={onSelectParent}
            style={{
              textAlign: 'left',
              background: '#FFFFFF',
              border: '2px solid #2563EB',
              borderRadius: 16,
              padding: 20,
              cursor: 'pointer',
              display: 'flex',
              flexDirection: 'column',
              gap: 12,
              boxShadow: '0 6px 20px rgba(37,99,235,0.08)',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <div style={{
                width: 48, height: 48, borderRadius: 14, background: '#2563EB', color: '#FFFFFF',
                display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 700, fontSize: 16,
              }}>
                {parentInitials}
              </div>
              <span className="badge badge-blue" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                <ShieldCheck size={12} /> Parent
              </span>
            </div>
            <div>
              <div style={{ fontWeight: 700, fontSize: 16, color: '#0F172A' }}>{user?.full_name}</div>
              <div className="muted" style={{ fontSize: 12.5, marginTop: 2 }}>
                Fees, Attendance, Privacy, Leave &amp; All Children
              </div>
            </div>
            <div style={{ fontSize: 12.5, color: '#2563EB', fontWeight: 600 }}>
              Open Parent Portal →
            </div>
          </button>

          {/* Linked child cards */}
          {children.map((child, idx) => {
            const color = AVATAR_COLORS[idx % AVATAR_COLORS.length]
            const isSelected = Number(child.id) === Number(activeChildId)
            return (
              <button
                key={child.id}
                type="button"
                onClick={() => onSelectChild(child)}
                style={{
                  textAlign: 'left',
                  background: '#FFFFFF',
                  border: isSelected ? `2px solid ${color}` : '1px solid var(--border)',
                  borderRadius: 16,
                  padding: 20,
                  cursor: 'pointer',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 12,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <div style={{
                    width: 48, height: 48, borderRadius: 14, background: color, color: '#FFFFFF',
                    display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 700, fontSize: 16,
                  }}>
                    {getInitials(child.full_name)}
                  </div>
                  <span className="badge" style={{ background: '#F1F5F9', color: '#475569', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                    <Lock size={11} /> Child Mode
                  </span>
                </div>
                <div>
                  <div style={{ fontWeight: 700, fontSize: 16, color: '#0F172A' }}>{child.full_name}</div>
                  <div className="muted" style={{ fontSize: 12.5, marginTop: 2 }}>
                    {child.standard_label || `Std ${child.std_number}`}-{child.division_name} · {child.preferred_language || 'English'}
                  </div>
                </div>
                <div style={{ fontSize: 12.5, color, fontWeight: 600 }}>
                  Open Learning Space →
                </div>
              </button>
            )
          })}

          {/* Add / Link another child shortcut */}
          <button
            type="button"
            onClick={onLinkChild}
            style={{
              textAlign: 'left',
              background: '#F8FAFC',
              border: '1px dashed #94A3B8',
              borderRadius: 16,
              padding: 20,
              cursor: 'pointer',
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'center',
              alignItems: 'center',
              gap: 8,
              minHeight: 160,
            }}
          >
            <UserPlus size={24} color="#64748B" />
            <div style={{ fontWeight: 600, fontSize: 14, color: '#334155' }}>Link Another Child</div>
            <div className="muted" style={{ fontSize: 12, textAlign: 'center' }}>
              Request Admin approval using Registration No
            </div>
          </button>
        </div>

        <div style={{ textAlign: 'center', fontSize: 12.5 }} className="muted">
          <Users size={13} style={{ verticalAlign: 'middle', marginRight: 4 }} />
          {user?.has_pin
            ? 'Child Mode is protected by your 4-digit Parent PIN.'
            : 'Tip: You will be asked to create a 4-digit Parent PIN the first time you open Child Mode.'}
        </div>
      </div>
    </div>
  )
}

export function ParentPinModal({ mode, onClose, onSuccess }) {
  const [pin, setPin] = useState('')
  const [confirmPin, setConfirmPin] = useState('')
  const [currentPin, setCurrentPin] = useState('')
  const [accountPassword, setAccountPassword] = useState('')
  const [usePasswordFallback, setUsePasswordFallback] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const isSetup = mode === 'setup'
  const isChange = mode === 'change'
  const isUnlock = mode === 'unlock'

  const title = isSetup
    ? 'Create Your 4-Digit Parent PIN'
    : isChange
      ? 'Change Parent PIN'
      : 'Enter Parent PIN to Unlock'

  const subtitle = isSetup
    ? 'This PIN locks Child Learning Space so children cannot open Fees, Privacy, or switch sibling profiles.'
    : isChange
      ? 'Verify with your current PIN or account password before setting a new 4-digit PIN.'
      : 'Verify your 4-digit Parent PIN (or account password if forgotten) to return to Parent Mode.'

  async function handleSubmit(e) {
    e.preventDefault()
    setError('')
    setBusy(true)
    try {
      if (isSetup || isChange) {
        if (!/^\d{4}$/.test(pin)) {
          setError('PIN must be exactly 4 digits.')
          setBusy(false)
          return
        }
        if (pin !== confirmPin) {
          setError('The two PIN entries do not match.')
          setBusy(false)
          return
        }
        const payload = { pin }
        if (isChange) {
          if (usePasswordFallback) payload.account_password = accountPassword
          else payload.current_pin = currentPin
        }
        const r = await api('/api/parent/pin', { method: 'POST', body: JSON.stringify(payload) })
        onSuccess(r)
      } else if (isUnlock) {
        const payload = usePasswordFallback ? { account_password: accountPassword } : { pin }
        const r = await api('/api/parent/mode/parent', { method: 'POST', body: JSON.stringify(payload) })
        onSuccess(r)
      }
    } catch (err) {
      setError(err.message || 'Verification failed. Please try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div style={{
      position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.45)',
      display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16, zIndex: 1000,
    }}>
      <div className="card" style={{ width: '100%', maxWidth: 420, padding: 24, position: 'relative' }}>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          style={{
            position: 'absolute', top: 14, right: 14, background: 'transparent',
            border: 'none', cursor: 'pointer', color: '#64748B',
          }}
        >
          <X size={18} />
        </button>

        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 8 }}>
          <div style={{
            width: 38, height: 38, borderRadius: 10, background: '#EFF6FF', color: '#2563EB',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
          }}>
            <KeyRound size={18} />
          </div>
          <h3 style={{ margin: 0 }}>{title}</h3>
        </div>
        <p className="muted" style={{ fontSize: 13, marginTop: 0, marginBottom: 16 }}>{subtitle}</p>

        {error && <div className="alert alert-error" style={{ marginBottom: 12 }}>{error}</div>}

        <form onSubmit={handleSubmit} style={{ display: 'grid', gap: 12 }}>
          {(isChange || isUnlock) && !usePasswordFallback && (
            <div>
              <label className="muted" style={{ display: 'block', marginBottom: 4, fontSize: 12.5 }}>
                {isChange ? 'Current 4-Digit PIN' : '4-Digit Parent PIN'}
              </label>
              <input
                type="password"
                inputMode="numeric"
                maxLength={4}
                placeholder="••••"
                value={isChange ? currentPin : pin}
                onChange={(e) => {
                  const v = e.target.value.replace(/\D/g, '').slice(0, 4)
                  if (isChange) setCurrentPin(v)
                  else setPin(v)
                }}
                required
                autoFocus
                style={{ textAlign: 'center', letterSpacing: 10, fontSize: 20, fontWeight: 700 }}
              />
            </div>
          )}

          {(isChange || isUnlock) && usePasswordFallback && (
            <div>
              <label className="muted" style={{ display: 'block', marginBottom: 4, fontSize: 12.5 }}>
                Parent Account Password
              </label>
              <input
                type="password"
                value={accountPassword}
                onChange={(e) => setAccountPassword(e.target.value)}
                required
                autoFocus
                placeholder="Enter your login password"
              />
            </div>
          )}

          {(isSetup || isChange) && (
            <>
              <div>
                <label className="muted" style={{ display: 'block', marginBottom: 4, fontSize: 12.5 }}>
                  New 4-Digit PIN
                </label>
                <input
                  type="password"
                  inputMode="numeric"
                  maxLength={4}
                  placeholder="••••"
                  value={pin}
                  onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
                  required
                  style={{ textAlign: 'center', letterSpacing: 10, fontSize: 20, fontWeight: 700 }}
                />
              </div>
              <div>
                <label className="muted" style={{ display: 'block', marginBottom: 4, fontSize: 12.5 }}>
                  Confirm New 4-Digit PIN
                </label>
                <input
                  type="password"
                  inputMode="numeric"
                  maxLength={4}
                  placeholder="••••"
                  value={confirmPin}
                  onChange={(e) => setConfirmPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
                  required
                  style={{ textAlign: 'center', letterSpacing: 10, fontSize: 20, fontWeight: 700 }}
                />
              </div>
            </>
          )}

          <div className="row-gap" style={{ justifyContent: 'space-between', marginTop: 4 }}>
            {(isChange || isUnlock) ? (
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => { setUsePasswordFallback((v) => !v); setError('') }}
              >
                {usePasswordFallback ? 'Use 4-Digit PIN' : 'Forgot PIN? Use password'}
              </button>
            ) : <span />}
            <div className="row-gap">
              <button type="button" className="btn btn-sm" onClick={onClose}>Cancel</button>
              <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>
                {busy ? 'Checking…' : isUnlock ? 'Unlock Parent Mode' : 'Save PIN'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  )
}
