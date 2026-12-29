import React, { useEffect, useRef, useState } from 'react'
import * as THREE from 'three'
import { Pause, Play, RotateCcw } from 'lucide-react'

const PLANETS = [
  { name: 'Sun', radius: 2.0, dist: 0, speed: 0, color: 0xf2b749, fact: 'Star at the center of our solar system. Its gravity keeps all eight planets in orbit.' },
  { name: 'Mercury', radius: 0.32, dist: 3.4, speed: 1.5, color: 0xa69f98, fact: 'Smallest planet and closest to the Sun. One year lasts just 88 Earth days.' },
  { name: 'Venus', radius: 0.48, dist: 4.8, speed: 1.15, color: 0xdcb47e, fact: 'Hottest planet because of its thick carbon dioxide atmosphere.' },
  { name: 'Earth', radius: 0.52, dist: 6.4, speed: 0.92, color: 0x2b7192, fact: 'Our home planet with liquid water, breathable air, and one natural moon.' },
  { name: 'Mars', radius: 0.4, dist: 8.0, speed: 0.72, color: 0xc26349, fact: 'Known as the Red Planet because of iron oxide dust on its surface.' },
  { name: 'Jupiter', radius: 0.95, dist: 10.6, speed: 0.45, color: 0xd6b08c, fact: 'Largest planet in our solar system — a gas giant with the Great Red Spot.' },
  { name: 'Saturn', radius: 0.78, dist: 13.4, speed: 0.34, color: 0xe8c77a, fact: 'Famous for its bright icy ring system visible through small telescopes.' },
]

export default function SolarSystem3D() {
  const mountRef = useRef(null)
  const [selected, setSelected] = useState(PLANETS[3])
  const [playing, setPlaying] = useState(true)
  const [speed, setSpeed] = useState(1)
  const [webglError, setWebglError] = useState(false)
  const playingRef = useRef(playing)
  const speedRef = useRef(speed)

  useEffect(() => { playingRef.current = playing }, [playing])
  useEffect(() => { speedRef.current = speed }, [speed])

  useEffect(() => {
    const container = mountRef.current
    if (!container) return undefined

    let renderer
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false })
    } catch {
      setWebglError(true)
      return undefined
    }

    const width = container.clientWidth || 640
    const height = 380
    renderer.setSize(width, height)
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
    renderer.setClearColor(0x0c1b2e, 1)
    container.innerHTML = ''
    container.appendChild(renderer.domElement)

    const scene = new THREE.Scene()
    const camera = new THREE.PerspectiveCamera(45, width / height, 0.1, 120)
    camera.position.set(0, 12, 22)
    camera.lookAt(0, 0, 0)

    scene.add(new THREE.AmbientLight(0xd9e6f5, 0.55))
    const sunLight = new THREE.PointLight(0xffe2a3, 2.2, 65)
    sunLight.position.set(0, 0, 0)
    scene.add(sunLight)

    // Subtle starfield
    const starGeo = new THREE.BufferGeometry()
    const starCount = 260
    const starPos = new Float32Array(starCount * 3)
    for (let i = 0; i < starCount; i++) {
      starPos[i * 3] = (Math.random() - 0.5) * 90
      starPos[i * 3 + 1] = (Math.random() - 0.5) * 50
      starPos[i * 3 + 2] = (Math.random() - 0.5) * 90
    }
    starGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3))
    scene.add(new THREE.Points(starGeo, new THREE.PointsMaterial({ color: 0xffffff, size: 0.16, opacity: 0.7, transparent: true })))

    const meshes = []
    PLANETS.forEach((p, idx) => {
      if (p.dist > 0) {
        const orbitGeo = new THREE.RingGeometry(p.dist - 0.03, p.dist + 0.03, 72)
        const orbitMat = new THREE.MeshBasicMaterial({ color: 0x3b5878, side: THREE.DoubleSide, transparent: true, opacity: 0.45 })
        const orbit = new THREE.Mesh(orbitGeo, orbitMat)
        orbit.rotation.x = Math.PI / 2
        scene.add(orbit)
      }
      const geo = new THREE.SphereGeometry(p.radius, 28, 28)
      const mat = p.name === 'Sun'
        ? new THREE.MeshBasicMaterial({ color: p.color })
        : new THREE.MeshStandardMaterial({ color: p.color, roughness: 0.65, metalness: 0.1 })
      const mesh = new THREE.Mesh(geo, mat)
      mesh.userData = { angle: idx * 1.15, planet: p }
      if (p.name === 'Saturn') {
        const ringGeo = new THREE.RingGeometry(p.radius * 1.28, p.radius * 1.9, 48)
        const ringMat = new THREE.MeshBasicMaterial({ color: 0xd9c28c, side: THREE.DoubleSide, transparent: true, opacity: 0.75 })
        const ring = new THREE.Mesh(ringGeo, ringMat)
        ring.rotation.x = Math.PI / 2.6
        mesh.add(ring)
      }
      scene.add(mesh)
      meshes.push(mesh)
    })

    const onResize = () => {
      if (!container) return
      const w = container.clientWidth || 640
      camera.aspect = w / height
      camera.updateProjectionMatrix()
      renderer.setSize(w, height)
    }
    window.addEventListener('resize', onResize)

    let raf = 0
    let last = performance.now()
    const prefersReduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

    const animate = (now) => {
      const dt = Math.min((now - last) / 1000, 0.05)
      last = now
      if (playingRef.current && !prefersReduced && !document.hidden) {
        meshes.forEach((m) => {
          const p = m.userData.planet
          m.rotation.y += dt * 0.6
          if (p.dist > 0) {
            m.userData.angle += dt * p.speed * 0.48 * speedRef.current
            m.position.set(Math.cos(m.userData.angle) * p.dist, 0, Math.sin(m.userData.angle) * p.dist)
          }
        })
      } else {
        meshes.forEach((m) => {
          const p = m.userData.planet
          if (p.dist > 0) {
            m.position.set(Math.cos(m.userData.angle) * p.dist, 0, Math.sin(m.userData.angle) * p.dist)
          }
        })
      }
      renderer.render(scene, camera)
      raf = requestAnimationFrame(animate)
    }
    raf = requestAnimationFrame(animate)

    return () => {
      cancelAnimationFrame(raf)
      window.removeEventListener('resize', onResize)
      scene.traverse((obj) => {
        if (obj.geometry) obj.geometry.dispose()
        if (obj.material) {
          if (Array.isArray(obj.material)) obj.material.forEach((m) => m.dispose())
          else obj.material.dispose()
        }
      })
      renderer.dispose()
      if (container) container.innerHTML = ''
    }
  }, [])

  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1.5fr) minmax(260px, 1fr)', gap: 18, alignItems: 'start' }}>
      <div>
        {webglError ? (
          <div style={{ height: 380, borderRadius: 14, background: '#0C1B2E', color: '#FFFFFF', display: 'grid', placeItems: 'center', padding: 20, textAlign: 'center' }}>
            <div>
              <strong>3D View Unavailable on This Device</strong>
              <p style={{ opacity: 0.78, fontSize: 13 }}>Use the planet selector on the right to explore facts about each world.</p>
            </div>
          </div>
        ) : (
          <div ref={mountRef} style={{ width: '100%', height: 380, borderRadius: 14, overflow: 'hidden', border: '1px solid var(--border)' }} aria-label="Interactive 3D solar system model" />
        )}
        <div className="row-gap" style={{ marginTop: 12, justifyContent: 'space-between' }}>
          <div className="row-gap">
            <button type="button" className="btn btn-primary btn-sm" onClick={() => setPlaying((v) => !v)}>
              {playing ? <><Pause size={14} /> Pause Orbit</> : <><Play size={14} /> Play Orbit</>}
            </button>
            <button type="button" className="btn btn-sm" onClick={() => { setSpeed(1); setPlaying(true) }}>
              <RotateCcw size={14} /> Reset
            </button>
          </div>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, minWidth: 200 }}>
            <span className="muted" style={{ whiteSpace: 'nowrap' }}>Speed: <strong className="tabular">{speed.toFixed(1)}×</strong></span>
            <input type="range" min="0.4" max="2.5" step="0.1" value={speed} onChange={(e) => setSpeed(Number(e.target.value))} />
          </label>
        </div>
      </div>

      <div className="card" style={{ display: 'grid', gap: 12 }}>
        <div>
          <div className="muted" style={{ fontSize: 12, marginBottom: 4 }}>Selected Celestial Body</div>
          <h3 style={{ margin: 0, color: 'var(--navy)', fontSize: 20 }}>{selected.name}</h3>
        </div>
        <p style={{ margin: 0, fontSize: 14, lineHeight: 1.6 }}>{selected.fact}</p>
        <div className="muted tabular" style={{ fontSize: 12.5 }}>
          {selected.dist === 0 ? 'Center of Solar System' : `Relative Orbit Distance: ${selected.dist} units`}
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 4 }}>
          {PLANETS.map((p) => (
            <button
              key={p.name}
              type="button"
              className={`btn btn-sm ${selected.name === p.name ? 'btn-primary' : ''}`}
              onClick={() => setSelected(p)}
            >
              {p.name}
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}
