import React, { useEffect, useState } from 'react'
import { ArrowLeft } from 'lucide-react'
import { api } from '../api.js'

const DEMOS = [
  ['Root Admin', 'root@school.local', 'RootAdmin@123'],
  ['Sub Admin', 'admin@school.local', 'Admin@123'],
  ['Teacher', 'teacher@school.local', 'Teacher@123'],
  ['Parent (2 kids)', 'parent@school.local', 'Parent@123'],
]

export default function Login({ onLogin, onBack }) {
  const [inviteToken, setInviteToken] = useState(() => {
    try {
      return new URLSearchParams(window.location.search).get('invite') || ''
    } catch {
      return ''
    }
  })
  const [resetToken, setResetToken] = useState(() => {
    try {
      return new URLSearchParams(window.location.search).get('reset') || ''
    } catch {
      return ''
    }
  })
  const [resetInfo, setResetInfo] = useState(null)
  const [resetError, setResetError] = useState('')
  const [resetLoading, setResetLoading] = useState(false)

  const [inviteInfo, setInviteInfo] = useState(null)
  const [inviteLoading, setInviteLoading] = useState(false)
  const [inviteError, setInviteError] = useState('')
  const [inviteDone, setInviteDone] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')

  const [mode, setMode] = useState('login') // 'login' | 'register' | 'forgot'
  const [forgotTab, setForgotTab] = useState('request') // 'request' | 'totp'
  const [forgotNote, setForgotNote] = useState('')
  const [forgotCode, setForgotCode] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [fullName, setFullName] = useState('')
  const [phone, setPhone] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [twoFa, setTwoFa] = useState(null)
  const [otpCode, setOtpCode] = useState('')

  useEffect(() => {
    if (!inviteToken) return
    setInviteLoading(true)
    setInviteError('')
    api(`/api/auth/invite/${encodeURIComponent(inviteToken)}`)
      .then((d) => setInviteInfo(d.invitation))
      .catch((e) => setInviteError(e.message))
      .finally(() => setInviteLoading(false))
  }, [inviteToken])

  useEffect(() => {
    if (!resetToken) return
    setResetLoading(true)
    setResetError('')
    api(`/api/security/reset-password/${encodeURIComponent(resetToken)}`)
      .then((d) => setResetInfo(d))
      .catch((e) => setResetError(e.message))
      .finally(() => setResetLoading(false))
  }, [resetToken])

  async function redeemResetToken(e) {
    e.preventDefault()
    setResetError('')
    if (newPassword.length < 8) return setResetError('Password must be at least 8 characters long.')
    if (newPassword !== confirmPassword) return setResetError('Passwords do not match.')
    setBusy(true)
    try {
      const r = await api('/api/security/reset-password', {
        method: 'POST',
        body: JSON.stringify({ token: resetToken, password: newPassword }),
      })
      setInviteDone(r.message || 'Password updated! Sign in with your new password.')
      setResetToken('')
      setResetInfo(null)
      setNewPassword('')
      setConfirmPassword('')
      setPassword('')
      window.history.replaceState({}, '', window.location.pathname)
    } catch (err) {
      setResetError(err.message)
    } finally {
      setBusy(false)
    }
  }

  async function submitForgot(e) {
    e.preventDefault()
    setError('')
    setInviteDone('')
    setBusy(true)
    try {
      if (forgotTab === 'request') {
        const r = await api('/api/security/forgot-password', {
          method: 'POST',
          body: JSON.stringify({ email, note: forgotNote }),
        })
        setInviteDone(r.message)
        setForgotNote('')
      } else {
        if (newPassword.length < 8) {
          setError('New password must be at least 8 characters long.')
          setBusy(false)
          return
        }
        if (newPassword !== confirmPassword) {
          setError('Passwords do not match.')
          setBusy(false)
          return
        }
        const r = await api('/api/security/reset-with-2fa', {
          method: 'POST',
          body: JSON.stringify({ email, code: forgotCode, password: newPassword }),
        })
        setInviteDone(r.message)
        setMode('login')
        setForgotCode('')
        setNewPassword('')
        setConfirmPassword('')
        setPassword('')
      }
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  async function acceptInvite(e) {
    e.preventDefault()
    setInviteError('')
    if (newPassword.length < 8) {
      setInviteError('Password must be at least 8 characters long.')
      return
    }
    if (newPassword !== confirmPassword) {
      setInviteError('Passwords do not match.')
      return
    }
    setBusy(true)
    try {
      const r = await api('/api/auth/invite/accept', {
        method: 'POST',
        body: JSON.stringify({ token: inviteToken, password: newPassword }),
      })
      setInviteDone(r.message || 'Password set! You can now sign in.')
      setEmail(r.email || inviteInfo?.email || '')
      setPassword('')
      setInviteToken('')
      setInviteInfo(null)
      window.history.replaceState({}, '', window.location.pathname)
    } catch (err) {
      setInviteError(err.message)
    } finally {
      setBusy(false)
    }
  }

  async function submit(e) {
    e.preventDefault()
    setError('')
    setBusy(true)
    try {
      const endpoint = mode === 'login' ? '/api/auth/login' : '/api/auth/register'
      const body = mode === 'login' ? { email, password } : { email, password, full_name: fullName, phone }
      const res = await api(endpoint, { method: 'POST', body: JSON.stringify(body) })
      if (res.requires_2fa) {
        setTwoFa(res)
        setOtpCode('')
        return
      }
      onLogin(res.user)
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  async function verifyTwoFa(e) {
    e.preventDefault()
    if (!twoFa) return
    setError('')
    setBusy(true)
    try {
      const res = await api('/api/auth/login/verify-2fa', {
        method: 'POST',
        body: JSON.stringify({ challenge_token: twoFa.challenge_token, code: otpCode }),
      })
      onLogin(res.user)
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  if (twoFa) {
    return (
      <div className="login-wrap">
        <div className="login-card">
          <h1 style={{ marginTop: 0, marginBottom: 4 }}>Two-Factor Verification</h1>
          <p className="muted" style={{ marginTop: 0, marginBottom: 14 }}>
            {twoFa.message || 'Enter the 6-digit verification code to continue.'}
          </p>
          {twoFa.dev_otp_preview && (
            <div className="alert alert-ok" style={{ fontSize: 13 }}>
              Local simulation OTP: <strong>{twoFa.dev_otp_preview}</strong>
            </div>
          )}
          {error && <div className="alert alert-error">{error}</div>}
          <form onSubmit={verifyTwoFa}>
            <label className="muted">
              {twoFa.method === 'totp' ? '6-Digit Authenticator Code (or Backup Code)' : '6-Digit Code'}
            </label>
            <input
              value={otpCode}
              onChange={(e) => setOtpCode(
                twoFa.method === 'totp'
                  ? e.target.value.toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 9)
                  : e.target.value.replace(/\D/g, '').slice(0, 6)
              )}
              placeholder={twoFa.method === 'totp' ? '123456 or ABCD-EFGH' : '123456'}
              required
              autoFocus
              style={{ marginBottom: 14, letterSpacing: 3, fontSize: 18, textAlign: 'center' }}
            />
            <button className="btn btn-primary" disabled={busy || otpCode.length < 6} style={{ width: '100%' }}>
              {busy ? 'Verifying…' : 'Verify & Sign In'}
            </button>
          </form>
          <button type="button" className="btn btn-sm" style={{ marginTop: 12, display: 'inline-flex', alignItems: 'center', gap: 6 }} onClick={() => { setTwoFa(null); setError('') }}>
            <ArrowLeft size={14} /> Back to Sign In
          </button>
        </div>
      </div>
    )
  }

  if (resetToken) {
    return (
      <div className="login-wrap">
        <div className="login-card">
          <h1 style={{ marginTop: 0, marginBottom: 4 }}>Reset Your Password</h1>
          <p className="muted" style={{ marginTop: 0, marginBottom: 16 }}>
            One-time secure reset link · All older device sessions will be signed out.
          </p>
          {resetLoading && <div className="muted">Validating reset link…</div>}
          {resetError && <div className="alert alert-error">{resetError}</div>}
          {resetInfo && (
            <form onSubmit={redeemResetToken}>
              <div style={{ background: '#EFF6FF', padding: 10, borderRadius: 10, marginBottom: 12, fontSize: 13 }}>
                Account: <strong>{resetInfo.email_masked}</strong>
              </div>
              <label className="muted">New Password (8+ chars, uppercase &amp; number)</label>
              <input type="password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} required minLength={8} style={{ marginBottom: 10 }} />
              <label className="muted">Confirm New Password</label>
              <input type="password" value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} required minLength={8} style={{ marginBottom: 16 }} />
              <button className="btn btn-primary" disabled={busy} style={{ width: '100%' }}>
                {busy ? 'Updating…' : 'Save New Password'}
              </button>
            </form>
          )}
          <button
            type="button"
            className="btn btn-sm"
            style={{ marginTop: 14, display: 'inline-flex', alignItems: 'center', gap: 6 }}
            onClick={() => {
              setResetToken('')
              setResetInfo(null)
              setResetError('')
              window.history.replaceState({}, '', window.location.pathname)
            }}
          >
            <ArrowLeft size={14} /> Back to Sign In
          </button>
        </div>
      </div>
    )
  }

  if (inviteToken) {
    return (
      <div className="login-wrap">
        <div className="login-card">
          <h1 style={{ marginTop: 0, marginBottom: 4 }}>Set Your Password</h1>
          <p className="muted" style={{ marginTop: 0, marginBottom: 16 }}>
            Secure Sub Admin Invitation · Root Admin never sees your password.
          </p>
          {inviteLoading && <div className="muted">Validating invitation link…</div>}
          {inviteError && <div className="alert alert-error">{inviteError}</div>}
          {inviteInfo && (
            <form onSubmit={acceptInvite}>
              <div style={{ background: 'rgba(37, 99, 235,0.06)', padding: 12, borderRadius: 10, marginBottom: 14, fontSize: 13 }}>
                <div><strong>{inviteInfo.full_name}</strong></div>
                <div className="muted">{inviteInfo.email} {inviteInfo.username && inviteInfo.username !== inviteInfo.email ? `· @${inviteInfo.username}` : ''}</div>
                {(inviteInfo.department || inviteInfo.designation) && (
                  <div className="muted">{[inviteInfo.designation, inviteInfo.department].filter(Boolean).join(' · ')}</div>
                )}
              </div>
              <label className="muted">Choose Password (8+ characters)</label>
              <input
                type="password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                required
                minLength={8}
                style={{ marginBottom: 10 }}
              />
              <label className="muted">Confirm Password</label>
              <input
                type="password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                required
                minLength={8}
                style={{ marginBottom: 16 }}
              />
              <button className="btn btn-primary" disabled={busy} style={{ width: '100%' }}>
                {busy ? 'Activating Account…' : 'Set Password & Activate Account'}
              </button>
            </form>
          )}
          <button
            type="button"
            className="btn btn-sm"
            style={{ marginTop: 14, display: 'inline-flex', alignItems: 'center', gap: 6 }}
            onClick={() => {
              setInviteToken('')
              setInviteInfo(null)
              setInviteError('')
              window.history.replaceState({}, '', window.location.pathname)
            }}
          >
            <ArrowLeft size={14} /> Back to Sign In
          </button>
        </div>
      </div>
    )
  }

  return (
    <div className="login-wrap">
      <div className="login-card">
        {onBack && (
          <button
            type="button"
            className="btn btn-sm"
            onClick={onBack}
            style={{ marginBottom: 14, display: 'inline-flex', alignItems: 'center', gap: 6 }}
          >
            <ArrowLeft size={14} /> Back to Website
          </button>
        )}
        <h1 style={{ marginTop: 0, marginBottom: 4 }}>🎓 School ERP</h1>
        <p className="muted" style={{ marginTop: 0, marginBottom: 18 }}>
          Maharashtra State Board · School Management &amp; Smart Learning Academy
        </p>

        <div className="row-gap" style={{ marginBottom: 12 }}>
          <button type="button" className={`btn ${mode === 'login' ? 'btn-primary' : ''}`} onClick={() => setMode('login')}>
            Sign In
          </button>
          <button type="button" className={`btn ${mode === 'register' ? 'btn-primary' : ''}`} onClick={() => setMode('register')}>
            Parent Sign Up
          </button>
        </div>

        <div style={{
          fontSize: 12.5,
          color: '#1E40AF',
          background: '#EFF6FF',
          border: '1px solid #BFDBFE',
          borderRadius: 10,
          padding: '9px 12px',
          marginBottom: 14,
          lineHeight: 1.45,
        }}>
          <strong>Single Family Login:</strong> Parents and students use the same Parent account. Switch between multiple children anytime and lock Child Learning Space with your 4-digit Parent PIN.
        </div>

        {inviteDone && <div className="alert alert-ok">{inviteDone}</div>}
        {error && <div className="alert alert-error">{error}</div>}

        {mode === 'forgot' ? (
          <div>
            <div className="pill-tabs" style={{ marginBottom: 12 }}>
              <button type="button" className={`pill-tab ${forgotTab === 'request' ? 'active' : ''}`} onClick={() => { setForgotTab('request'); setError(''); setInviteDone('') }}>
                Request Reset Link
              </button>
              <button type="button" className={`pill-tab ${forgotTab === 'totp' ? 'active' : ''}`} onClick={() => { setForgotTab('totp'); setError(''); setInviteDone('') }}>
                Use Authenticator App
              </button>
            </div>
            <form onSubmit={submitForgot}>
              <label className="muted">Registered Email or Username</label>
              <input value={email} onChange={(e) => setEmail(e.target.value)} required style={{ marginBottom: 10 }} />
              {forgotTab === 'request' ? (
                <>
                  <label className="muted">Optional Note (e.g. phone or class)</label>
                  <input value={forgotNote} onChange={(e) => setForgotNote(e.target.value)} placeholder="Help admin verify your request" style={{ marginBottom: 14 }} />
                  <button className="btn btn-primary" disabled={busy} style={{ width: '100%' }}>
                    {busy ? 'Submitting…' : 'Request One-Time Reset Link'}
                  </button>
                </>
              ) : (
                <>
                  <label className="muted">6-Digit Authenticator Code (or Backup Code)</label>
                  <input value={forgotCode} onChange={(e) => setForgotCode(e.target.value.toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 9))} placeholder="123456 or ABCD-EFGH" required style={{ marginBottom: 10 }} />
                  <label className="muted">New Password (8+ chars, uppercase &amp; number)</label>
                  <input type="password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} required minLength={8} style={{ marginBottom: 10 }} />
                  <label className="muted">Confirm New Password</label>
                  <input type="password" value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} required minLength={8} style={{ marginBottom: 14 }} />
                  <button className="btn btn-primary" disabled={busy} style={{ width: '100%' }}>
                    {busy ? 'Verifying…' : 'Reset Password Instantly'}
                  </button>
                </>
              )}
            </form>
            <button type="button" className="btn btn-sm" style={{ marginTop: 12, display: 'inline-flex', alignItems: 'center', gap: 6 }} onClick={() => { setMode('login'); setError(''); setInviteDone('') }}>
              <ArrowLeft size={14} /> Back to Sign In
            </button>
          </div>
        ) : (
          <form onSubmit={submit}>
            {mode === 'register' && (
              <>
                <label className="muted">Full Name</label>
                <input value={fullName} onChange={(e) => setFullName(e.target.value)} required style={{ marginBottom: 10 }} />
                <label className="muted">Phone</label>
                <input value={phone} onChange={(e) => setPhone(e.target.value)} style={{ marginBottom: 10 }} />
              </>
            )}
            <label className="muted">{mode === 'login' ? 'Email or Username' : 'Email'}</label>
            <input
              type={mode === 'login' ? 'text' : 'email'}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              style={{ marginBottom: 10 }}
            />
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <label className="muted">Password</label>
              {import.meta.env.DEV && mode === 'login' && (
                <button
                  type="button"
                  className="link-btn"
                  style={{ fontSize: 12 }}
                  onClick={() => { setMode('forgot'); setError(''); setInviteDone('') }}
                >
                  Forgot password?
                </button>
              )}
            </div>
            <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required style={{ marginBottom: 16 }} />
            <button className="btn btn-primary" disabled={busy} style={{ width: '100%' }}>
              {busy ? 'Please wait…' : mode === 'login' ? 'Sign In' : 'Create Parent Account'}
            </button>
          </form>
        )}

        {import.meta.env.DEV && mode === 'login' && (
          <div style={{ marginTop: 18, borderTop: '1px solid var(--border)', paddingTop: 14 }}>
            <div className="muted" style={{ marginBottom: 8 }}>Quick fill demo role (3 primary roles):</div>
            <div className="row-gap">
              {DEMOS.map(([label, e, p]) => (
                <button key={label} type="button" className="btn btn-sm" onClick={() => { setEmail(e); setPassword(p) }}>
                  {label}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
