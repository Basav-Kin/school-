import React, { Suspense, lazy, useEffect, useState } from 'react'
import { Compass, FlaskConical, Globe, Pause, Play, RotateCcw, Shapes, Timer } from 'lucide-react'
import { ProgressRing, SkeletonBlock, playUiTone } from '../components/DesignSystem.jsx'

const SolarSystem3D = lazy(() => import('../components/SolarSystem3D.jsx'))

const GEO_FACTS = [
  { id: 'maharashtra', name: 'Maharashtra', capital: 'Mumbai', feature: 'Home to the Sahyadri range (Western Ghats) and major rivers like Godavari and Krishna.', color: '#173B64', x: 105, y: 158, w: 68, h: 42 },
  { id: 'rajasthan', name: 'Rajasthan', capital: 'Jaipur', feature: 'Largest Indian state by area, known for the Thar Desert and Aravalli hills.', color: '#B47E1E', x: 58, y: 88, w: 66, h: 52 },
  { id: 'uttar-pradesh', name: 'Uttar Pradesh', capital: 'Lucknow', feature: 'Located along the fertile Gangetic plain watered by the Ganga and Yamuna rivers.', color: '#2B7192', x: 132, y: 82, w: 74, h: 42 },
  { id: 'karnataka', name: 'Karnataka', capital: 'Bengaluru', feature: 'Spans coastal plains and the Deccan plateau, rich in science centers and forests.', color: '#54836A', x: 112, y: 204, w: 56, h: 46 },
  { id: 'kerala', name: 'Kerala', capital: 'Thiruvananthapuram', feature: 'Narrow coastal state in the southwest known for backwaters and lush spice hills.', color: '#3E6E54', x: 114, y: 254, w: 28, h: 36 },
  { id: 'assam', name: 'Assam', capital: 'Dispur', feature: 'Northeast gateway shaped by the mighty Brahmaputra river valley and tea gardens.', color: '#2B7192', x: 250, y: 98, w: 60, h: 36 },
]

export default function InteractiveLabsPage({ activeChild }) {
  const [tab, setTab] = useState('science')
  const [angle, setAngle] = useState(60)
  const [shapeRotation, setShapeRotation] = useState(0)
  const [num, setNum] = useState(3)
  const [den, setDen] = useState(4)
  const [selectedGeo, setSelectedGeo] = useState(GEO_FACTS[0])
  const [studyMinutes, setStudyMinutes] = useState(20)
  const [secondsLeft, setSecondsLeft] = useState(20 * 60)
  const [timerOn, setTimerOn] = useState(false)

  useEffect(() => {
    if (!timerOn) return undefined
    const id = setInterval(() => {
      setSecondsLeft((prev) => {
        if (prev <= 1) {
          setTimerOn(false)
          playUiTone('success')
          return 0
        }
        return prev - 1
      })
    }, 1000)
    return () => clearInterval(id)
  }, [timerOn])

  const angleType = angle === 90 ? 'Right Angle' : angle === 180 ? 'Straight Angle' : angle < 90 ? 'Acute Angle' : 'Obtuse Angle'
  const rad = (angle * Math.PI) / 180
  const ax = 120 + Math.cos(-rad) * 86
  const ay = 135 + Math.sin(-rad) * 86

  const totalTimerSec = Math.max(studyMinutes * 60, 1)
  const timerPct = Math.round(((totalTimerSec - secondsLeft) / totalTimerSec) * 100)
  const mm = String(Math.floor(secondsLeft / 60)).padStart(2, '0')
  const ss = String(secondsLeft % 60).padStart(2, '0')

  return (
    <div style={{ display: 'grid', gap: 18 }}>
      <div className="page-header" style={{ marginBottom: 0 }}>
        <div>
          <h1>Interactive Learning Labs</h1>
          <div className="muted">
            {activeChild ? `Exploring for ${activeChild.full_name} (Std ${activeChild.std_number})` : 'Hands-on visual activities for Maths, Science, Geography, and Study Focus.'}
          </div>
        </div>
      </div>

      <div className="pill-tabs" role="tablist" aria-label="Learning lab modules">
        <button type="button" role="tab" aria-selected={tab === 'science'} className={`pill-tab ${tab === 'science' ? 'active' : ''}`} onClick={() => setTab('science')}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><FlaskConical size={14} /> 3D Solar System</span>
        </button>
        <button type="button" role="tab" aria-selected={tab === 'geometry'} className={`pill-tab ${tab === 'geometry' ? 'active' : ''}`} onClick={() => setTab('geometry')}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><Shapes size={14} /> Angles &amp; Fractions</span>
        </button>
        <button type="button" role="tab" aria-selected={tab === 'geography'} className={`pill-tab ${tab === 'geography' ? 'active' : ''}`} onClick={() => setTab('geography')}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><Globe size={14} /> India Map Explorer</span>
        </button>
        <button type="button" role="tab" aria-selected={tab === 'timer'} className={`pill-tab ${tab === 'timer' ? 'active' : ''}`} onClick={() => setTab('timer')}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><Timer size={14} /> Focus Study Timer</span>
        </button>
      </div>

      {tab === 'science' && (
        <div className="card">
          <h3 style={{ marginBottom: 6, color: 'var(--navy)' }}>Solar System 3D Explorer</h3>
          <p className="muted" style={{ marginTop: 0, marginBottom: 14 }}>
            Watch the inner and outer planets orbit the Sun. Adjust speed or select a planet to learn key facts.
          </p>
          <Suspense fallback={<SkeletonBlock height={380} />}>
            <SolarSystem3D />
          </Suspense>
        </div>
      )}

      {tab === 'geometry' && (
        <div className="grid-2">
          <div className="card" style={{ display: 'grid', gap: 12 }}>
            <div>
              <h3 style={{ margin: 0, color: 'var(--navy)' }}>Interactive Angle &amp; Rotation</h3>
              <div className="muted" style={{ fontSize: 13 }}>Move the sliders to measure angles and rotate polygons.</div>
            </div>
            <svg viewBox="0 0 240 165" style={{ width: '100%', maxHeight: 200, background: 'var(--surface-alt)', borderRadius: 12, border: '1px solid var(--border)' }} aria-label={`Angle diagram showing ${angle} degrees`}>
              <line x1="24" y1="135" x2="216" y2="135" stroke="#173B64" strokeWidth="3" strokeLinecap="round" />
              <line x1="120" y1="135" x2={ax} y2={ay} stroke="#2B7192" strokeWidth="3" strokeLinecap="round" />
              <path
                d={`M 150 135 A 30 30 0 0 0 ${120 + Math.cos(-rad) * 30} ${135 + Math.sin(-rad) * 30}`}
                fill="rgba(232,183,91,0.28)"
                stroke="#B47E1E"
                strokeWidth="2"
              />
              <circle cx="120" cy="135" r="4.5" fill="#173B64" />
              <text x="120" y="24" textAnchor="middle" fill="#173B64" fontSize="13" fontWeight="700" fontFamily="Plus Jakarta Sans, sans-serif">
                {angle}° · {angleType}
              </text>
            </svg>
            <label style={{ display: 'grid', gap: 4, fontSize: 13 }}>
              <span>Angle Measure: <strong className="tabular">{angle}°</strong> ({angleType})</span>
              <input type="range" min="10" max="180" value={angle} onChange={(e) => setAngle(Number(e.target.value))} />
            </label>
            <div style={{ display: 'flex', alignItems: 'center', gap: 16, paddingTop: 8, borderTop: '1px solid var(--border)' }}>
              <svg width="72" height="72" viewBox="-40 -40 80 80" aria-label={`Triangle rotated ${shapeRotation} degrees`}>
                <g transform={`rotate(${shapeRotation})`}>
                  <polygon points="0,-28 24,20 -24,20" fill="#EBF1F7" stroke="#173B64" strokeWidth="2.5" />
                </g>
              </svg>
              <label style={{ flex: 1, display: 'grid', gap: 4, fontSize: 13 }}>
                <span>Shape Rotation: <strong className="tabular">{shapeRotation}°</strong></span>
                <input type="range" min="0" max="360" value={shapeRotation} onChange={(e) => setShapeRotation(Number(e.target.value))} />
              </label>
            </div>
          </div>

          <div className="card" style={{ display: 'grid', gap: 14 }}>
            <div>
              <h3 style={{ margin: 0, color: 'var(--navy)' }}>Fraction &amp; Number Line Visualizer</h3>
              <div className="muted" style={{ fontSize: 13 }}>Compare shaded equal parts to decimals and percentages.</div>
            </div>

            <div style={{ display: 'flex', alignItems: 'baseline', gap: 12 }}>
              <span className="stat-value" style={{ marginTop: 0 }}>{num}/{den}</span>
              <span className="muted tabular" style={{ fontSize: 15 }}>
                = {(num / den).toFixed(2)} = {Math.round((num / den) * 100)}%
              </span>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: `repeat(${den}, minmax(0, 1fr))`, gap: 6 }}>
              {Array.from({ length: den }, (_, i) => (
                <div
                  key={i}
                  style={{
                    height: 44,
                    borderRadius: 8,
                    background: i < num ? '#173B64' : '#F4F1E9',
                    border: '1px solid var(--border)',
                    transition: 'background 0.2s ease',
                  }}
                />
              ))}
            </div>

            <label style={{ display: 'grid', gap: 4, fontSize: 13 }}>
              <span>Numerator (shaded parts): <strong className="tabular">{num}</strong></span>
              <input type="range" min="0" max={den} value={num} onChange={(e) => setNum(Number(e.target.value))} />
            </label>
            <label style={{ display: 'grid', gap: 4, fontSize: 13 }}>
              <span>Denominator (total equal parts): <strong className="tabular">{den}</strong></span>
              <input
                type="range"
                min="2"
                max="12"
                value={den}
                onChange={(e) => {
                  const nextDen = Number(e.target.value)
                  setDen(nextDen)
                  if (num > nextDen) setNum(nextDen)
                }}
              />
            </label>

            {/* Simple number line */}
            <div style={{ paddingTop: 10 }}>
              <div className="muted" style={{ fontSize: 12, marginBottom: 6 }}>Position on Number Line (0 to 1)</div>
              <div style={{ position: 'relative', height: 22, display: 'flex', alignItems: 'center' }}>
                <div style={{ width: '100%', height: 4, background: '#E2DFD7', borderRadius: 999 }} />
                <div
                  style={{
                    position: 'absolute',
                    left: `${(num / den) * 100}%`,
                    transform: 'translateX(-50%)',
                    width: 14,
                    height: 14,
                    borderRadius: '50%',
                    background: '#E8B75B',
                    border: '2px solid #173B64',
                    transition: 'left 0.2s ease',
                  }}
                />
              </div>
              <div className="tabular muted" style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12 }}>
                <span>0</span><span>0.5</span><span>1</span>
              </div>
            </div>
          </div>
        </div>
      )}

      {tab === 'geography' && (
        <div className="card" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: 22, alignItems: 'center' }}>
          <svg viewBox="0 0 360 310" role="img" aria-label="Interactive India regional explorer" style={{ width: '100%', maxHeight: 330, background: 'var(--surface-alt)', borderRadius: 14, border: '1px solid var(--border)' }}>
            <path d="M90 36 L142 28 L166 70 L214 78 L250 96 L316 92 L322 140 L248 148 L220 198 L178 262 L134 294 L106 250 L84 190 L52 142 L60 84 Z" fill="#F4F1E9" stroke="#CBD5E1" strokeWidth="1.5" />
            {GEO_FACTS.map((st) => {
              const active = selectedGeo.id === st.id
              return (
                <g
                  key={st.id}
                  onClick={() => { setSelectedGeo(st); playUiTone('tap') }}
                  tabIndex={0}
                  role="button"
                  onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setSelectedGeo(st) } }}
                  aria-label={`Select ${st.name}`}
                  style={{ cursor: 'pointer' }}
                >
                  <rect x={st.x} y={st.y} width={st.w} height={st.h} rx="8" fill={active ? st.color : '#FFFFFF'} stroke={active ? '#E8B75B' : '#94A3B8'} strokeWidth={active ? 2.5 : 1.2} />
                  <text x={st.x + st.w / 2} y={st.y + st.h / 2 + 4} textAnchor="middle" fill={active ? '#FFFFFF' : '#173B64'} fontSize="9.5" fontWeight="700">
                    {st.name.split(' ')[0]}
                  </text>
                </g>
              )
            })}
          </svg>
          <div style={{ display: 'grid', gap: 10 }}>
            <div className="meta-line">
              <Compass size={14} color="#2B7192" />
              <span>State Highlight</span>
            </div>
            <h3 style={{ margin: 0, fontSize: 22, color: 'var(--navy)' }}>{selectedGeo.name}</h3>
            <div style={{ fontSize: 13.5 }}><strong>Capital:</strong> {selectedGeo.capital}</div>
            <p className="muted" style={{ margin: 0, fontSize: 14.5, lineHeight: 1.65 }}>{selectedGeo.feature}</p>
            <div className="row-gap" style={{ marginTop: 6 }}>
              {GEO_FACTS.map((st) => (
                <button key={st.id} type="button" className={`btn btn-sm ${selectedGeo.id === st.id ? 'btn-primary' : ''}`} onClick={() => setSelectedGeo(st)}>
                  {st.name}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {tab === 'timer' && (
        <div className="card" style={{ maxWidth: 520, margin: '0 auto', textAlign: 'center', display: 'grid', gap: 16, justifyItems: 'center', padding: 32 }}>
          <h3 style={{ margin: 0, color: 'var(--navy)' }}>Focused Study Timer</h3>
          <div className="muted">Pick a calm study block and take a short stretch break when the chime sounds.</div>
          <ProgressRing value={timerPct} size={156} stroke={11} color="#173B64" label={`${mm}:${ss}`} sub={timerOn ? 'Session in progress' : secondsLeft === 0 ? 'Session complete' : 'Ready to start'} />
          <div className="row-gap" style={{ justifyContent: 'center' }}>
            {[10, 15, 20, 25].map((m) => (
              <button
                key={m}
                type="button"
                className={`btn btn-sm ${studyMinutes === m ? 'btn-primary' : ''}`}
                onClick={() => { setTimerOn(false); setStudyMinutes(m); setSecondsLeft(m * 60) }}
              >
                {m} min
              </button>
            ))}
          </div>
          <div className="row-gap" style={{ justifyContent: 'center' }}>
            <button type="button" className="btn btn-primary" onClick={() => { if (secondsLeft === 0) setSecondsLeft(studyMinutes * 60); setTimerOn((v) => !v) }}>
              {timerOn ? <><Pause size={15} /> Pause</> : <><Play size={15} /> Start Timer</>}
            </button>
            <button type="button" className="btn" onClick={() => { setTimerOn(false); setSecondsLeft(studyMinutes * 60) }}>
              <RotateCcw size={15} /> Reset
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
