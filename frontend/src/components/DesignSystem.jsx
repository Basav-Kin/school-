import React, { useEffect, useRef, useState } from 'react'
import { motion, useReducedMotion } from 'framer-motion'
import { GraduationCap } from 'lucide-react'

const EASE = [0.16, 1, 0.3, 1]

/**
 * Optional gentle UI feedback sound via Web Audio API.
 * Silently no-ops if muted or blocked by browser autoplay rules.
 */
export function playUiTone(type = 'tap') {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext
    if (!AudioCtx) return
    const ctx = new AudioCtx()
    const osc = ctx.createOscillator()
    const gain = ctx.createGain()
    osc.connect(gain)
    gain.connect(ctx.destination)

    const now = ctx.currentTime
    if (type === 'success') {
      osc.type = 'sine'
      osc.frequency.setValueAtTime(523.25, now)
      osc.frequency.exponentialRampToValueAtTime(783.99, now + 0.14)
      gain.gain.setValueAtTime(0.05, now)
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.28)
      osc.start(now)
      osc.stop(now + 0.3)
    } else if (type === 'gentle') {
      osc.type = 'triangle'
      osc.frequency.setValueAtTime(340, now)
      gain.gain.setValueAtTime(0.04, now)
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.16)
      osc.start(now)
      osc.stop(now + 0.18)
    } else {
      osc.type = 'sine'
      osc.frequency.setValueAtTime(600, now)
      gain.gain.setValueAtTime(0.03, now)
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.06)
      osc.start(now)
      osc.stop(now + 0.08)
    }
    setTimeout(() => ctx.close().catch(() => {}), 360)
  } catch {
    // Ignore audio errors silently
  }
}

/**
 * Smooth count-up numeric figure using tabular numerals.
 */
export function AnimatedCounter({ value = 0, suffix = '', prefix = '', duration = 700, className = '' }) {
  const numeric = Number(value)
  const isNum = Number.isFinite(numeric)
  const reduce = useReducedMotion()
  const [display, setDisplay] = useState(isNum && !reduce ? 0 : value)

  useEffect(() => {
    if (!isNum) {
      setDisplay(value)
      return undefined
    }
    if (reduce) {
      setDisplay(numeric)
      return undefined
    }
    let raf = 0
    const start = performance.now()
    const tick = (now) => {
      const progress = Math.min(1, (now - start) / duration)
      const eased = 1 - Math.pow(1 - progress, 3)
      setDisplay(Math.round(numeric * eased))
      if (progress < 1) raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [value, numeric, isNum, duration, reduce])

  return (
    <span className={`tabular ${className}`}>
      {prefix}
      {isNum ? display.toLocaleString('en-IN') : display}
      {suffix}
    </span>
  )
}

/**
 * Circular SVG progress ring with smooth GPU stroke transition and accessible label.
 */
export function ProgressRing({ value = 0, size = 76, stroke = 7, color = '#173B64', track = '#E7E4DC', label = '', sub = '' }) {
  const clamped = Math.max(0, Math.min(100, Number(value) || 0))
  const r = (size - stroke) / 2
  const circ = 2 * Math.PI * r
  const offset = circ - (clamped / 100) * circ

  return (
    <div style={{ display: 'inline-flex', flexDirection: 'column', alignItems: 'center', gap: 6 }}>
      <div style={{ position: 'relative', width: size, height: size }}>
        <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-label={label ? `${label}: ${clamped}%` : `${clamped}%`}>
          <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={track} strokeWidth={stroke} />
          <circle
            cx={size / 2}
            cy={size / 2}
            r={r}
            fill="none"
            stroke={color}
            strokeWidth={stroke}
            strokeLinecap="round"
            strokeDasharray={circ}
            strokeDashoffset={offset}
            transform={`rotate(-90 ${size / 2} ${size / 2})`}
            style={{ transition: 'stroke-dashoffset 0.65s cubic-bezier(0.16, 1, 0.3, 1)' }}
          />
        </svg>
        <div
          className="tabular"
          style={{
            position: 'absolute',
            inset: 0,
            display: 'grid',
            placeItems: 'center',
            fontFamily: 'var(--font-display)',
            fontWeight: 800,
            fontSize: size >= 84 ? 17 : 14,
            color: 'var(--navy)',
          }}
        >
          {Math.round(clamped)}%
        </div>
      </div>
      {label && <div style={{ fontSize: 12.5, fontWeight: 700, color: 'var(--text)', textAlign: 'center' }}>{label}</div>}
      {sub && <div className="muted" style={{ fontSize: 11.5, marginTop: -4, textAlign: 'center' }}>{sub}</div>}
    </div>
  )
}

/**
 * Restrained Framer Motion reveal container respecting prefers-reduced-motion.
 */
export function RevealBlock({ children, delay = 0, y = 14, className = '', style = {} }) {
  const reduce = useReducedMotion()
  return (
    <motion.div
      initial={reduce ? false : { opacity: 0, y }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, amount: 0.12 }}
      transition={{ duration: 0.42, delay, ease: EASE }}
      className={className}
      style={style}
    >
      {children}
    </motion.div>
  )
}

/**
 * Subtle 3D tilt wrapper for feature cards (transform only; skips on touch/reduced motion).
 */
export function TiltCard({ children, className = 'card', style = {}, maxTilt = 4 }) {
  const ref = useRef(null)
  const reduce = useReducedMotion()

  function handleMove(e) {
    if (reduce || !ref.current || window.matchMedia?.('(pointer: coarse)').matches) return
    const rect = ref.current.getBoundingClientRect()
    const px = (e.clientX - rect.left) / rect.width - 0.5
    const py = (e.clientY - rect.top) / rect.height - 0.5
    ref.current.style.transform = `perspective(800px) rotateY(${px * maxTilt * 2}deg) rotateX(${-py * maxTilt * 2}deg)`
  }

  function handleLeave() {
    if (!ref.current) return
    ref.current.style.transform = 'perspective(800px) rotateY(0deg) rotateX(0deg)'
  }

  return (
    <div
      ref={ref}
      onMouseMove={handleMove}
      onMouseLeave={handleLeave}
      className={className}
      style={{ transition: 'transform 0.18s cubic-bezier(0.16, 1, 0.3, 1), border-color 0.18s ease', willChange: 'transform', ...style }}
    >
      {children}
    </div>
  )
}

/**
 * Animated voice waveform reacting to active speech or listening state.
 */
export function VoiceWaveform({ active = false, color = '#2B7192', bars = 14, height = 28 }) {
  const heights = [0.35, 0.65, 0.9, 0.5, 1, 0.72, 0.42, 0.85, 0.6, 0.95, 0.45, 0.78, 0.52, 0.4]
  return (
    <div
      role="status"
      aria-label={active ? 'Voice active' : 'Voice idle'}
      style={{ display: 'inline-flex', alignItems: 'center', gap: 3, height }}
    >
      {Array.from({ length: bars }, (_, idx) => {
        const factor = heights[idx % heights.length]
        return (
          <span
            key={idx}
            className={active ? 'wave-bar' : ''}
            style={{
              width: 3.5,
              height: `${Math.round(height * (active ? factor : 0.22))}px`,
              borderRadius: 999,
              background: color,
              opacity: active ? 0.92 : 0.35,
              animationDelay: `${(idx * 0.07).toFixed(2)}s`,
              transition: 'height 0.18s ease, opacity 0.18s ease',
            }}
          />
        )
      })}
    </div>
  )
}

export function SkeletonBlock({ height = 20, width = '100%', style = {} }) {
  return <div className="skeleton" style={{ height, width, ...style }} aria-hidden="true" />
}

export function EmptyState({ icon: Icon = GraduationCap, title, description, action = null }) {
  return (
    <div
      style={{
        textAlign: 'center',
        padding: '32px 20px',
        border: '1px dashed var(--border)',
        borderRadius: 14,
        background: 'var(--surface-alt)',
        display: 'grid',
        gap: 8,
        justifyItems: 'center',
      }}
    >
      <div className="kpi-icon" style={{ background: 'var(--navy-soft)', color: 'var(--navy)' }}>
        <Icon size={20} />
      </div>
      <div style={{ fontWeight: 700, color: 'var(--navy)' }}>{title}</div>
      {description && <div className="muted" style={{ maxWidth: 420 }}>{description}</div>}
      {action && <div style={{ marginTop: 6 }}>{action}</div>}
    </div>
  )
}

/**
 * Resilient image wrapper with strict fallback container (zero broken image frames).
 */
export function SafeImage({ src, alt, style = {}, className = '', fallbackTitle = 'Campus Visual' }) {
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    setFailed(false)
  }, [src])

  if (!src || failed) {
    return (
      <div
        className={className}
        style={{
          display: 'grid',
          placeItems: 'center',
          background: 'linear-gradient(135deg, #173B64 0%, #2B7192 100%)',
          color: '#FFFFFF',
          padding: 20,
          textAlign: 'center',
          ...style,
        }}
        role="img"
        aria-label={alt || fallbackTitle}
      >
        <div style={{ display: 'grid', gap: 8, justifyItems: 'center' }}>
          <GraduationCap size={28} color="#E8B75B" />
          <span style={{ fontSize: 13, fontWeight: 600, opacity: 0.92 }}>{fallbackTitle}</span>
        </div>
      </div>
    )
  }

  return (
    <img
      src={src}
      alt={alt || fallbackTitle}
      className={className}
      style={style}
      referrerPolicy="no-referrer"
      loading="lazy"
      onError={() => setFailed(true)}
    />
  )
}
