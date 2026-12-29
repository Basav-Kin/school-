import React, { useEffect, useRef, useState } from 'react'
import {
  ArrowDown,
  ArrowUp,
  Eye,
  EyeOff,
  Film,
  Globe,
  Image as ImageIcon,
  Pencil,
  Plus,
  RefreshCw,
  Save,
  Trash2,
  Upload,
} from 'lucide-react'
import { api, uploadWebsiteMedia } from '../api.js'
import PublicWebsite from './PublicWebsite.jsx'
import ToppersManagementPage from './ToppersManagementPage.jsx'

const TITLES = {
  'web-dashboard': 'Website Dashboard',
  'web-banners': 'Hero Banner & Media Studio',
  'web-toppers': 'Toppers Management',
  'web-info': 'School Information & About',
  'web-announcements': 'Public Announcements',
  'web-enquiries': 'Admission Enquiries',
  'web-gallery': 'School Gallery',
  'web-contact': 'Contact & SEO Settings',
  'web-preview': 'Website Preview',
}

const EMPTY_BANNER = {
  id: null,
  eyebrow: '',
  title: '',
  subtitle: '',
  cta_text: 'Apply for Admission',
  cta_url: '#admissions',
  secondary_cta_text: 'Explore Campus',
  secondary_cta_url: '#campus',
  media_type: 'image',
  media_file_id: null,
  image_url: '',
  duration_sec: 6,
  is_active: true,
}

function formatBytes(bytes) {
  const n = Number(bytes || 0)
  if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`
  if (n >= 1024) return `${Math.round(n / 1024)} KB`
  return `${n} B`
}

export default function WebsiteManagementPage({ view = 'web-dashboard', user, onNavigate }) {
  const isRoot = Boolean(user?.is_root_admin)
  const [settings, setSettings] = useState({})
  const [banners, setBanners] = useState([])
  const [mediaLibrary, setMediaLibrary] = useState([])
  const [announcements, setAnnouncements] = useState([])
  const [gallery, setGallery] = useState([])
  const [enquiries, setEnquiries] = useState([])

  const [bannerForm, setBannerForm] = useState(EMPTY_BANNER)
  const [annForm, setAnnForm] = useState({ title: '', body: '', category: 'Admissions', is_public: true })
  const [galForm, setGalForm] = useState({ title: '', album: 'Campus Life', image_url: '', media_file_id: null })
  const [uploading, setUploading] = useState(false)
  const [galUploading, setGalUploading] = useState(false)
  const [msg, setMsg] = useState('')
  const [err, setErr] = useState('')

  const bannerFileRef = useRef(null)
  const galleryFileRef = useRef(null)

  function loadAll() {
    api('/api/website/settings').then((d) => setSettings(d.settings || {})).catch(() => {})
    api('/api/website/banners').then((d) => setBanners(d.banners || [])).catch(() => {})
    api('/api/website/announcements').then((d) => setAnnouncements(d.announcements || [])).catch(() => {})
    api('/api/website/gallery').then((d) => setGallery(d.gallery || [])).catch(() => {})
    api('/api/website/enquiries').then((d) => setEnquiries(d.enquiries || [])).catch(() => {})
    if (isRoot) {
      api('/api/website/media').then((d) => setMediaLibrary(d.media || [])).catch(() => {})
    }
  }

  useEffect(loadAll, [view, isRoot])

  async function saveSettings(e) {
    if (e) e.preventDefault()
    setMsg(''); setErr('')
    try {
      const r = await api('/api/website/settings', { method: 'PUT', body: JSON.stringify({ settings }) })
      if (r.settings) setSettings(r.settings)
      setMsg('Website settings saved! Public hero and website updated immediately.')
    } catch (e2) { setErr(e2.message) }
  }

  async function handleBannerUpload(e) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    setMsg(''); setErr('')
    const isVideo = file.type.startsWith('video/')
    const maxBytes = isVideo ? 15 * 1024 * 1024 : 5 * 1024 * 1024
    if (!['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'video/mp4', 'video/webm'].includes(file.type)) {
      setErr('Only JPG, PNG, WebP, GIF photos (max 5 MB) and MP4, WebM videos (max 15 MB) are allowed.')
      return
    }
    if (file.size > maxBytes) {
      setErr(`${isVideo ? 'Video' : 'Photo'} exceeds maximum size (${isVideo ? '15 MB' : '5 MB'}).`)
      return
    }
    setUploading(true)
    try {
      const r = await uploadWebsiteMedia(file)
      const m = r.media
      setBannerForm((prev) => ({
        ...prev,
        media_type: m.media_type,
        media_file_id: m.id,
        image_url: m.url,
      }))
      setMsg(r.reused
        ? `Matched existing verified ${m.media_type} in database (${formatBytes(m.size_bytes)}). Click Save Slide to apply.`
        : `Uploaded and verified ${m.media_type} stored securely in database (${formatBytes(m.size_bytes)}). Click Save Slide to publish.`
      )
      loadAll()
    } catch (e2) {
      setErr(e2.message)
    } finally {
      setUploading(false)
    }
  }

  async function handleGalleryUpload(e) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    setMsg(''); setErr('')
    if (!['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(file.type)) {
      setErr('Gallery supports JPG, PNG, WebP, and GIF photos (max 5 MB).')
      return
    }
    if (file.size > 5 * 1024 * 1024) {
      setErr('Photo must be 5 MB or smaller.')
      return
    }
    setGalUploading(true)
    try {
      const r = await uploadWebsiteMedia(file)
      const m = r.media
      setGalForm((prev) => ({ ...prev, media_file_id: m.id, image_url: m.url }))
      setMsg(`Photo verified and stored in database (${formatBytes(m.size_bytes)}). Click Add Photo to publish.`)
      loadAll()
    } catch (e2) {
      setErr(e2.message)
    } finally {
      setGalUploading(false)
    }
  }

  async function saveBanner(e) {
    e.preventDefault(); setMsg(''); setErr('')
    try {
      if (bannerForm.id) {
        await api(`/api/website/banners/${bannerForm.id}`, { method: 'PUT', body: JSON.stringify(bannerForm) })
        setMsg('Hero banner slide updated live.')
      } else {
        await api('/api/website/banners', { method: 'POST', body: JSON.stringify(bannerForm) })
        setMsg('New hero banner slide added.')
      }
      setBannerForm(EMPTY_BANNER)
      loadAll()
    } catch (e2) { setErr(e2.message) }
  }

  async function toggleBannerActive(b) {
    setMsg(''); setErr('')
    try {
      await api(`/api/website/banners/${b.id}`, { method: 'PUT', body: JSON.stringify({ is_active: !b.is_active }) })
      setMsg(b.is_active ? `Hid slide "${b.title}".` : `Published slide "${b.title}".`)
      loadAll()
    } catch (e2) { setErr(e2.message) }
  }

  async function moveBanner(id, direction) {
    setMsg(''); setErr('')
    try {
      await api(`/api/website/banners/${id}/move`, { method: 'PATCH', body: JSON.stringify({ direction }) })
      loadAll()
    } catch (e2) { setErr(e2.message) }
  }

  async function deleteBanner(id) {
    setMsg(''); setErr('')
    try {
      await api(`/api/website/banners/${id}`, { method: 'DELETE' })
      if (bannerForm.id === id) setBannerForm(EMPTY_BANNER)
      setMsg('Hero slide removed.')
      loadAll()
    } catch (e2) { setErr(e2.message) }
  }

  async function deleteMedia(id) {
    setMsg(''); setErr('')
    try {
      await api(`/api/website/media/${id}`, { method: 'DELETE' })
      if (bannerForm.media_file_id === id) {
        setBannerForm((prev) => ({ ...prev, media_file_id: null, image_url: '', media_type: 'image' }))
      }
      setMsg('Media deleted from secure database storage.')
      loadAll()
    } catch (e2) { setErr(e2.message) }
  }

  async function addAnnouncement(e) {
    e.preventDefault(); setMsg(''); setErr('')
    try {
      await api('/api/website/announcements', { method: 'POST', body: JSON.stringify(annForm) })
      setMsg('Announcement published.'); setAnnForm({ title: '', body: '', category: 'Admissions', is_public: true }); loadAll()
    } catch (e2) { setErr(e2.message) }
  }

  async function addGallery(e) {
    e.preventDefault(); setMsg(''); setErr('')
    try {
      await api('/api/website/gallery', { method: 'POST', body: JSON.stringify(galForm) })
      setMsg('Gallery photo added.'); setGalForm({ title: '', album: 'Campus Life', image_url: '', media_file_id: null }); loadAll()
    } catch (e2) { setErr(e2.message) }
  }

  async function updateEnquiryStatus(id, status) {
    await api(`/api/website/enquiries/${id}`, { method: 'PATCH', body: JSON.stringify({ status }) })
    setMsg(`Enquiry status updated to ${status}.`)
    loadAll()
  }

  if (view === 'web-toppers') {
    return <ToppersManagementPage view="top-dashboard" user={user} onNavigate={onNavigate} />
  }

  if (view === 'web-preview') {
    return (
      <div style={{ display: 'grid', gap: 12 }}>
        <div className="page-header">
          <h1>Live Website Preview</h1>
          <button type="button" className="btn btn-sm" onClick={() => onNavigate?.('web-banners')}>
            Edit Hero Banner
          </button>
        </div>
        <div style={{ borderRadius: 16, overflow: 'hidden', border: '1px solid var(--border)' }}>
          <PublicWebsite previewMode={true} onOpenLogin={() => onNavigate?.('web-banners')} />
        </div>
      </div>
    )
  }

  const totalDbMediaBytes = mediaLibrary.reduce((sum, m) => sum + Number(m.size_bytes || 0), 0)

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <div className="page-header">
        <div>
          <h1 style={{ display: 'flex', alignItems: 'center', gap: 10, color: 'var(--navy)' }}>
            <Globe size={24} color="#2B7192" /> {TITLES[view] || 'Website Management'}
          </h1>
          <div className="muted">
            Manage the public website, hero banner slides, verified database photos &amp; videos, announcements, and enquiries.
          </div>
        </div>
        <div className="row-gap">
          <button type="button" className="btn btn-sm" onClick={() => onNavigate?.('web-preview')}>
            <Eye size={14} /> Preview Site
          </button>
          <button type="button" className="btn btn-sm" onClick={loadAll}>
            <RefreshCw size={14} /> Refresh
          </button>
        </div>
      </div>

      {msg && <div className="alert alert-ok">{msg}</div>}
      {err && <div className="alert alert-error">{err}</div>}

      {view === 'web-dashboard' && (
        <div style={{ display: 'grid', gap: 16 }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 12 }}>
            <Kpi label="Admission Status" value={settings.admission_status || 'Open'} color={settings.admission_status === 'Closed' ? '#B91C1C' : '#54836A'} />
            <Kpi label="Hero Slides" value={banners.length} color="#173B64" />
            <Kpi label="Stored Media" value={mediaLibrary.length} color="#2B7192" />
            <Kpi label="Public Announcements" value={announcements.length} color="#173B64" />
            <Kpi label="Admission Enquiries" value={enquiries.length} color="#B47E1E" />
            <Kpi label="Gallery Photos" value={gallery.length} color="#173B64" />
          </div>
          <div className="card">
            <div className="row-gap" style={{ flexWrap: 'wrap' }}>
              <button type="button" className="btn btn-primary btn-sm" onClick={() => onNavigate?.('web-banners')}>Open Hero Banner Studio</button>
              <button type="button" className="btn btn-sm" onClick={() => onNavigate?.('web-toppers')}>Manage Toppers</button>
              <button type="button" className="btn btn-sm" onClick={() => onNavigate?.('web-gallery')}>School Gallery</button>
              <button type="button" className="btn btn-sm" onClick={() => onNavigate?.('web-enquiries')}>View Enquiries</button>
              <button type="button" className="btn btn-sm" onClick={() => onNavigate?.('web-announcements')}>Post Announcement</button>
              <button type="button" className="btn btn-sm" onClick={() => onNavigate?.('web-preview')}>Preview Public Site</button>
            </div>
          </div>
        </div>
      )}

      {view === 'web-banners' && (
        <div style={{ display: 'grid', gap: 18 }}>
          {!isRoot ? (
            <div className="alert alert-error">
              Only the Root Admin can upload photos/videos or modify hero banner content.
            </div>
          ) : (
            <>
              {/* Global Hero Settings */}
              <div className="card">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, marginBottom: 12 }}>
                  <div>
                    <h3 style={{ margin: 0, color: 'var(--navy)' }}>Global Hero Settings</h3>
                    <div className="muted" style={{ fontSize: 12.5 }}>Control default eyebrow text, slideshow rotation, video playback, and toppers strip visibility.</div>
                  </div>
                  <button type="button" className="btn btn-primary btn-sm" onClick={saveSettings}>
                    <Save size={14} /> Save Hero Settings
                  </button>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12 }}>
                  <label style={{ display: 'grid', gap: 4 }}>
                    <span className="muted" style={{ fontSize: 12 }}>Default Top Line (Eyebrow)</span>
                    <input
                      value={settings.hero_default_eyebrow || ''}
                      placeholder="Maharashtra State Board · Academic Year 2027–28"
                      onChange={(e) => setSettings({ ...settings, hero_default_eyebrow: e.target.value })}
                    />
                  </label>
                  <label style={{ display: 'grid', gap: 4 }}>
                    <span className="muted" style={{ fontSize: 12 }}>Media Frame Bottom Caption</span>
                    <input
                      value={settings.hero_overlay_label || ''}
                      placeholder="Admissions Open for Academic Session"
                      onChange={(e) => setSettings({ ...settings, hero_overlay_label: e.target.value })}
                    />
                  </label>
                  <label style={{ display: 'grid', gap: 4 }}>
                    <span className="muted" style={{ fontSize: 12 }}>Default Slide Duration (seconds)</span>
                    <input
                      type="number"
                      min="3"
                      max="20"
                      value={settings.hero_slide_seconds || '6'}
                      onChange={(e) => setSettings({ ...settings, hero_slide_seconds: e.target.value })}
                    />
                  </label>
                </div>
                <div className="row-gap" style={{ marginTop: 12, flexWrap: 'wrap', gap: 18, fontSize: 13 }}>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={settings.hero_autoplay !== 'false'}
                      onChange={(e) => setSettings({ ...settings, hero_autoplay: e.target.checked ? 'true' : 'false' })}
                    />
                    Auto-rotate slides
                  </label>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={settings.hero_video_muted !== 'false'}
                      onChange={(e) => setSettings({ ...settings, hero_video_muted: e.target.checked ? 'true' : 'false' })}
                    />
                    Mute hero videos by default
                  </label>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={settings.hero_video_loop !== 'false'}
                      onChange={(e) => setSettings({ ...settings, hero_video_loop: e.target.checked ? 'true' : 'false' })}
                    />
                    Loop hero videos
                  </label>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={settings.hero_show_toppers_strip !== 'false'}
                      onChange={(e) => setSettings({ ...settings, hero_show_toppers_strip: e.target.checked ? 'true' : 'false' })}
                    />
                    Show approved toppers strip
                  </label>
                </div>
              </div>

              {/* Add / Edit Slide Form + Upload */}
              <div className="card">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 12 }}>
                  <h3 style={{ margin: 0, color: 'var(--navy)' }}>
                    {bannerForm.id ? `Edit Hero Slide #${bannerForm.id}` : 'Add New Hero Slide (Photo or Video)'}
                  </h3>
                  {bannerForm.id && (
                    <button type="button" className="btn btn-sm" onClick={() => setBannerForm(EMPTY_BANNER)}>
                      Cancel Edit
                    </button>
                  )}
                </div>

                <form onSubmit={saveBanner} style={{ display: 'grid', gap: 14 }}>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12 }}>
                    <label style={{ display: 'grid', gap: 4 }}>
                      <span className="muted" style={{ fontSize: 12 }}>Top Line (optional override)</span>
                      <input
                        placeholder="Leave blank to use default eyebrow"
                        value={bannerForm.eyebrow}
                        onChange={(e) => setBannerForm({ ...bannerForm, eyebrow: e.target.value })}
                      />
                    </label>
                    <label style={{ display: 'grid', gap: 4 }}>
                      <span className="muted" style={{ fontSize: 12 }}>Main Heading Title *</span>
                      <input
                        placeholder="e.g. Admissions Open 2027–28"
                        value={bannerForm.title}
                        onChange={(e) => setBannerForm({ ...bannerForm, title: e.target.value })}
                        required
                      />
                    </label>
                    <label style={{ display: 'grid', gap: 4 }}>
                      <span className="muted" style={{ fontSize: 12 }}>Slide Duration (seconds)</span>
                      <input
                        type="number"
                        min="3"
                        max="20"
                        value={bannerForm.duration_sec}
                        onChange={(e) => setBannerForm({ ...bannerForm, duration_sec: Number(e.target.value) })}
                      />
                    </label>
                  </div>

                  <label style={{ display: 'grid', gap: 4 }}>
                    <span className="muted" style={{ fontSize: 12 }}>Subtitle / Description</span>
                    <textarea
                      rows={2}
                      placeholder="Short welcoming message shown beneath the main heading"
                      value={bannerForm.subtitle}
                      onChange={(e) => setBannerForm({ ...bannerForm, subtitle: e.target.value })}
                    />
                  </label>

                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: 12 }}>
                    <label style={{ display: 'grid', gap: 4 }}>
                      <span className="muted" style={{ fontSize: 12 }}>Primary Button Text</span>
                      <input
                        value={bannerForm.cta_text}
                        onChange={(e) => setBannerForm({ ...bannerForm, cta_text: e.target.value })}
                      />
                    </label>
                    <label style={{ display: 'grid', gap: 4 }}>
                      <span className="muted" style={{ fontSize: 12 }}>Primary Button Link</span>
                      <input
                        placeholder="#admissions"
                        value={bannerForm.cta_url}
                        onChange={(e) => setBannerForm({ ...bannerForm, cta_url: e.target.value })}
                      />
                    </label>
                    <label style={{ display: 'grid', gap: 4 }}>
                      <span className="muted" style={{ fontSize: 12 }}>Secondary Button Text</span>
                      <input
                        placeholder="Explore Campus"
                        value={bannerForm.secondary_cta_text}
                        onChange={(e) => setBannerForm({ ...bannerForm, secondary_cta_text: e.target.value })}
                      />
                    </label>
                    <label style={{ display: 'grid', gap: 4 }}>
                      <span className="muted" style={{ fontSize: 12 }}>Secondary Button Link</span>
                      <input
                        placeholder="#campus"
                        value={bannerForm.secondary_cta_url}
                        onChange={(e) => setBannerForm({ ...bannerForm, secondary_cta_url: e.target.value })}
                      />
                    </label>
                  </div>

                  {/* Verified Database Media Uploader */}
                  <div style={{ padding: 14, borderRadius: 12, background: 'var(--surface-alt)', border: '1px solid var(--border)', display: 'grid', gap: 12 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
                      <div>
                        <div style={{ fontWeight: 700, fontSize: 13.5, color: 'var(--navy)' }}>Hero Photo or Video (Stored Safely in Database)</div>
                        <div className="muted" style={{ fontSize: 12 }}>
                          Photos: JPG, PNG, WebP, GIF (max 5 MB) · Videos: MP4, WebM (max 15 MB) · Verified by file signature before saving.
                        </div>
                      </div>
                      <div className="row-gap">
                        <input
                          ref={bannerFileRef}
                          type="file"
                          accept="image/jpeg,image/png,image/webp,image/gif,video/mp4,video/webm"
                          style={{ display: 'none' }}
                          onChange={handleBannerUpload}
                        />
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          disabled={uploading}
                          onClick={() => bannerFileRef.current?.click()}
                        >
                          <Upload size={14} /> {uploading ? 'Uploading & Verifying…' : 'Upload Photo / Video'}
                        </button>
                      </div>
                    </div>

                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 10 }}>
                      <label style={{ display: 'grid', gap: 4 }}>
                        <span className="muted" style={{ fontSize: 12 }}>Media Type</span>
                        <select
                          value={bannerForm.media_type}
                          onChange={(e) => setBannerForm({ ...bannerForm, media_type: e.target.value })}
                        >
                          <option value="image">Photo (Image)</option>
                          <option value="video">Video (MP4 / WebM)</option>
                        </select>
                      </label>
                      <label style={{ display: 'grid', gap: 4, gridColumn: 'span 2' }}>
                        <span className="muted" style={{ fontSize: 12 }}>Or safe https:// media URL (optional)</span>
                        <input
                          placeholder="Automatically filled when you upload a file"
                          value={bannerForm.image_url}
                          onChange={(e) => setBannerForm({
                            ...bannerForm,
                            image_url: e.target.value,
                            media_file_id: e.target.value.startsWith('/api/website/media/') ? bannerForm.media_file_id : null,
                          })}
                        />
                      </label>
                    </div>

                    {bannerForm.image_url && (
                      <div style={{ display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap' }}>
                        <div style={{ width: 220, height: 124, borderRadius: 10, overflow: 'hidden', border: '1px solid var(--border)', background: '#173B64' }}>
                          {bannerForm.media_type === 'video' ? (
                            <video
                              src={bannerForm.image_url}
                              muted
                              loop
                              autoPlay
                              playsInline
                              style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                            />
                          ) : (
                            <img
                              src={bannerForm.image_url}
                              alt="Hero preview"
                              style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                            />
                          )}
                        </div>
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => setBannerForm({ ...bannerForm, media_file_id: null, image_url: '', media_type: 'image' })}
                        >
                          Clear Media
                        </button>
                      </div>
                    )}
                  </div>

                  <div className="row-gap" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
                    <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, cursor: 'pointer' }}>
                      <input
                        type="checkbox"
                        checked={bannerForm.is_active !== false}
                        onChange={(e) => setBannerForm({ ...bannerForm, is_active: e.target.checked })}
                      />
                      Publish immediately on live website
                    </label>
                    <button type="submit" className="btn btn-primary">
                      {bannerForm.id ? <><Save size={15} /> Save Slide Changes</> : <><Plus size={15} /> Add Hero Slide</>}
                    </button>
                  </div>
                </form>
              </div>

              {/* Slides List with Reorder / Visibility / Edit / Delete */}
              <div className="card">
                <h3 style={{ marginTop: 0, color: 'var(--navy)' }}>Hero Slides ({banners.length})</h3>
                <div style={{ overflowX: 'auto' }}>
                  <table>
                    <thead>
                      <tr><th>Order</th><th>Media</th><th>Heading &amp; Subtitle</th><th>Buttons</th><th>Status</th><th>Actions</th></tr>
                    </thead>
                    <tbody>
                      {banners.map((b, idx) => (
                        <tr key={b.id}>
                          <td className="tabular">
                            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                              <strong>{idx + 1}</strong>
                              <button type="button" className="btn btn-sm" disabled={idx === 0} onClick={() => moveBanner(b.id, 'up')} aria-label="Move slide up" style={{ padding: '3px 6px' }}><ArrowUp size={12} /></button>
                              <button type="button" className="btn btn-sm" disabled={idx === banners.length - 1} onClick={() => moveBanner(b.id, 'down')} aria-label="Move slide down" style={{ padding: '3px 6px' }}><ArrowDown size={12} /></button>
                            </div>
                          </td>
                          <td>
                            <div style={{ width: 92, height: 54, borderRadius: 8, overflow: 'hidden', border: '1px solid var(--border)', background: '#173B64', display: 'grid', placeItems: 'center' }}>
                              {b.image_url ? (
                                b.media_type === 'video' ? (
                                  <video src={b.image_url} muted style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                                ) : (
                                  <img src={b.image_url} alt={b.title} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                                )
                              ) : (
                                <span style={{ color: '#E8B75B', fontSize: 10, fontWeight: 700 }}>Default</span>
                              )}
                            </div>
                            <div className="muted" style={{ fontSize: 11, marginTop: 3, display: 'flex', alignItems: 'center', gap: 4 }}>
                              {b.media_type === 'video' ? <><Film size={11} /> Video</> : <><ImageIcon size={11} /> Photo</>}
                              <span>· {b.duration_sec}s</span>
                            </div>
                          </td>
                          <td>
                            <strong>{b.title}</strong>
                            <div className="muted" style={{ fontSize: 12, maxWidth: 320 }}>{b.subtitle || '—'}</div>
                          </td>
                          <td style={{ fontSize: 12 }}>
                            <div>{b.cta_text} <span className="muted">({b.cta_url})</span></div>
                            {b.secondary_cta_text && <div className="muted">{b.secondary_cta_text} ({b.secondary_cta_url})</div>}
                          </td>
                          <td>
                            <span className={`badge ${b.is_active ? 'badge-green' : 'badge-yellow'}`}>
                              {b.is_active ? 'Visible' : 'Hidden'}
                            </span>
                          </td>
                          <td>
                            <div className="row-gap" style={{ gap: 6 }}>
                              <button
                                type="button"
                                className="btn btn-sm"
                                title="Edit slide"
                                onClick={() => setBannerForm({
                                  id: b.id,
                                  eyebrow: b.eyebrow || '',
                                  title: b.title || '',
                                  subtitle: b.subtitle || '',
                                  cta_text: b.cta_text || 'Apply for Admission',
                                  cta_url: b.cta_url || '#admissions',
                                  secondary_cta_text: b.secondary_cta_text ?? 'Explore Campus',
                                  secondary_cta_url: b.secondary_cta_url || '#campus',
                                  media_type: b.media_type || 'image',
                                  media_file_id: b.media_file_id || null,
                                  image_url: b.image_url || '',
                                  duration_sec: b.duration_sec || 6,
                                  is_active: Boolean(b.is_active),
                                })}
                              >
                                <Pencil size={12} />
                              </button>
                              <button type="button" className="btn btn-sm" title={b.is_active ? 'Hide' : 'Show'} onClick={() => toggleBannerActive(b)}>
                                {b.is_active ? <EyeOff size={12} /> : <Eye size={12} />}
                              </button>
                              <button type="button" className="btn btn-danger btn-sm" title="Delete slide" onClick={() => deleteBanner(b.id)}>
                                <Trash2 size={12} />
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                      {banners.length === 0 && (
                        <tr><td colSpan={6} className="muted">No hero slides yet. Add your first slide above.</td></tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Secure Database Media Library */}
              <div className="card">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 12 }}>
                  <div>
                    <h3 style={{ margin: 0, color: 'var(--navy)' }}>Secure Database Media Library ({mediaLibrary.length})</h3>
                    <div className="muted" style={{ fontSize: 12.5 }}>
                      Total stored: <strong className="tabular">{formatBytes(totalDbMediaBytes)}</strong> · Stored inside SQLite with SHA-256 deduplication and file-signature verification.
                    </div>
                  </div>
                </div>
                {mediaLibrary.length === 0 ? (
                  <div className="muted" style={{ fontSize: 13 }}>Uploaded photos and videos will appear here so you can reuse or manage them anytime.</div>
                ) : (
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))', gap: 12 }}>
                    {mediaLibrary.map((m) => (
                      <div key={m.id} style={{ border: '1px solid var(--border)', borderRadius: 10, overflow: 'hidden', background: '#FFFFFF', display: 'grid' }}>
                        <div style={{ height: 105, background: '#173B64', overflow: 'hidden' }}>
                          {m.media_type === 'video' ? (
                            <video src={m.url} muted style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                          ) : (
                            <img src={m.url} alt={m.original_name} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                          )}
                        </div>
                        <div style={{ padding: 10, display: 'grid', gap: 6 }}>
                          <div style={{ fontSize: 12, fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={m.original_name}>
                            {m.original_name}
                          </div>
                          <div className="muted tabular" style={{ fontSize: 11 }}>
                            {m.media_type.toUpperCase()} · {formatBytes(m.size_bytes)}
                          </div>
                          <div className="row-gap" style={{ gap: 6 }}>
                            <button
                              type="button"
                              className="btn btn-sm"
                              style={{ flex: 1 }}
                              onClick={() => setBannerForm((prev) => ({
                                ...prev,
                                media_type: m.media_type,
                                media_file_id: m.id,
                                image_url: m.url,
                              }))}
                            >
                              Use
                            </button>
                            <button type="button" className="btn btn-danger btn-sm" onClick={() => deleteMedia(m.id)} aria-label="Delete media">
                              <Trash2 size={12} />
                            </button>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      )}

      {['web-info', 'web-contact'].includes(view) && (
        <div className="card">
          <form onSubmit={saveSettings} style={{ display: 'grid', gap: 12, maxWidth: 640 }}>
            <label><span className="muted" style={{ fontSize: 12 }}>School Name</span><input style={{ width: '100%' }} value={settings.school_name || ''} onChange={(e) => setSettings({ ...settings, school_name: e.target.value })} /></label>
            <label><span className="muted" style={{ fontSize: 12 }}>Slogan</span><input style={{ width: '100%' }} value={settings.slogan || ''} onChange={(e) => setSettings({ ...settings, slogan: e.target.value })} /></label>
            <div className="form-row">
              <label><span className="muted" style={{ fontSize: 12 }}>Admission Status</span>
                <select value={settings.admission_status || 'Open'} onChange={(e) => setSettings({ ...settings, admission_status: e.target.value })}>
                  <option value="Open">Open</option><option value="Closed">Closed</option>
                </select>
              </label>
              <label><span className="muted" style={{ fontSize: 12 }}>Academic Year</span><input value={settings.academic_year || ''} onChange={(e) => setSettings({ ...settings, academic_year: e.target.value })} /></label>
            </div>
            {view === 'web-info' ? (
              <>
                <label><span className="muted" style={{ fontSize: 12 }}>About School</span><textarea rows={3} style={{ width: '100%' }} value={settings.about_text || ''} onChange={(e) => setSettings({ ...settings, about_text: e.target.value })} /></label>
                <label><span className="muted" style={{ fontSize: 12 }}>Principal&apos;s Message</span><textarea rows={3} style={{ width: '100%' }} value={settings.principal_message || ''} onChange={(e) => setSettings({ ...settings, principal_message: e.target.value })} /></label>
              </>
            ) : (
              <>
                <label><span className="muted" style={{ fontSize: 12 }}>Address</span><input style={{ width: '100%' }} value={settings.address || ''} onChange={(e) => setSettings({ ...settings, address: e.target.value })} /></label>
                <label><span className="muted" style={{ fontSize: 12 }}>Phone</span><input style={{ width: '100%' }} value={settings.phone || ''} onChange={(e) => setSettings({ ...settings, phone: e.target.value })} /></label>
                <label><span className="muted" style={{ fontSize: 12 }}>Email</span><input style={{ width: '100%' }} value={settings.email || ''} onChange={(e) => setSettings({ ...settings, email: e.target.value })} /></label>
                <label><span className="muted" style={{ fontSize: 12 }}>School Office Timings</span><input style={{ width: '100%' }} placeholder="Mon–Sat · 8:00 AM – 2:30 PM" value={settings.office_timings || ''} onChange={(e) => setSettings({ ...settings, office_timings: e.target.value })} /></label>
                <label><span className="muted" style={{ fontSize: 12 }}>SEO Title</span><input style={{ width: '100%' }} value={settings.seo_title || ''} onChange={(e) => setSettings({ ...settings, seo_title: e.target.value })} /></label>
              </>
            )}
            <button className="btn btn-primary btn-sm" style={{ width: 'fit-content' }}>Save &amp; Update Live Site</button>
          </form>
        </div>
      )}

      {view === 'web-announcements' && (
        <div style={{ display: 'grid', gap: 16 }}>
          <div className="card">
            <h3 style={{ marginTop: 0 }}>Post Public Announcement</h3>
            <form onSubmit={addAnnouncement} className="form-row">
              <input placeholder="Announcement Title *" value={annForm.title} onChange={(e) => setAnnForm({ ...annForm, title: e.target.value })} required />
              <input placeholder="Details" value={annForm.body} onChange={(e) => setAnnForm({ ...annForm, body: e.target.value })} />
              <select value={annForm.category} onChange={(e) => setAnnForm({ ...annForm, category: e.target.value })}>
                <option>Admissions</option><option>Events</option><option>Holidays</option><option>Examinations</option><option>Activities</option>
              </select>
              <button className="btn btn-primary btn-sm"><Plus size={13} /> Publish</button>
            </form>
          </div>
          <div className="card">
            <table><thead><tr><th>Title</th><th>Category</th><th>Details</th><th>Action</th></tr></thead>
              <tbody>{announcements.map((a) => (
                <tr key={a.id}><td><strong>{a.title}</strong></td><td>{a.category}</td><td>{a.body}</td>
                  <td><button type="button" className="btn btn-danger btn-sm" onClick={async () => { await api(`/api/website/announcements/${a.id}`, { method: 'DELETE' }); loadAll() }}><Trash2 size={12} /></button></td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        </div>
      )}

      {view === 'web-gallery' && (
        <div style={{ display: 'grid', gap: 16 }}>
          <div className="card" style={{ display: 'grid', gap: 12 }}>
            <h3 style={{ margin: 0 }}>Add Gallery Photo (Secure Database Upload or URL)</h3>
            <form onSubmit={addGallery} className="form-row">
              <input placeholder="Photo Title *" value={galForm.title} onChange={(e) => setGalForm({ ...galForm, title: e.target.value })} required />
              <input placeholder="Album (e.g. Sports Day)" value={galForm.album} onChange={(e) => setGalForm({ ...galForm, album: e.target.value })} />
              <input placeholder="Image URL (or upload)" value={galForm.image_url} onChange={(e) => setGalForm({ ...galForm, image_url: e.target.value, media_file_id: null })} />
              {isRoot && (
                <>
                  <input ref={galleryFileRef} type="file" accept="image/jpeg,image/png,image/webp,image/gif" style={{ display: 'none' }} onChange={handleGalleryUpload} />
                  <button type="button" className="btn btn-sm" disabled={galUploading} onClick={() => galleryFileRef.current?.click()}>
                    <Upload size={13} /> {galUploading ? 'Uploading…' : 'Upload Photo'}
                  </button>
                </>
              )}
              <button className="btn btn-primary btn-sm"><Plus size={13} /> Add Photo</button>
            </form>
          </div>
          <div className="card">
            <table><thead><tr><th>Preview</th><th>Title</th><th>Album</th><th>Action</th></tr></thead>
              <tbody>{gallery.map((g) => (
                <tr key={g.id}>
                  <td>
                    {g.image_url ? (
                      <img src={g.image_url} alt={g.title} style={{ width: 64, height: 42, objectFit: 'cover', borderRadius: 6 }} />
                    ) : '—'}
                  </td>
                  <td><strong>{g.title}</strong></td>
                  <td>{g.album}</td>
                  <td><button type="button" className="btn btn-danger btn-sm" onClick={async () => { await api(`/api/website/gallery/${g.id}`, { method: 'DELETE' }); loadAll() }}><Trash2 size={12} /></button></td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        </div>
      )}

      {view === 'web-enquiries' && (
        <div className="card">
          <h3 style={{ marginTop: 0 }}>Public Admission Enquiries ({enquiries.length})</h3>
          <table>
            <thead><tr><th>Ref No</th><th>Student / Std</th><th>Parent / Phone</th><th>Message</th><th>Status</th><th>Action</th></tr></thead>
            <tbody>
              {enquiries.map((e) => (
                <tr key={e.id}>
                  <td><strong>{e.ref_no}</strong></td>
                  <td><strong>{e.student_name}</strong><div className="muted" style={{ fontSize: 11 }}>{e.standard_label}</div></td>
                  <td style={{ fontSize: 12 }}>{e.parent_name}<div className="muted">{e.phone}</div></td>
                  <td style={{ fontSize: 12 }}>{e.message || '—'}</td>
                  <td>
                    <select value={e.status} onChange={(ev) => updateEnquiryStatus(e.id, ev.target.value)}>
                      <option>New</option><option>Contacted</option><option>Interested</option>
                      <option>Application Submitted</option><option>Approved</option><option>Rejected</option>
                    </select>
                  </td>
                  <td>
                    <button
                      type="button"
                      className="btn btn-danger btn-sm"
                      onClick={async () => { await api(`/api/website/enquiries/${e.id}`, { method: 'DELETE' }); loadAll() }}
                    >
                      <Trash2 size={12} />
                    </button>
                  </td>
                </tr>
              ))}
              {enquiries.length === 0 && <tr><td colSpan={6} className="muted">No admission enquiries received yet.</td></tr>}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

function Kpi({ label, value, color = '#173B64' }) {
  return (
    <div className="card" style={{ textAlign: 'center' }}>
      <div className="tabular" style={{ fontSize: 24, fontWeight: 800, color, fontFamily: 'var(--font-display)' }}>{value}</div>
      <div className="muted" style={{ fontSize: 12 }}>{label}</div>
    </div>
  )
}
