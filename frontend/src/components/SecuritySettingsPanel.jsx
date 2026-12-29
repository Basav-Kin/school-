import React, { useEffect, useState } from 'react'
import { Check, Copy, KeyRound, Lock, RefreshCw, ShieldCheck, Smartphone, Trash2 } from 'lucide-react'
import { api } from '../api.js'

export default function SecuritySettingsPanel({ user }) {
  const isAdmin = user?.role === 'Admin'
  const [info, setInfo] = useState(null)
  const [resetQueue, setResetQueue] = useState([])
  const [issuedLink, setIssuedLink] = useState(null) // { id, url, expires_at }
  const [copiedKey, setCopiedKey] = useState('')

  // TOTP setup state
  const [setupData, setSetupData] = useState(null) // { secret, qr_data_url }
  const [verifyCode, setVerifyCode] = useState('')
  const [backupCodes, setBackupCodes] = useState(null) // string[] shown once

  // Disable / regenerate state
  const [showDisable, setShowDisable] = useState(false)
  const [disableForm, setDisableForm] = useState({ password: '', code: '' })
  const [regenPassword, setRegenPassword] = useState('')
  const [showRegen, setShowRegen] = useState(false)

  const [msg, setMsg] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)

  function load() {
    api('/api/security/me').then(setInfo).catch((e) => setErr(e.message))
    if (isAdmin) {
      api('/api/security/admin/reset-requests').then((d) => setResetQueue(d.requests || [])).catch(() => {})
    }
  }

  useEffect(load, [isAdmin])

  function copyText(text, key) {
    navigator.clipboard?.writeText(text).then(() => {
      setCopiedKey(key)
      setTimeout(() => setCopiedKey(''), 2000)
    }).catch(() => {})
  }

  async function startMfaSetup() {
    setErr(''); setMsg(''); setBackupCodes(null); setBusy(true)
    try {
      const d = await api('/api/security/mfa/setup', { method: 'POST' })
      setSetupData(d)
      setVerifyCode('')
    } catch (e) {
      setErr(e.message)
    } finally {
      setBusy(false)
    }
  }

  async function enableMfa(e) {
    e.preventDefault()
    setErr(''); setMsg(''); setBusy(true)
    try {
      const d = await api('/api/security/mfa/enable', {
        method: 'POST',
        body: JSON.stringify({ code: verifyCode }),
      })
      setBackupCodes(d.recovery_codes || [])
      setSetupData(null)
      setVerifyCode('')
      setMsg(d.message)
      load()
    } catch (e) {
      setErr(e.message)
    } finally {
      setBusy(false)
    }
  }

  async function disableMfa(e) {
    e.preventDefault()
    setErr(''); setMsg(''); setBusy(true)
    try {
      await api('/api/security/mfa/disable', {
        method: 'POST',
        body: JSON.stringify(disableForm),
      })
      setShowDisable(false)
      setDisableForm({ password: '', code: '' })
      setMsg('Authenticator App 2FA has been turned off.')
      load()
    } catch (e) {
      setErr(e.message)
    } finally {
      setBusy(false)
    }
  }

  async function regenerateCodes(e) {
    e.preventDefault()
    setErr(''); setMsg(''); setBusy(true)
    try {
      const d = await api('/api/security/mfa/regenerate-codes', {
        method: 'POST',
        body: JSON.stringify({ password: regenPassword }),
      })
      setBackupCodes(d.recovery_codes || [])
      setRegenPassword('')
      setShowRegen(false)
      setMsg('8 new single-use backup codes generated. Save them now — they are shown only once.')
      load()
    } catch (e) {
      setErr(e.message)
    } finally {
      setBusy(false)
    }
  }

  async function revokeSession(id) {
    setErr(''); setMsg('')
    try {
      await api(`/api/security/sessions/${id}/revoke`, { method: 'POST' })
      setMsg('Device session signed out.')
      load()
    } catch (e) {
      setErr(e.message)
    }
  }

  async function issueResetLink(reqId) {
    setErr(''); setMsg(''); setIssuedLink(null)
    try {
      const d = await api(`/api/security/admin/reset-requests/${reqId}/issue`, { method: 'POST' })
      setIssuedLink({ id: reqId, url: d.reset_url, expires_at: d.expires_at })
      setMsg(d.message)
      load()
    } catch (e) {
      setErr(e.message)
    }
  }

  async function rejectReset(reqId) {
    setErr(''); setMsg('')
    try {
      await api(`/api/security/admin/reset-requests/${reqId}/reject`, { method: 'PATCH' })
      setMsg('Reset request rejected.')
      load()
    } catch (e) {
      setErr(e.message)
    }
  }

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <div className="page-header" style={{ marginBottom: 0 }}>
        <div>
          <h1 style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <ShieldCheck size={24} color="#2563EB" /> Security &amp; Two-Factor Authentication
          </h1>
          <div className="muted">Free salted password hashing, Authenticator App 2FA, backup codes, and device sessions (₹0 cost).</div>
        </div>
      </div>

      {msg && <div className="alert alert-ok">{msg}</div>}
      {err && <div className="alert alert-error">{err}</div>}

      {/* Salted Password Hashing Status */}
      <div className="card" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <div style={{ width: 42, height: 42, borderRadius: 12, background: '#ECFDF5', color: '#059669', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <Lock size={20} />
          </div>
          <div>
            <div style={{ fontWeight: 700, fontSize: 15 }}>Password Protection Active</div>
            <div className="muted" style={{ fontSize: 13 }}>
              {info?.password_hashing || 'Salted scrypt (256-bit random salt, memory-hard)'} · Legacy hashes upgrade automatically at sign-in.
            </div>
          </div>
        </div>
        <span className="badge badge-green">Protected</span>
      </div>

      {/* Free Authenticator App 2FA */}
      <div className="card">
        <div className="row-gap" style={{ justifyContent: 'space-between', marginBottom: 8 }}>
          <div>
            <h3 style={{ margin: 0, display: 'flex', alignItems: 'center', gap: 8 }}>
              <Smartphone size={18} color="#2563EB" /> Authenticator App 2FA (Free — No SMS Needed)
            </h3>
            <div className="muted" style={{ fontSize: 12.5 }}>
              Works with Google Authenticator, Microsoft Authenticator, Authy, Bitwarden, or FreeOTP. Also enables instant self-service password reset.
            </div>
          </div>
          <span className={`badge ${info?.mfa_enabled ? 'badge-green' : 'badge-yellow'}`}>
            {info?.mfa_enabled ? 'Enabled' : 'Off'}
          </span>
        </div>

        {/* One-time Backup Codes display */}
        {backupCodes && backupCodes.length > 0 && (
          <div style={{ background: '#FEF3C7', border: '1px solid #FDE68A', borderRadius: 12, padding: 14, marginBottom: 14 }}>
            <div style={{ fontWeight: 700, fontSize: 13.5, color: '#92400E', marginBottom: 6 }}>
              Save your 8 single-use Backup Recovery Codes (shown once)
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))', gap: 8, marginBottom: 10 }}>
              {backupCodes.map((c) => (
                <code key={c} style={{ background: '#FFFFFF', padding: '6px 8px', borderRadius: 8, textAlign: 'center', fontWeight: 700, fontSize: 13, border: '1px solid #FCD34D' }}>
                  {c}
                </code>
              ))}
            </div>
            <div className="row-gap">
              <button type="button" className="btn btn-sm" onClick={() => copyText(backupCodes.join('\n'), 'codes')}>
                {copiedKey === 'codes' ? <><Check size={13} /> Copied</> : <><Copy size={13} /> Copy All Codes</>}
              </button>
              <button type="button" className="btn btn-sm" onClick={() => window.print()}>Print</button>
            </div>
          </div>
        )}

        {!info?.mfa_enabled && !setupData && (
          <button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={startMfaSetup}>
            <KeyRound size={14} /> Set Up Authenticator App (Free)
          </button>
        )}

        {setupData && (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 18, alignItems: 'center', padding: 14, borderRadius: 12, background: '#F8FAFC', border: '1px solid var(--border)' }}>
            <div style={{ textAlign: 'center' }}>
              <img src={setupData.qr_data_url} alt="Scan with Authenticator App" style={{ width: 180, height: 180, borderRadius: 10, background: '#FFFFFF', padding: 8, border: '1px solid var(--border)' }} />
              <div className="muted" style={{ fontSize: 12, marginTop: 6 }}>Scan with Google / Microsoft Authenticator</div>
            </div>
            <form onSubmit={enableMfa} style={{ display: 'grid', gap: 10 }}>
              <div>
                <div className="muted" style={{ fontSize: 12, marginBottom: 4 }}>Or enter this secret key manually:</div>
                <div className="row-gap">
                  <code style={{ background: '#FFFFFF', padding: '6px 10px', borderRadius: 8, border: '1px solid var(--border)', fontSize: 12.5, wordBreak: 'break-all' }}>
                    {setupData.secret}
                  </code>
                  <button type="button" className="btn btn-sm" onClick={() => copyText(setupData.secret, 'secret')}>
                    {copiedKey === 'secret' ? <Check size={13} /> : <Copy size={13} />}
                  </button>
                </div>
              </div>
              <div>
                <label className="muted" style={{ fontSize: 12.5, display: 'block', marginBottom: 4 }}>
                  Enter 6-digit code from the app to verify:
                </label>
                <input
                  value={verifyCode}
                  onChange={(e) => setVerifyCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  placeholder="123456"
                  required
                  style={{ maxWidth: 200, textAlign: 'center', letterSpacing: 6, fontSize: 18, fontWeight: 700 }}
                />
              </div>
              <div className="row-gap">
                <button type="submit" className="btn btn-primary btn-sm" disabled={busy || verifyCode.length !== 6}>
                  {busy ? 'Verifying…' : 'Verify & Enable 2FA'}
                </button>
                <button type="button" className="btn btn-sm" onClick={() => setSetupData(null)}>Cancel</button>
              </div>
            </form>
          </div>
        )}

        {info?.mfa_enabled && (
          <div style={{ display: 'grid', gap: 12 }}>
            <div className="muted" style={{ fontSize: 13 }}>
              Enabled on <strong>{String(info.mfa_enabled_at || '').slice(0, 10) || 'Active'}</strong> · Backup recovery codes remaining: <strong>{info.recovery_codes_remaining}</strong>
            </div>
            <div className="row-gap">
              <button type="button" className="btn btn-sm" onClick={() => { setShowRegen((v) => !v); setShowDisable(false) }}>
                <RefreshCw size={13} /> Regenerate Backup Codes
              </button>
              <button type="button" className="btn btn-sm" onClick={() => { setShowDisable((v) => !v); setShowRegen(false) }}>
                Turn Off 2FA
              </button>
            </div>

            {showRegen && (
              <form onSubmit={regenerateCodes} className="form-row" style={{ background: '#F8FAFC', padding: 12, borderRadius: 10 }}>
                <input
                  type="password"
                  placeholder="Confirm account password"
                  value={regenPassword}
                  onChange={(e) => setRegenPassword(e.target.value)}
                  required
                />
                <button className="btn btn-primary btn-sm" disabled={busy}>Generate 8 New Codes</button>
              </form>
            )}

            {showDisable && (
              <form onSubmit={disableMfa} className="form-row" style={{ background: '#FEF2F2', padding: 12, borderRadius: 10 }}>
                <input
                  type="password"
                  placeholder="Account password"
                  value={disableForm.password}
                  onChange={(e) => setDisableForm({ ...disableForm, password: e.target.value })}
                  required
                />
                <input
                  placeholder="6-digit app code or backup code"
                  value={disableForm.code}
                  onChange={(e) => setDisableForm({ ...disableForm, code: e.target.value })}
                  required
                />
                <button className="btn btn-sm" style={{ background: '#DC2626', color: '#FFFFFF', border: 'none' }} disabled={busy}>
                  Confirm Disable
                </button>
              </form>
            )}
          </div>
        )}
      </div>

      {/* Admin: Zero-cost Password Reset Requests Queue */}
      {isAdmin && (
        <div className="card">
          <h3 style={{ marginTop: 0 }}>Password Reset Requests (Admin Queue — Free One-Time Links)</h3>
          <p className="muted" style={{ fontSize: 12.5, marginTop: 0 }}>
            When a user clicks <strong>Forgot Password</strong> without Authenticator 2FA, generate a one-time 30-minute link here and share it via WhatsApp, SMS, or email.
          </p>
          {issuedLink && (
            <div className="alert alert-ok" style={{ display: 'grid', gap: 8, marginBottom: 12 }}>
              <div><strong>One-time link ready</strong> (expires {issuedLink.expires_at}):</div>
              <div className="row-gap">
                <input readOnly value={issuedLink.url} style={{ flex: 1, fontSize: 12 }} />
                <button type="button" className="btn btn-primary btn-sm" onClick={() => copyText(issuedLink.url, 'reset_url')}>
                  {copiedKey === 'reset_url' ? <><Check size={13} /> Copied</> : <><Copy size={13} /> Copy Link</>}
                </button>
              </div>
            </div>
          )}
          <div style={{ overflowX: 'auto' }}>
            <table>
              <thead>
                <tr><th>User</th><th>Requested Identifier</th><th>Note</th><th>Status</th><th>Requested</th><th>Action</th></tr>
              </thead>
              <tbody>
                {resetQueue.map((r) => (
                  <tr key={r.id}>
                    <td>
                      <strong>{r.full_name || 'No matching account'}</strong>
                      {r.role_name && <div className="muted" style={{ fontSize: 11.5 }}>{r.role_name} · {r.email}</div>}
                    </td>
                    <td>{r.identifier}</td>
                    <td className="muted" style={{ fontSize: 12 }}>{r.note || '—'}</td>
                    <td>
                      <span className={`badge ${r.status === 'Completed' ? 'badge-green' : r.status === 'Issued' ? 'badge-blue' : r.status === 'Rejected' ? 'badge-red' : 'badge-yellow'}`}>
                        {r.status}
                      </span>
                    </td>
                    <td className="muted" style={{ fontSize: 12 }}>{String(r.created_at || '').slice(0, 16)}</td>
                    <td>
                      {r.status === 'Pending' ? (
                        <div className="row-gap">
                          {r.full_name && (
                            <button type="button" className="btn btn-primary btn-sm" onClick={() => issueResetLink(r.id)}>
                              Generate Link
                            </button>
                          )}
                          <button type="button" className="btn btn-sm" onClick={() => rejectReset(r.id)}>Reject</button>
                        </div>
                      ) : r.status === 'Issued' && r.full_name ? (
                        <button type="button" className="btn btn-sm" onClick={() => issueResetLink(r.id)}>Re-issue</button>
                      ) : (
                        <span className="muted" style={{ fontSize: 12 }}>—</span>
                      )}
                    </td>
                  </tr>
                ))}
                {!resetQueue.length && (
                  <tr><td colSpan={6} className="muted">No password reset requests yet.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Active Device Sessions */}
      <div className="card">
        <h3 style={{ marginTop: 0 }}>Active &amp; Recent Device Sessions</h3>
        <div style={{ overflowX: 'auto' }}>
          <table>
            <thead>
              <tr><th>Device</th><th>IP Address</th><th>Signed In</th><th>Last Seen</th><th>Status</th><th>Action</th></tr>
            </thead>
            <tbody>
              {(info?.sessions || []).map((s) => (
                <tr key={s.id}>
                  <td><strong>{s.device_label}</strong> {s.is_current && <span className="badge badge-blue">This Device</span>}</td>
                  <td style={{ fontSize: 12 }}>{s.ip_address || '—'}</td>
                  <td style={{ fontSize: 12 }}>{String(s.created_at || '').slice(0, 16)}</td>
                  <td style={{ fontSize: 12 }}>{String(s.last_seen_at || '').slice(0, 16)}</td>
                  <td>
                    <span className={`badge ${s.revoked_at ? 'badge-red' : 'badge-green'}`}>
                      {s.revoked_at ? 'Signed Out' : 'Active'}
                    </span>
                  </td>
                  <td>
                    {!s.revoked_at && !s.is_current ? (
                      <button type="button" className="btn btn-sm" onClick={() => revokeSession(s.id)}>
                        <Trash2 size={13} /> Sign Out
                      </button>
                    ) : '—'}
                  </td>
                </tr>
              ))}
              {!info?.sessions?.length && (
                <tr><td colSpan={6} className="muted">No session history yet.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}
