import React, { useEffect, useRef, useState } from 'react'
import gsap from 'gsap'
import {
  ArrowRight,
  Building2,
  Calendar,
  Clock,
  LogIn,
  Mail,
  MapPin,
  Phone,
  Search,
  Trophy,
  Volume2,
  VolumeX,
} from 'lucide-react'
import { RevealBlock, SafeImage, TiltCard, playUiTone } from '../components/DesignSystem.jsx'

const CAMPUS_HERO = '/assets/images/school_campus_hero_1798536048770.jpg'
const CAMPUS_LIBRARY = '/assets/images/school_library_study_1798536050549.jpg'
const CAMPUS_LAB = '/assets/images/school_science_lab_1798536050838.jpg'
const CAMPUS_SPORTS = '/assets/images/school_sports_campus_1798536050982.jpg'
const CAMPUS_CLASSROOM = '/assets/images/school_classroom_learning_1798536051021.jpg'

const CAMPUS_ZONES = [
  {
    id: 'academic',
    name: 'Academic Courtyard',
    summary: 'Sunlit classrooms for Standards 1–12 across Marathi, English, and Semi-English mediums.',
    detail: 'Structured daily timetable, small-group reading corners, and digital attendance boards.',
    image: CAMPUS_CLASSROOM,
    coords: { x: 24, y: 26, w: 172, h: 72 },
  },
  {
    id: 'library',
    name: 'Central Library',
    summary: 'Quiet reading hall stocked with curriculum references, storybooks, and encyclopedias.',
    detail: 'Dedicated reading periods encourage curiosity from primary grades onward.',
    image: CAMPUS_LIBRARY,
    coords: { x: 214, y: 26, w: 146, h: 72 },
  },
  {
    id: 'lab',
    name: 'Science & Maths Lab',
    summary: 'Hands-on experiments, microscopes, abacus stations, and guided concept demonstrations.',
    detail: 'Practical sessions complement classroom lessons in Physics, Chemistry, Biology, and Maths.',
    image: CAMPUS_LAB,
    coords: { x: 24, y: 118, w: 146, h: 74 },
  },
  {
    id: 'sports',
    name: 'Sports Ground & Pavilion',
    summary: 'Outdoor athletic field, running track, morning assembly lawn, and annual sports pavilion.',
    detail: 'Regular physical education builds teamwork, discipline, and balanced student wellbeing.',
    image: CAMPUS_SPORTS,
    coords: { x: 188, y: 118, w: 172, h: 74 },
  },
]

const ADMISSION_STEPS = [
  {
    num: '01',
    title: 'Submit Online Enquiry',
    desc: 'Complete the short enquiry form below to receive an instant tracking reference number.',
  },
  {
    num: '02',
    title: 'School Office Counseling',
    desc: 'Our admissions desk contacts you to discuss medium, standard placement, and campus timing.',
  },
  {
    num: '03',
    title: 'Document Verification',
    desc: 'Bring birth certificate, previous school report, and address verification to the office.',
  },
  {
    num: '04',
    title: 'Enrollment & Parent Access',
    desc: 'Receive class division allocation and your single family login for attendance and updates.',
  },
]

function safeImgUrl(raw) {
  const value = String(raw || '').trim()
  if (!value) return ''
  if (value.startsWith('/') && !value.startsWith('//')) return value
  try {
    const parsed = new URL(value)
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.href : ''
  } catch {
    return ''
  }
}

export default function PublicWebsite({ onOpenLogin, previewMode = false }) {
  const [data, setData] = useState({ settings: {}, banners: [], announcements: [], gallery: [], upcoming_events: [] })
  const [publicToppers, setPublicToppers] = useState({ enabled: false, banner_enabled: false, banner_toppers: [], toppers: [] })
  const [bannerIdx, setBannerIdx] = useState(0)
  const [videoMuted, setVideoMuted] = useState(true)
  const [activeZoneId, setActiveZoneId] = useState('academic')
  const [enq, setEnq] = useState({ student_name: '', parent_name: '', phone: '', email: '', standard_label: 'Standard 1', message: '', website_url: '' })
  const [enqDone, setEnqDone] = useState('')
  const [enqErr, setEnqErr] = useState('')
  const [trackRef, setTrackRef] = useState('')
  const [trackResult, setTrackResult] = useState(null)
  const [trackErr, setTrackErr] = useState('')
  const heroRef = useRef(null)

  useEffect(() => {
    fetch('/api/website/public')
      .then((r) => r.json())
      .then((d) => {
        setData(d)
        setVideoMuted(d?.settings?.hero_video_muted !== 'false')
      })
      .catch(() => {})
    fetch('/api/toppers/public')
      .then((r) => r.json())
      .then(setPublicToppers)
      .catch(() => {})
  }, [])

  useEffect(() => {
    const banners = data.banners || []
    if (banners.length <= 1) return undefined
    if (data.settings?.hero_autoplay === 'false') return undefined
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return undefined
    const current = banners[bannerIdx % banners.length]
    const defaultSec = Number(data.settings?.hero_slide_seconds || 6)
    const sec = Math.min(20, Math.max(3, Number(current?.duration_sec || defaultSec || 6)))
    const t = setTimeout(() => setBannerIdx((i) => (i + 1) % banners.length), sec * 1000)
    return () => clearTimeout(t)
  }, [data.banners, bannerIdx, data.settings?.hero_autoplay, data.settings?.hero_slide_seconds])

  useEffect(() => {
    if (!heroRef.current) return undefined
    const prefersReduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    if (prefersReduced) return undefined
    const ctx = gsap.context(() => {
      gsap.from('.hero-anim', {
        y: 22,
        opacity: 0,
        duration: 0.72,
        stagger: 0.08,
        ease: 'power3.out',
        clearProps: 'transform,opacity',
      })
    }, heroRef)
    return () => ctx.revert()
  }, [])

  async function submitEnquiry(e) {
    e.preventDefault()
    setEnqDone('')
    setEnqErr('')
    try {
      const r = await fetch('/api/website/enquiry', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(enq),
      })
      const d = await r.json()
      if (!r.ok) throw new Error(d.error || 'Could not submit enquiry.')
      playUiTone('success')
      setEnqDone(d.message)
      if (d.ref_no) setTrackRef(d.ref_no)
      setEnq({ student_name: '', parent_name: '', phone: '', email: '', standard_label: 'Standard 1', message: '', website_url: '' })
    } catch (err) {
      setEnqErr(err.message)
    }
  }

  async function lookupEnquiry(e) {
    e.preventDefault()
    setTrackErr('')
    setTrackResult(null)
    const ref = trackRef.trim().toUpperCase()
    if (!ref) {
      setTrackErr('Enter your enquiry reference number (e.g. ENQ-2026-1234).')
      return
    }
    try {
      const r = await fetch(`/api/website/enquiry/${encodeURIComponent(ref)}`)
      const d = await r.json()
      if (!r.ok) throw new Error(d.error || 'Reference not found.')
      setTrackResult(d.enquiry)
    } catch (err) {
      setTrackErr(err.message)
    }
  }

  const s = data.settings || {}
  const schoolName = s.school_name || 'School ERP'
  const safeBannerIdx = (data.banners || []).length > 0 ? bannerIdx % data.banners.length : 0
  const activeBanner = (data.banners || [])[safeBannerIdx] || {
    eyebrow: s.hero_default_eyebrow || `${s.board || 'Maharashtra State Board'} · Academic Year ${s.academic_year || '2027–28'}`,
    title: s.tagline || 'Structured learning rooted in curiosity and discipline',
    subtitle: 'Standards 1–12 across Marathi, English, and Semi-English mediums with connected parent, teacher, and student portals.',
    cta_text: 'Enquire for Admission',
    cta_url: '#admissions',
    secondary_cta_text: 'Explore Campus',
    secondary_cta_url: '#campus',
    media_type: 'image',
    image_url: CAMPUS_HERO,
  }
  const heroMediaUrl = safeImgUrl(activeBanner.image_url) || CAMPUS_HERO
  const isHeroVideo = activeBanner.media_type === 'video' && Boolean(safeImgUrl(activeBanner.image_url))
  const heroEyebrow = activeBanner.eyebrow || s.hero_default_eyebrow || `${s.board || 'Maharashtra State Board'} · Academic Year ${s.academic_year || '2027–28'}`
  const primaryHref = safeImgUrl(activeBanner.cta_url) || (String(activeBanner.cta_url || '').startsWith('#') ? activeBanner.cta_url : '#admissions')
  const secondaryHref = safeImgUrl(activeBanner.secondary_cta_url) || (String(activeBanner.secondary_cta_url || '').startsWith('#') ? activeBanner.secondary_cta_url : '#campus')
  const admissionsOpen = s.admissions_open !== 'false' && s.admission_status !== 'Closed'
  const showHeroToppers = s.hero_show_toppers_strip !== 'false' && publicToppers.enabled && publicToppers.banner_enabled && (publicToppers.banner_toppers || []).length > 0
  const activeZone = CAMPUS_ZONES.find((z) => z.id === activeZoneId) || CAMPUS_ZONES[0]
  const galleryItems = (data.gallery || []).length > 0
    ? data.gallery
    : [
        { id: 'f1', title: 'Central Reading Library', album: 'Campus', image_url: CAMPUS_LIBRARY },
        { id: 'f2', title: 'Science & Discovery Lab', album: 'Academics', image_url: CAMPUS_LAB },
        { id: 'f3', title: 'Sports Ground & Pavilion', album: 'Athletics', image_url: CAMPUS_SPORTS },
        { id: 'f4', title: 'Primary Classroom', album: 'Learning', image_url: CAMPUS_CLASSROOM },
      ]

  return (
    <div style={{ minHeight: '100vh', background: 'var(--bg)', color: 'var(--text)' }}>
      {/* Clean 3-Zone Top Bar Contract */}
      <header className="pub-header">
        <div className="pub-header-inner">
          <a href="#top" className="pub-wordmark">{schoolName}</a>

          <nav className="pub-nav" aria-label="Primary">
            <a href="#about">About</a>
            <a href="#campus">Campus</a>
            <a href="#events">Calendar</a>
            <a href="#admissions">Admissions</a>
            <a href="#contact">Contact</a>
          </nav>

          <button
            type="button"
            onClick={onOpenLogin}
            className="btn btn-primary btn-sm"
          >
            <LogIn size={15} /> {previewMode ? 'Back to Portal' : 'Portal Sign In'}
          </button>
        </div>
      </header>

      {/* Architectural Hero Split */}
      <section id="top" className="pub-hero" ref={heroRef}>
        <div className="pub-hero-inner">
          <div style={{ display: 'flex', flexDirection: 'column', justifyContent: 'center', gap: 18 }}>
            <div
              className="hero-anim"
              style={{ fontSize: 13, fontWeight: 600, color: '#E8B75B', letterSpacing: '0.02em' }}
            >
              {heroEyebrow}
            </div>

            <h1 className="pub-hero-title hero-anim">{activeBanner.title}</h1>

            <p
              className="hero-anim"
              style={{
                margin: 0,
                maxWidth: '58ch',
                fontSize: 16,
                lineHeight: 1.65,
                color: 'rgba(255, 255, 255, 0.84)',
              }}
            >
              {activeBanner.subtitle}
            </p>

            <div className="hero-anim row-gap" style={{ marginTop: 4 }}>
              <a
                href={primaryHref}
                className="btn btn-gold"
                style={{ textDecoration: 'none' }}
              >
                {activeBanner.cta_text || 'Enquire for Admission'} <ArrowRight size={16} />
              </a>
              {activeBanner.secondary_cta_text && (
                <a
                  href={secondaryHref}
                  className="btn"
                  style={{
                    background: 'rgba(255,255,255,0.08)',
                    borderColor: 'rgba(255,255,255,0.28)',
                    color: '#FFFFFF',
                    textDecoration: 'none',
                  }}
                >
                  {activeBanner.secondary_cta_text}
                </a>
              )}
            </div>

            {showHeroToppers && (
              <div
                className="hero-anim"
                style={{
                  marginTop: 10,
                  paddingTop: 16,
                  borderTop: '1px solid rgba(255,255,255,0.16)',
                  display: 'grid',
                  gap: 10,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: '#E8B75B', fontWeight: 700, fontSize: 12.5, letterSpacing: '0.03em', textTransform: 'uppercase' }}>
                    <Trophy size={14} /> School Toppers &amp; Achievers
                  </span>
                  <a href="#achievers" style={{ color: 'rgba(255,255,255,0.8)', fontSize: 12, textDecoration: 'underline', textUnderlineOffset: 3 }}>
                    View all details
                  </a>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 10 }}>
                  {publicToppers.banner_toppers.map((t) => {
                    const photo = safeImgUrl(t.photo_url)
                    const metaParts = [t.class_label, t.category, t.subject_name, t.exam_name, t.academic_year].filter(Boolean)
                    return (
                      <div
                        key={t.id}
                        style={{
                          display: 'flex',
                          alignItems: 'flex-start',
                          gap: 11,
                          padding: '11px 13px',
                          borderRadius: 12,
                          background: 'rgba(255,255,255,0.08)',
                          border: '1px solid rgba(255,255,255,0.16)',
                        }}
                      >
                        {photo ? (
                          <SafeImage
                            src={photo}
                            alt={t.student_name}
                            fallbackTitle={t.student_name}
                            style={{ width: 42, height: 42, borderRadius: '50%', objectFit: 'cover', flexShrink: 0, border: '1.5px solid #E8B75B' }}
                          />
                        ) : (
                          <div
                            style={{
                              width: 40,
                              height: 40,
                              borderRadius: 10,
                              background: 'rgba(232,183,91,0.18)',
                              border: '1px solid rgba(232,183,91,0.45)',
                              color: '#E8B75B',
                              fontWeight: 800,
                              fontSize: 13.5,
                              display: 'grid',
                              placeItems: 'center',
                              flexShrink: 0,
                            }}
                          >
                            #{t.rank_no}
                          </div>
                        )}
                        <div style={{ minWidth: 0, flex: 1 }}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 8 }}>
                            <strong style={{ color: '#FFFFFF', fontSize: 14, lineHeight: 1.25 }}>
                              {photo ? `#${t.rank_no} ` : ''}{t.student_name}
                            </strong>
                            {t.percentage !== null && t.percentage !== undefined && (
                              <span className="tabular" style={{ color: '#E8B75B', fontWeight: 800, fontSize: 13.5, whiteSpace: 'nowrap' }}>
                                {t.percentage}%
                              </span>
                            )}
                          </div>
                          {metaParts.length > 0 && (
                            <div style={{ color: 'rgba(255,255,255,0.78)', fontSize: 11.5, marginTop: 2, lineHeight: 1.35 }}>
                              {metaParts.join(' · ')}
                            </div>
                          )}
                          {t.description && (
                            <div style={{ color: 'rgba(255,255,255,0.9)', fontSize: 12, marginTop: 4, lineHeight: 1.35 }}>
                              {t.description}
                            </div>
                          )}
                        </div>
                      </div>
                    )
                  })}
                </div>
              </div>
            )}

            {(data.banners || []).length > 1 && (
              <div className="hero-anim" style={{ display: 'flex', gap: 8, marginTop: 4 }}>
                {data.banners.map((b, i) => (
                  <button
                    key={b.id || i}
                    type="button"
                    aria-label={`Show banner ${i + 1}`}
                    onClick={() => setBannerIdx(i)}
                    style={{
                      width: i === bannerIdx ? 28 : 10,
                      height: 8,
                      borderRadius: 999,
                      border: 0,
                      background: i === bannerIdx ? '#E8B75B' : 'rgba(255,255,255,0.34)',
                      cursor: 'pointer',
                      transition: 'width 0.2s ease, background 0.2s ease',
                    }}
                  />
                ))}
              </div>
            )}
          </div>

          <div className="pub-media-frame hero-anim">
            {isHeroVideo ? (
              <video
                key={heroMediaUrl}
                src={heroMediaUrl}
                autoPlay
                muted={videoMuted}
                loop={s.hero_video_loop !== 'false'}
                playsInline
                preload="metadata"
                aria-label={activeBanner.title}
                style={{ width: '100%', height: '100%', minHeight: 330, maxHeight: 440, objectFit: 'cover', display: 'block' }}
              />
            ) : (
              <SafeImage
                src={heroMediaUrl}
                alt={activeBanner.title}
                fallbackTitle={schoolName}
                style={{ width: '100%', height: '100%', minHeight: 330, objectFit: 'cover' }}
              />
            )}
            <div
              aria-hidden="true"
              style={{
                position: 'absolute',
                inset: 0,
                background: 'linear-gradient(180deg, transparent 58%, rgba(16,43,74,0.68) 100%)',
                pointerEvents: 'none',
              }}
            />
            {isHeroVideo && (
              <button
                type="button"
                aria-label={videoMuted ? 'Unmute hero video' : 'Mute hero video'}
                onClick={() => setVideoMuted((v) => !v)}
                style={{
                  position: 'absolute',
                  top: 14,
                  right: 14,
                  width: 36,
                  height: 36,
                  borderRadius: '50%',
                  border: '1px solid rgba(255,255,255,0.3)',
                  background: 'rgba(16,43,74,0.68)',
                  color: '#FFFFFF',
                  display: 'grid',
                  placeItems: 'center',
                  cursor: 'pointer',
                }}
              >
                {videoMuted ? <VolumeX size={16} /> : <Volume2 size={16} />}
              </button>
            )}
            <div
              style={{
                position: 'absolute',
                left: 18,
                right: 18,
                bottom: 16,
                color: '#FFFFFF',
                fontSize: 13,
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: 12,
                flexWrap: 'wrap',
              }}
            >
              <span style={{ fontWeight: 600 }}>
                {s.hero_overlay_label || (admissionsOpen ? 'Admissions Open for Academic Session' : 'Admissions Desk Inquiry')}
              </span>
              <span style={{ opacity: 0.86 }}>{s.office_timings || 'Mon–Sat · 8:00 AM – 2:30 PM'}</span>
            </div>
          </div>
        </div>
      </section>

      {/* About, Vision & Principal's Message (Warm Cream Rhythm Section) */}
      <div style={{ background: 'var(--cream)', borderBottom: '1px solid var(--border)' }}>
        <section id="about" className="pub-section">
          <RevealBlock>
            <div className="pub-bento" style={{ alignItems: 'stretch' }}>
              <div className="card pub-span-7" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                <div className="meta-line">01 · About Our School</div>
                <h2 style={{ margin: 0, fontSize: '1.65rem', color: 'var(--navy)' }}>
                  Balanced academics grounded in curiosity and character
                </h2>
                <p className="muted" style={{ margin: 0, fontSize: 15, lineHeight: 1.7, maxWidth: '64ch' }}>
                  {s.about_text || 'We follow a structured Maharashtra State Board curriculum designed to build strong foundational literacy, numeracy, scientific reasoning, and everyday values across Standards 1 to 12.'}
                </p>
                <div
                  style={{
                    marginTop: 'auto',
                    paddingTop: 14,
                    borderTop: '1px solid var(--border)',
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
                    gap: 14,
                  }}
                >
                  <div>
                    <div style={{ fontWeight: 700, fontSize: 13.5, color: 'var(--navy)' }}>Vision</div>
                    <div className="muted" style={{ fontSize: 13 }}>Confident learners prepared for higher study and civic responsibility.</div>
                  </div>
                  <div>
                    <div style={{ fontWeight: 700, fontSize: 13.5, color: 'var(--navy)' }}>Methodology</div>
                    <div className="muted" style={{ fontSize: 13 }}>Concept clarity, guided practice, and transparent family progress updates.</div>
                  </div>
                </div>
              </div>

              <div className="card pub-span-5" style={{ display: 'flex', flexDirection: 'column', gap: 12, background: '#FFFFFF' }}>
                <div className="meta-line">Principal&apos;s Message</div>
                <p style={{ margin: 0, fontSize: 15, lineHeight: 1.72, color: 'var(--text)' }}>
                  &ldquo;{s.principal_message || 'Every child learns best when encouraged at their own pace with clear guidance from teachers and steady support from home. Our connected portal helps families stay close to daily learning.'}&rdquo;
                </p>
                <div style={{ marginTop: 'auto', paddingTop: 12, borderTop: '1px solid var(--border)', fontSize: 13 }}>
                  <strong style={{ color: 'var(--navy)' }}>Office of the Principal</strong>
                  <div className="muted">{schoolName}</div>
                </div>
              </div>
            </div>
          </RevealBlock>
        </section>
      </div>

      {/* Campus Infrastructure Bento Grid */}
      <section id="campus" className="pub-section">
        <div className="pub-section-head">
          <div>
            <div className="meta-line" style={{ marginBottom: 6 }}>02 · Campus &amp; Facilities</div>
            <h2>Spaces built for focused study and active learning</h2>
          </div>
          <div className="muted">Click any campus block on the map below to inspect details.</div>
        </div>

        <RevealBlock>
          <div className="pub-bento" style={{ marginBottom: 22 }}>
            <TiltCard className="card pub-span-7" style={{ padding: 0, overflow: 'hidden' }}>
              <div style={{ height: 240, overflow: 'hidden' }}>
                <SafeImage
                  src={CAMPUS_LIBRARY}
                  alt="Central school library with wooden reading tables and bookshelves"
                  fallbackTitle="Central Library"
                  style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                />
              </div>
              <div style={{ padding: 20 }}>
                <h3 style={{ margin: '0 0 6px', fontSize: 18, color: 'var(--navy)' }}>Central Reading Library</h3>
                <p className="muted" style={{ margin: 0 }}>
                  Sunlit reading hall supporting Marathi, English, and Hindi literature alongside subject references.
                </p>
              </div>
            </TiltCard>

            <TiltCard className="card pub-span-5" style={{ padding: 0, overflow: 'hidden' }}>
              <div style={{ height: 240, overflow: 'hidden' }}>
                <SafeImage
                  src={CAMPUS_LAB}
                  alt="Modern school science laboratory with microscopes and wooden workbenches"
                  fallbackTitle="Science Laboratory"
                  style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                />
              </div>
              <div style={{ padding: 20 }}>
                <h3 style={{ margin: '0 0 6px', fontSize: 18, color: 'var(--navy)' }}>Science &amp; Maths Lab</h3>
                <p className="muted" style={{ margin: 0 }}>
                  Guided experiments, microscopes, abacus drills, and hands-on concept stations.
                </p>
              </div>
            </TiltCard>
          </div>
        </RevealBlock>

        {/* Interactive SVG Campus Map */}
        <RevealBlock delay={0.08}>
          <div className="card" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(290px, 1fr))', gap: 24, alignItems: 'center' }}>
            <div>
              <div style={{ fontWeight: 700, fontSize: 14, color: 'var(--navy)', marginBottom: 10, display: 'flex', alignItems: 'center', gap: 8 }}>
                <Building2 size={17} color="#2B7192" /> Interactive Campus Plan
              </div>
              <svg
                viewBox="0 0 384 216"
                role="img"
                aria-label="Interactive school campus map"
                style={{ width: '100%', height: 'auto', borderRadius: 12, background: '#F4F1E9', border: '1px solid var(--border)' }}
              >
                {/* Courtyard walkways */}
                <rect x="0" y="102" width="384" height="12" fill="#E5E0D5" />
                <rect x="176" y="16" width="12" height="184" fill="#E5E0D5" />
                <circle cx="182" cy="108" r="14" fill="#54836A" opacity="0.28" />
                <circle cx="182" cy="108" r="6" fill="#54836A" />
                {CAMPUS_ZONES.map((z) => {
                  const selected = z.id === activeZoneId
                  return (
                    <g
                      key={z.id}
                      onClick={() => { setActiveZoneId(z.id); playUiTone('tap') }}
                      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setActiveZoneId(z.id) } }}
                      tabIndex={0}
                      role="button"
                      aria-label={`Select ${z.name}`}
                      style={{ cursor: 'pointer' }}
                    >
                      <rect
                        x={z.coords.x}
                        y={z.coords.y}
                        width={z.coords.w}
                        height={z.coords.h}
                        rx="10"
                        fill={selected ? '#173B64' : '#FFFFFF'}
                        stroke={selected ? '#E8B75B' : '#CBD5E1'}
                        strokeWidth={selected ? 2.5 : 1.5}
                      />
                      <text
                        x={z.coords.x + z.coords.w / 2}
                        y={z.coords.y + z.coords.h / 2 + 4}
                        textAnchor="middle"
                        fill={selected ? '#FFFFFF' : '#173B64'}
                        fontSize="12"
                        fontWeight="700"
                        fontFamily="Plus Jakarta Sans, sans-serif"
                      >
                        {z.name}
                      </text>
                    </g>
                  )
                })}
              </svg>
            </div>

            <div style={{ display: 'grid', gap: 12 }}>
              <div style={{ borderRadius: 12, overflow: 'hidden', height: 170, border: '1px solid var(--border)' }}>
                <SafeImage src={activeZone.image} alt={activeZone.name} fallbackTitle={activeZone.name} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
              </div>
              <h3 style={{ margin: 0, fontSize: 19, color: 'var(--navy)' }}>{activeZone.name}</h3>
              <p style={{ margin: 0, fontSize: 14.5, lineHeight: 1.6 }}>{activeZone.summary}</p>
              <div className="muted" style={{ fontSize: 13 }}>{activeZone.detail}</div>
            </div>
          </div>
        </RevealBlock>
      </section>

      {/* Announcements, Upcoming Events & Verified School Achievers */}
      <div style={{ background: 'var(--cream)', borderTop: '1px solid var(--border)', borderBottom: '1px solid var(--border)' }}>
        <section id="events" className="pub-section" style={{ display: 'grid', gap: 40 }}>
          <RevealBlock>
            <div className="pub-bento">
              <div className="pub-span-6">
                <div className="pub-section-head" style={{ marginBottom: 14 }}>
                  <h2 style={{ fontSize: '1.4rem' }}>Latest Announcements</h2>
                </div>
                <div style={{ display: 'grid', gap: 12 }}>
                  {(data.announcements || []).length === 0 ? (
                    <div className="card muted">Official school notices will appear here once published by administration.</div>
                  ) : (
                    data.announcements.slice(0, 5).map((a) => (
                      <div key={a.id} className="card" style={{ padding: '16px 18px' }}>
                        <div className="meta-line" style={{ marginBottom: 6 }}>
                          <span>{a.category}</span>
                          {a.created_at && <><span aria-hidden="true">·</span><span>{String(a.created_at).slice(0, 10)}</span></>}
                        </div>
                        <div style={{ fontWeight: 700, fontSize: 15, color: 'var(--navy)', marginBottom: 4 }}>{a.title}</div>
                        <div className="muted" style={{ fontSize: 13.5 }}>{a.body}</div>
                      </div>
                    ))
                  )}
                </div>
              </div>

              <div className="pub-span-6">
                <div className="pub-section-head" style={{ marginBottom: 14 }}>
                  <h2 style={{ fontSize: '1.4rem' }}>Upcoming Calendar</h2>
                </div>
                <div style={{ display: 'grid', gap: 12 }}>
                  {(data.upcoming_events || []).length === 0 ? (
                    <div className="card muted">Upcoming holidays, exams, and celebrations sync automatically from the School Calendar.</div>
                  ) : (
                    data.upcoming_events.map((ev) => (
                      <div key={ev.id} className="card" style={{ padding: '16px 18px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
                        <div>
                          <div className="meta-line" style={{ marginBottom: 4 }}>
                            <Calendar size={13} color="#2B7192" />
                            <span>{ev.event_type}</span>
                          </div>
                          <div style={{ fontWeight: 700, fontSize: 15, color: 'var(--navy)' }}>{ev.title}</div>
                          {ev.description && <div className="muted" style={{ fontSize: 13 }}>{ev.description}</div>}
                        </div>
                        <div className="mono-num" style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--blue)', whiteSpace: 'nowrap' }}>
                          {ev.event_date}
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          </RevealBlock>

          {publicToppers.enabled && (publicToppers.toppers || []).length > 0 && (
            <RevealBlock>
              <div id="achievers" style={{ scrollMarginTop: 84 }}>
                <div className="pub-section-head" style={{ marginBottom: 16 }}>
                  <div>
                    <div className="meta-line" style={{ marginBottom: 4 }}>Verified Excellence</div>
                    <h2>Our School Achievers</h2>
                  </div>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 16 }}>
                  {publicToppers.toppers.map((t) => {
                    const contextMeta = [t.exam_name, t.subject_name, t.academic_year].filter(Boolean).join(' · ')
                    return (
                      <div key={t.id} className="card" style={{ textAlign: 'center' }}>
                        {safeImgUrl(t.photo_url) && (
                          <SafeImage
                            src={safeImgUrl(t.photo_url)}
                            alt={t.student_name}
                            fallbackTitle={t.student_name}
                            style={{ width: 72, height: 72, borderRadius: '50%', objectFit: 'cover', margin: '0 auto 10px' }}
                          />
                        )}
                        <div className="meta-line" style={{ justifyContent: 'center', marginBottom: 6 }}>
                          <span>Rank #{t.rank_no}</span>
                          <span aria-hidden="true">·</span>
                          <span>{t.category}</span>
                        </div>
                        <div style={{ fontWeight: 800, fontSize: 16, color: 'var(--navy)' }}>{t.student_name}</div>
                        {t.class_label && <div className="muted" style={{ fontSize: 12.5 }}>{t.class_label}</div>}
                        {contextMeta && <div className="muted" style={{ fontSize: 11.5, marginTop: 2 }}>{contextMeta}</div>}
                        {t.percentage !== null && t.percentage !== undefined && (
                          <div className="tabular" style={{ fontWeight: 800, color: 'var(--sage)', marginTop: 6, fontSize: 17 }}>
                            {t.percentage}%
                          </div>
                        )}
                        {t.description && <div className="muted" style={{ fontSize: 12.5, marginTop: 6 }}>{t.description}</div>}
                      </div>
                    )
                  })}
                </div>
              </div>
            </RevealBlock>
          )}
        </section>
      </div>

      {/* Photo Gallery */}
      <section className="pub-section">
        <div className="pub-section-head">
          <div>
            <div className="meta-line" style={{ marginBottom: 6 }}>03 · Gallery</div>
            <h2>Life around campus</h2>
          </div>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 16 }}>
          {galleryItems.map((g) => (
            <div key={g.id} className="card card-interactive" style={{ padding: 0, overflow: 'hidden' }}>
              <div style={{ height: 170, overflow: 'hidden' }}>
                <SafeImage
                  src={safeImgUrl(g.image_url) || CAMPUS_CLASSROOM}
                  alt={g.title}
                  fallbackTitle={g.title}
                  style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                />
              </div>
              <div style={{ padding: '14px 16px' }}>
                <div style={{ fontWeight: 700, fontSize: 14.5, color: 'var(--navy)' }}>{g.title}</div>
                <div className="muted" style={{ fontSize: 12.5 }}>{g.album || 'Campus Life'}</div>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Admission Process Timeline + Live Enquiry Form & Tracker */}
      <div style={{ background: 'var(--cream)', borderTop: '1px solid var(--border)' }}>
        <section id="admissions" className="pub-section" style={{ display: 'grid', gap: 28 }}>
          <div>
            <div className="meta-line" style={{ marginBottom: 6 }}>04 · Admissions Process</div>
            <h2 style={{ margin: '0 0 18px', fontSize: 'clamp(1.5rem, 2.4vw, 2rem)', color: 'var(--navy)' }}>
              Simple four-step admission workflow
            </h2>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 16 }}>
              {ADMISSION_STEPS.map((st) => (
                <div key={st.num} className="card" style={{ display: 'grid', gap: 8 }}>
                  <div className="mono-num" style={{ fontSize: 13, fontWeight: 600, color: 'var(--blue)' }}>{st.num}</div>
                  <div style={{ fontWeight: 700, fontSize: 15.5, color: 'var(--navy)' }}>{st.title}</div>
                  <div className="muted" style={{ fontSize: 13.5, lineHeight: 1.55 }}>{st.desc}</div>
                </div>
              ))}
            </div>
          </div>

          <div className="card" style={{ padding: 28, display: 'grid', gap: 22 }}>
            <div>
              <h2 style={{ marginTop: 0, fontSize: '1.35rem', color: 'var(--navy)' }}>
                Online Admission Enquiry ({admissionsOpen ? `Open ${s.academic_year || ''}` : 'Currently Closed'})
              </h2>
              <p className="muted" style={{ marginTop: -6, marginBottom: 16 }}>
                Submit your details to receive a tracking reference number (ENQ-YYYY-XXXX).
              </p>
              {enqDone && <div className="alert alert-ok">{enqDone}</div>}
              {enqErr && <div className="alert alert-error">{enqErr}</div>}
              <form onSubmit={submitEnquiry} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 12 }}>
                <input placeholder="Student Name *" value={enq.student_name} onChange={(e) => setEnq({ ...enq, student_name: e.target.value })} required />
                <input placeholder="Parent / Guardian Name *" value={enq.parent_name} onChange={(e) => setEnq({ ...enq, parent_name: e.target.value })} required />
                <input placeholder="Phone Number *" value={enq.phone} onChange={(e) => setEnq({ ...enq, phone: e.target.value })} required />
                <input type="email" placeholder="Email (optional)" value={enq.email} onChange={(e) => setEnq({ ...enq, email: e.target.value })} />
                <select value={enq.standard_label} onChange={(e) => setEnq({ ...enq, standard_label: e.target.value })}>
                  {Array.from({ length: 12 }, (_, i) => `Standard ${i + 1}`).map((st) => <option key={st}>{st}</option>)}
                </select>
                <input placeholder="Message (optional)" value={enq.message} onChange={(e) => setEnq({ ...enq, message: e.target.value })} />
                <input
                  type="text"
                  tabIndex={-1}
                  autoComplete="off"
                  aria-hidden="true"
                  value={enq.website_url}
                  onChange={(e) => setEnq({ ...enq, website_url: e.target.value })}
                  style={{ position: 'absolute', left: '-9999px', width: 1, height: 1, opacity: 0 }}
                />
                <button type="submit" disabled={!admissionsOpen} className="btn btn-primary">
                  {admissionsOpen ? <>Submit Enquiry <ArrowRight size={15} /></> : 'Admissions Closed'}
                </button>
              </form>
            </div>

            <div style={{ borderTop: '1px solid var(--border)', paddingTop: 18 }}>
              <h3 style={{ margin: '0 0 10px', fontSize: 15, display: 'flex', alignItems: 'center', gap: 8, color: 'var(--navy)' }}>
                <Search size={16} color="#2B7192" /> Track Enquiry Status
              </h3>
              <form onSubmit={lookupEnquiry} style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
                <input
                  placeholder="Reference No (e.g. ENQ-2026-1234)"
                  value={trackRef}
                  onChange={(e) => setTrackRef(e.target.value)}
                  style={{ maxWidth: 300 }}
                />
                <button type="submit" className="btn btn-sm">Check Status</button>
              </form>
              {trackErr && <div className="alert alert-error" style={{ marginTop: 10, marginBottom: 0 }}>{trackErr}</div>}
              {trackResult && (
                <div
                  style={{
                    marginTop: 12,
                    padding: '12px 16px',
                    background: 'var(--navy-soft)',
                    borderRadius: 10,
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    flexWrap: 'wrap',
                    gap: 10,
                    fontSize: 13.5,
                  }}
                >
                  <div>
                    <strong>{trackResult.ref_no}</strong> · {trackResult.standard_label} · Submitted {trackResult.created_at}
                  </div>
                  <strong style={{ color: trackResult.status === 'Approved' ? 'var(--sage)' : trackResult.status === 'Rejected' ? 'var(--danger-fg)' : 'var(--navy)' }}>
                    Status: {trackResult.status}
                  </strong>
                </div>
              )}
            </div>
          </div>
        </section>
      </div>

      {/* Contact Strip */}
      <section id="contact" className="pub-section" style={{ paddingTop: 36, paddingBottom: 40 }}>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 18 }}>
          <div style={{ display: 'flex', gap: 12, alignItems: 'flex-start' }}>
            <div className="kpi-icon" style={{ background: 'var(--navy-soft)', color: 'var(--navy)' }}><MapPin size={18} /></div>
            <div><strong style={{ fontSize: 13.5 }}>Address</strong><div className="muted" style={{ fontSize: 13 }}>{s.address || 'Available from the school office'}</div></div>
          </div>
          <div style={{ display: 'flex', gap: 12, alignItems: 'flex-start' }}>
            <div className="kpi-icon" style={{ background: 'var(--navy-soft)', color: 'var(--navy)' }}><Phone size={18} /></div>
            <div><strong style={{ fontSize: 13.5 }}>Phone</strong><div className="muted tabular" style={{ fontSize: 13 }}>{s.phone || 'Contact School Office'}</div></div>
          </div>
          <div style={{ display: 'flex', gap: 12, alignItems: 'flex-start' }}>
            <div className="kpi-icon" style={{ background: 'var(--navy-soft)', color: 'var(--navy)' }}><Mail size={18} /></div>
            <div><strong style={{ fontSize: 13.5 }}>Email</strong><div className="muted" style={{ fontSize: 13 }}>{s.email || 'office@school.edu.in'}</div></div>
          </div>
          <div style={{ display: 'flex', gap: 12, alignItems: 'flex-start' }}>
            <div className="kpi-icon" style={{ background: 'var(--navy-soft)', color: 'var(--navy)' }}><Clock size={18} /></div>
            <div><strong style={{ fontSize: 13.5 }}>Office Timings</strong><div className="muted" style={{ fontSize: 13 }}>{s.office_timings || 'Mon–Sat · 8:00 AM – 2:30 PM'}</div></div>
          </div>
        </div>
      </section>

      {/* Quiet Institutional Footer */}
      <footer style={{ background: 'var(--navy)', color: 'rgba(255,255,255,0.82)', padding: '28px 24px' }}>
        <div style={{ maxWidth: 1240, margin: '0 auto', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 16, fontSize: 13 }}>
          <div>© {new Date().getFullYear()} {schoolName}. All rights reserved.</div>
          <div style={{ display: 'flex', gap: 20, alignItems: 'center', flexWrap: 'wrap' }}>
            <a href="#about" style={{ color: 'rgba(255,255,255,0.82)', textDecoration: 'none' }}>About</a>
            <a href="#campus" style={{ color: 'rgba(255,255,255,0.82)', textDecoration: 'none' }}>Campus</a>
            <a href="#admissions" style={{ color: 'rgba(255,255,255,0.82)', textDecoration: 'none' }}>Admissions</a>
            <button
              type="button"
              onClick={onOpenLogin}
              className="btn btn-sm"
              style={{ background: 'rgba(255,255,255,0.1)', borderColor: 'rgba(255,255,255,0.24)', color: '#FFFFFF' }}
            >
              Portal Sign In
            </button>
          </div>
        </div>
      </footer>
    </div>
  )
}
