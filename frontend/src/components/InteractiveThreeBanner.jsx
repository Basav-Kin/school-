import React, { useEffect, useRef } from 'react'
import * as THREE from 'three'

function detectSoftwareGl() {
  try {
    const gl = document.createElement('canvas').getContext('webgl2')
    if (!gl) return true
    const ext = gl.getExtension('WEBGL_debug_renderer_info')
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER
    const gpu = String(gl.getParameter(param) || '')
    gl.getExtension('WEBGL_lose_context')?.loseContext()
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu)
  } catch {
    return true
  }
}

export default function InteractiveThreeBanner({
  variant = 'hero',
  height = 240,
  className = '',
  style = {},
}) {
  const mountRef = useRef(null)
  const pointerRef = useRef({ x: 0, y: 0 })

  useEffect(() => {
    const container = mountRef.current
    if (!container) return undefined

    let renderer
    try {
      const isSoftwareGl = detectSoftwareGl()
      renderer = new THREE.WebGLRenderer({
        antialias: !isSoftwareGl,
        alpha: true,
        powerPreference: 'high-performance',
      })
      renderer.outputColorSpace = THREE.SRGBColorSpace
      renderer.toneMapping = THREE.ACESFilmicToneMapping
      renderer.toneMappingExposure = 1.05
      renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2))
      renderer.setClearColor(0x000000, 0)

      const width = container.clientWidth || 640
      const targetHeight = container.clientHeight || height
      renderer.setSize(width, targetHeight)
      renderer.domElement.style.display = 'block'
      renderer.domElement.style.width = '100%'
      renderer.domElement.style.height = '100%'
      container.innerHTML = ''
      container.appendChild(renderer.domElement)

      const scene = new THREE.Scene()
      const camera = new THREE.PerspectiveCamera(42, width / Math.max(targetHeight, 1), 0.1, 100)
      camera.position.set(0, 0.25, variant === 'hero' ? 6.2 : 5.6)

      // Cool sky / warm rim lighting for depth
      const hemi = new THREE.HemisphereLight(0xeff6ff, 0x1e293b, 1.3)
      scene.add(hemi)
      const keyLight = new THREE.DirectionalLight(0xffffff, 1.8)
      keyLight.position.set(4, 5, 6)
      scene.add(keyLight)
      const rimLight = new THREE.DirectionalLight(0x60a5fa, 1.1)
      rimLight.position.set(-5, -2, 3)
      scene.add(rimLight)

      // Composite 3D Network Subject
      const rootGroup = new THREE.Group()
      scene.add(rootGroup)

      const isLight = variant === 'dashboard'
      const primaryHex = isLight ? 0x2563eb : 0x93c5fd
      const accentHex = isLight ? 0x1d4ed8 : 0xffffff
      const ringHex = isLight ? 0x3b82f6 : 0x60a5fa
      const particleHex = isLight ? 0x64748b : 0xdbeafe

      // 1. Primary wireframe icosahedron
      const icoGeo = new THREE.IcosahedronGeometry(1.48, 1)
      const icoMat = new THREE.MeshBasicMaterial({
        color: primaryHex,
        wireframe: true,
        transparent: true,
        opacity: isLight ? 0.55 : 0.48,
      })
      const icoMesh = new THREE.Mesh(icoGeo, icoMat)
      rootGroup.add(icoMesh)

      // 2. Inner glowing crystal core
      const coreGeo = new THREE.OctahedronGeometry(0.68, 0)
      const coreMat = new THREE.MeshStandardMaterial({
        color: accentHex,
        metalness: 0.35,
        roughness: 0.25,
        transparent: true,
        opacity: isLight ? 0.22 : 0.28,
      })
      const coreMesh = new THREE.Mesh(coreGeo, coreMat)
      rootGroup.add(coreMesh)

      // 3. Outer tilted torus ring
      const torusGeo = new THREE.TorusGeometry(2.12, 0.035, 14, 96)
      const torusMat = new THREE.MeshStandardMaterial({
        color: ringHex,
        metalness: 0.5,
        roughness: 0.3,
        transparent: true,
        opacity: isLight ? 0.72 : 0.68,
      })
      const torusMesh = new THREE.Mesh(torusGeo, torusMat)
      torusMesh.rotation.x = Math.PI * 0.36
      torusMesh.rotation.y = Math.PI * 0.14
      rootGroup.add(torusMesh)

      // 4. Secondary delicate counter-ring
      const torus2Geo = new THREE.TorusGeometry(2.45, 0.018, 10, 80)
      const torus2Mat = new THREE.MeshBasicMaterial({
        color: primaryHex,
        transparent: true,
        opacity: isLight ? 0.28 : 0.34,
      })
      const torus2Mesh = new THREE.Mesh(torus2Geo, torus2Mat)
      torus2Mesh.rotation.x = -Math.PI * 0.28
      torus2Mesh.rotation.z = Math.PI * 0.22
      rootGroup.add(torus2Mesh)

      // 5. Orbiting node dots on the icosahedron shell
      const nodeGeo = new THREE.SphereGeometry(0.055, 10, 10)
      const nodeMat = new THREE.MeshBasicMaterial({ color: accentHex })
      const posAttr = icoGeo.attributes.position
      const uniqueVerts = []
      const seen = new Set()
      for (let i = 0; i < posAttr.count; i += 1) {
        const vx = posAttr.getX(i)
        const vy = posAttr.getY(i)
        const vz = posAttr.getZ(i)
        const key = `${Math.round(vx * 20)},${Math.round(vy * 20)},${Math.round(vz * 20)}`
        if (!seen.has(key)) {
          seen.add(key)
          uniqueVerts.push(new THREE.Vector3(vx, vy, vz))
        }
      }
      const nodesMesh = new THREE.InstancedMesh(nodeGeo, nodeMat, uniqueVerts.length)
      const dummy = new THREE.Object3D()
      uniqueVerts.forEach((v, idx) => {
        dummy.position.copy(v)
        dummy.scale.setScalar(0.85 + (idx % 3) * 0.2)
        dummy.updateMatrix()
        nodesMesh.setMatrixAt(idx, dummy.matrix)
      })
      nodesMesh.instanceMatrix.needsUpdate = true
      nodesMesh.computeBoundingSphere()
      rootGroup.add(nodesMesh)

      // 6. Surrounding ambient particles
      const pCount = 90
      const pPositions = new Float32Array(pCount * 3)
      for (let i = 0; i < pCount; i += 1) {
        const radius = 2.6 + ((i * 73) % 100) * 0.032
        const theta = i * 2.39996
        const phi = Math.acos(1 - (2 * (i + 0.5)) / pCount)
        pPositions[i * 3] = radius * Math.sin(phi) * Math.cos(theta)
        pPositions[i * 3 + 1] = radius * Math.cos(phi) * 0.65
        pPositions[i * 3 + 2] = radius * Math.sin(phi) * Math.sin(theta)
      }
      const particlesGeo = new THREE.BufferGeometry()
      particlesGeo.setAttribute('position', new THREE.BufferAttribute(pPositions, 3))
      const particlesMat = new THREE.PointsMaterial({
        color: particleHex,
        size: 0.06,
        transparent: true,
        opacity: isLight ? 0.62 : 0.72,
      })
      const particles = new THREE.Points(particlesGeo, particlesMat)
      scene.add(particles)

      const clock = new THREE.Clock()
      let frameId = 0
      let disposed = false

      const onPointerMove = (e) => {
        const rect = container.getBoundingClientRect()
        if (!rect.width || !rect.height) return
        pointerRef.current.x = ((e.clientX - rect.left) / rect.width - 0.5) * 2
        pointerRef.current.y = ((e.clientY - rect.top) / rect.height - 0.5) * 2
      }
      container.addEventListener('pointermove', onPointerMove, { passive: true })

      const onResize = () => {
        if (disposed || !container) return
        const w = container.clientWidth || 640
        const h = container.clientHeight || height
        camera.aspect = w / Math.max(h, 1)
        camera.updateProjectionMatrix()
        renderer.setSize(w, h)
      }
      window.addEventListener('resize', onResize)

      const afterDraw = (cb) => {
        const gl = renderer.getContext()
        if (gl && typeof gl.fenceSync === 'function') {
          const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0)
          gl.flush()
          const poll = () => {
            if (disposed) {
              if (sync) gl.deleteSync(sync)
              return
            }
            const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS)
            if (state === gl.UNSIGNALED) {
              frameId = window.setTimeout(poll, 5)
            } else {
              if (sync) gl.deleteSync(sync)
              frameId = window.setTimeout(cb, 80)
            }
          }
          frameId = window.setTimeout(poll, 5)
        } else {
          frameId = window.setTimeout(cb, 80)
        }
      }

      const tick = () => {
        if (disposed) return
        const delta = Math.min(clock.getDelta(), 0.05)
        const targetRotY = pointerRef.current.x * 0.35
        const targetRotX = pointerRef.current.y * 0.22

        icoMesh.rotation.y += delta * 0.22
        icoMesh.rotation.x += delta * 0.09
        nodesMesh.rotation.copy(icoMesh.rotation)
        coreMesh.rotation.y -= delta * 0.38
        coreMesh.rotation.z += delta * 0.16
        torusMesh.rotation.z += delta * 0.18
        torus2Mesh.rotation.y -= delta * 0.12
        particles.rotation.y += delta * 0.05

        rootGroup.rotation.y = THREE.MathUtils.damp(rootGroup.rotation.y, targetRotY, 3.5, delta)
        rootGroup.rotation.x = THREE.MathUtils.damp(rootGroup.rotation.x, targetRotX, 3.5, delta)

        renderer.render(scene, camera)
        if (isSoftwareGl) afterDraw(tick)
        else frameId = window.requestAnimationFrame(tick)
      }

      tick()

      return () => {
        disposed = true
        window.cancelAnimationFrame(frameId)
        window.clearTimeout(frameId)
        window.removeEventListener('resize', onResize)
        container.removeEventListener('pointermove', onPointerMove)
        icoGeo.dispose()
        icoMat.dispose()
        coreGeo.dispose()
        coreMat.dispose()
        torusGeo.dispose()
        torusMat.dispose()
        torus2Geo.dispose()
        torus2Mat.dispose()
        nodeGeo.dispose()
        nodeMat.dispose()
        particlesGeo.dispose()
        particlesMat.dispose()
        renderer.dispose()
      }
    } catch {
      return undefined
    }
  }, [variant, height])

  return (
    <div
      ref={mountRef}
      className={`three-banner-shell ${className}`}
      style={{ height, ...style }}
      aria-hidden="true"
    />
  )
}
