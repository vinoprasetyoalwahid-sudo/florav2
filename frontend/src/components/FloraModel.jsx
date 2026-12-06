import { useEffect, useRef } from 'react'
import * as THREE from 'three'

function mat(color, extra = {}) {
  return new THREE.MeshStandardMaterial({ color, roughness: 0.72, ...extra })
}

function box(parent, size, color, position, extra = {}) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(...size), mat(color, extra))
  mesh.position.set(...position)
  mesh.castShadow = extra.castShadow ?? true
  mesh.receiveShadow = true
  parent.add(mesh)
  return mesh
}

function beam(parent, start, end, width, color) {
  const a = new THREE.Vector3(...start)
  const b = new THREE.Vector3(...end)
  const direction = b.clone().sub(a)
  const mesh = new THREE.Mesh(new THREE.CylinderGeometry(width, width, direction.length(), 8), mat(color))
  mesh.position.copy(a).add(b).multiplyScalar(0.5)
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction.normalize())
  mesh.castShadow = true
  parent.add(mesh)
  return mesh
}

function tube(parent, points, radius, color) {
  const curve = new THREE.CatmullRomCurve3(points.map((point) => new THREE.Vector3(...point)))
  const mesh = new THREE.Mesh(new THREE.TubeGeometry(curve, Math.max(8, points.length * 6), radius, 8, false), mat(color))
  mesh.castShadow = true
  parent.add(mesh)
  return mesh
}

function seedling(parent, x, z, shade = 0) {
  const plant = new THREE.Group()
  plant.position.set(x, 0.52, z)
  parent.add(plant)
  const colors = ['#4d944b', '#68a954', '#86ba5e']
  const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.027, 0.2, 6), mat('#72924d'))
  stem.position.y = 0.1
  plant.add(stem)

  for (let i = 0; i < 4; i += 1) {
    const angle = i * Math.PI / 2 + shade * 0.34
    const leaf = new THREE.Mesh(new THREE.SphereGeometry(0.076, 8, 6), mat(colors[(i + shade) % colors.length]))
    leaf.scale.set(0.62, 1.35, 0.38)
    leaf.position.set(Math.cos(angle) * 0.075, 0.19 + (i % 2) * 0.03, Math.sin(angle) * 0.075)
    leaf.rotation.z = -Math.cos(angle) * 0.72
    leaf.rotation.x = Math.sin(angle) * 0.42
    leaf.rotation.y = -angle
    leaf.castShadow = true
    plant.add(leaf)
  }
  return plant
}

function buildDevice(root) {
  // A narrow workbed like the prototype: four growing plots, two guide rails,
  // the moving camera carriage, and an electronics / water station at one end.
  const floorY = 0.115
  box(root, [5.85, 0.3, 2.35], '#18392b', [0, -0.18, 0])
  box(root, [5.72, 0.11, 2.23], '#8a6341', [0, 0.025, 0])
  box(root, [5.62, 0.035, 2.13], '#568247', [0, 0.097, 0])

  const trayColors = ['#d49b37', '#bd7339', '#c79432', '#cf8040']
  const trayCenters = [
    [-1.64, -0.68], [-1.64, 0.68],
    [1.65, -0.68], [1.65, 0.68],
  ]
  const dripY = 0.95
  trayCenters.forEach(([x, z], index) => {
    const trayColor = trayColors[index]
    box(root, [0.92, 0.34, 0.65], trayColor, [x, 0.31, z])
    box(root, [0.82, 0.045, 0.57], '#795d3e', [x, 0.502, z])
    box(root, [0.77, 0.025, 0.52], '#584c31', [x, 0.536, z])

    // A supported drip rail crosses each bed, with seedlings below it.
    const dripZ = z + Math.sign(z) * 0.19
    const dripThickness = 0.03
    const dripBottom = dripY - dripThickness / 2
    const clipHeight = dripBottom - 0.548
    box(root, [0.7, dripThickness, 0.035], '#9dbb78', [x, dripY, dripZ])
    box(root, [0.035, clipHeight, 0.055], '#759967', [x - 0.32, 0.548 + clipHeight / 2, dripZ])
    // This riser is anchored to the deck and doubles as the drip rail's water feed.
    beam(root, [x + 0.32, 0.105, dripZ], [x + 0.32, dripBottom, dripZ], 0.022, '#648f60')
    for (const dropX of [-0.18, 0.18]) {
      const nozzle = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.016, 0.065, 8), mat('#607f58'))
      nozzle.position.set(x + dropX, dripY - 0.044, dripZ)
      root.add(nozzle)
    }
    for (let row = 0; row < 2; row += 1) {
      for (let column = 0; column < 3; column += 1) {
        seedling(root, x - 0.23 + column * 0.23, z - 0.12 + row * 0.24, index + row + column)
      }
    }
  })

  // The supply lines run inside the solid deck and join the pump to every riser.
  const manifoldY = 0.095
  const waterLineColor = '#5e895b'
  tube(root, [[-2.08, manifoldY, -0.68], [2.25, manifoldY, -0.68]], 0.012, waterLineColor)
  beam(root, [-2.08, manifoldY, -0.68], [-2.08, floorY, -0.68], 0.012, waterLineColor)
  trayCenters.forEach(([x, z]) => {
    const dripZ = z + Math.sign(z) * 0.19
    tube(root, [[x + 0.32, manifoldY, -0.68], [x + 0.32, manifoldY, dripZ]], 0.012, waterLineColor)
  })

  // Two long rails and the motorized carriage follow the layout in the video.
  const railColor = '#456458'
  const railY = 0.73
  const railHeight = 0.075
  const railBottom = railY - railHeight / 2
  const railTop = railY + railHeight / 2
  const supportFootHeight = 0.05
  const footTop = floorY + supportFootHeight
  const postHeight = railBottom - footTop
  const supportColor = '#e4e8d5'
  for (const z of [-0.18, 0.18]) {
    box(root, [4.72, railHeight, 0.065], railColor, [0, railY, z], { metalness: 0.28, roughness: 0.4 })
    for (const x of [-2.16, 2.16]) {
      box(root, [0.22, supportFootHeight, 0.22], supportColor, [x, floorY + supportFootHeight / 2, z])
      box(root, [0.12, postHeight, 0.12], supportColor, [x, footTop + postHeight / 2, z])
      // The saddle overlaps both post and rail so the load path reads as one frame.
      box(root, [0.16, 0.08, 0.14], supportColor, [x, railBottom + 0.025, z])
    }
  }

  const carriage = new THREE.Group()
  root.add(carriage)
  const wheelRadius = 0.07
  const wheelY = railTop + wheelRadius
  const chassisHeight = 0.18
  const chassisY = wheelY + wheelRadius + chassisHeight / 2
  box(carriage, [0.78, chassisHeight, 0.6], '#c84d43', [0, chassisY, 0])
  const coverHeight = 0.06
  const coverY = chassisY + chassisHeight / 2 + coverHeight / 2
  box(carriage, [0.62, coverHeight, 0.48], '#e17257', [0, coverY, 0])

  const wheelMaterial = mat('#253d36', { metalness: 0.26, roughness: 0.38 })
  for (const x of [-0.28, 0.28]) {
    for (const z of [-0.18, 0.18]) {
      const wheel = new THREE.Mesh(new THREE.CylinderGeometry(wheelRadius, wheelRadius, 0.08, 12), wheelMaterial)
      wheel.rotation.x = Math.PI / 2
      wheel.position.set(x, wheelY, z)
      carriage.add(wheel)
    }
  }

  const mastStart = coverY + coverHeight / 2
  const cameraPlateHeight = 0.13
  const cameraPlateY = 2.08
  const mastEnd = cameraPlateY - cameraPlateHeight / 2
  beam(carriage, [0, mastStart, 0], [0, mastEnd, 0], 0.055, '#647d6e')
  box(carriage, [0.55, cameraPlateHeight, 0.48], '#dae2cb', [0, cameraPlateY, 0])
  const cameraBodyHeight = 0.38
  const cameraBodyY = cameraPlateY + cameraPlateHeight / 2 + cameraBodyHeight / 2
  box(carriage, [0.38, cameraBodyHeight, 0.34], '#263c35', [0, cameraBodyY, 0])

  const lensMount = new THREE.Mesh(new THREE.CylinderGeometry(0.095, 0.095, 0.035, 16), mat('#15221e', {
    metalness: 0.24,
    roughness: 0.42,
  }))
  lensMount.rotation.x = Math.PI / 2
  lensMount.position.set(0, cameraBodyY - 0.06, 0.17 + 0.0175)
  carriage.add(lensMount)

  const cameraLens = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.11, 14), mat('#8fd1d2', {
    metalness: 0.52,
    roughness: 0.2,
  }))
  cameraLens.rotation.x = Math.PI / 2
  cameraLens.position.set(0, cameraBodyY - 0.06, 0.17 + 0.035 + 0.055)
  carriage.add(cameraLens)
  const cameraLed = new THREE.Mesh(new THREE.SphereGeometry(0.03, 8, 6), mat('#c8e88e', {
    emissive: '#7cb14e',
    emissiveIntensity: 0.7,
  }))
  cameraLed.position.set(0.14, cameraBodyY + 0.1, 0.175)
  carriage.add(cameraLed)

  // Controller housing and its visible circuit board occupy one end of the bed.
  box(root, [0.54, 0.64, 0.7], '#263a34', [-2.5, floorY + 0.64 / 2, 0.64])
  box(root, [0.42, 0.36, 0.045], '#344a41', [-2.5, 0.45, 1.005])
  box(root, [0.34, 0.035, 0.12], '#558b65', [-2.5, 0.18, 0.96])
  for (let i = 0; i < 4; i += 1) {
    box(root, [0.055, 0.055, 0.045], ['#75c973', '#dfbb62', '#74bdcb', '#99ca78'][i], [-2.64 + i * 0.095, 0.23, 1.025], { emissive: '#355d3b', emissiveIntensity: 0.15 })
  }
  for (let i = 0; i < 5; i += 1) {
    box(root, [0.33, 0.018, 0.025], '#172925', [-2.5, 0.52 - i * 0.065, 1.032], { castShadow: false })
  }

  const tankFootHeight = 0.05
  const tankHeight = 0.68
  const tankFootY = floorY + tankFootHeight / 2
  const tankY = floorY + tankFootHeight + tankHeight / 2
  box(root, [0.64, tankFootHeight, 0.64], '#568964', [-2.5, tankFootY, -0.68])
  const tank = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.29, tankHeight, 16), mat('#75bdc3', {
    transparent: true,
    opacity: 0.86,
    roughness: 0.27,
  }))
  tank.position.set(-2.5, tankY, -0.68)
  tank.castShadow = true
  root.add(tank)
  const tankCap = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, 0.055, 16), mat('#d7e3cb'))
  tankCap.position.set(-2.5, floorY + tankFootHeight + tankHeight + 0.0275, -0.68)
  root.add(tankCap)
  box(root, [0.26, 0.2, 0.29], '#548e64', [-2.08, floorY + 0.1, -0.68])

  // The white air-sensor mast stands on a foot and meets the sensor housing.
  const airSensorX = 2.5
  const airSensorZ = 0.66
  const sensorFootHeight = 0.05
  const sensorHousingHeight = 0.3
  const sensorHousingY = 1.42
  const sensorHousingBottom = sensorHousingY - sensorHousingHeight / 2
  const sensorPoleStart = floorY + sensorFootHeight
  box(root, [0.22, sensorFootHeight, 0.22], supportColor, [airSensorX, floorY + sensorFootHeight / 2, airSensorZ])
  beam(root, [airSensorX, sensorPoleStart, airSensorZ], [airSensorX, sensorHousingBottom, airSensorZ], 0.04, supportColor)
  box(root, [0.28, sensorHousingHeight, 0.14], '#e7e7d0', [airSensorX, sensorHousingY, airSensorZ])
  for (let i = 0; i < 3; i += 1) {
    box(root, [0.13, 0.025, 0.016], '#82977a', [airSensorX, 1.48 - i * 0.07, airSensorZ + 0.079], { castShadow: false })
  }

  const soilProbe = new THREE.Group()
  soilProbe.position.set(1.35, 0, 0.98)
  root.add(soilProbe)
  box(soilProbe, [0.18, 0.1, 0.16], '#438761', [0, 0.5985, 0])
  beam(soilProbe, [0, 0.5485, 0], [0, 0.12, 0], 0.022, '#435b4e')
  beam(soilProbe, [-0.045, 0.14, 0], [-0.045, 0.07, 0], 0.014, '#aac78a')
  beam(soilProbe, [0.045, 0.14, 0], [0.045, 0.07, 0], 0.014, '#aac78a')

  // Animated drops fall from the supported emitters and stop at the soil.
  const droplets = []
  trayCenters.forEach(([x, z], trayIndex) => {
    const dripZ = z + Math.sign(z) * 0.19
    const dropStartY = dripY - 0.044 - 0.065 / 2 - 0.026
    for (const dropX of [-0.18, 0.18]) {
      const drop = new THREE.Mesh(new THREE.SphereGeometry(0.026, 8, 6), mat('#9cdee0', {
        transparent: true,
        opacity: 0.78,
        roughness: 0.24,
      }))
      drop.position.set(x + dropX, dropStartY, dripZ)
      drop.userData.originY = dropStartY
      drop.userData.phase = droplets.length * 0.21 + trayIndex * 0.09
      root.add(drop)
      droplets.push(drop)
    }
  })

  return { carriage, droplets }
}

export default function FloraModel() {
  const mountRef = useRef(null)
  const modelRef = useRef(null)

  useEffect(() => {
    const mount = mountRef.current
    if (!mount) return undefined

    let renderer
    try {
      renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, powerPreference: 'high-performance' })
    } catch {
      mount.classList.add('model-stage--unavailable')
      return undefined
    }

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.65))
    renderer.outputColorSpace = THREE.SRGBColorSpace
    renderer.toneMapping = THREE.ACESFilmicToneMapping
    renderer.toneMappingExposure = 1.08
    renderer.shadowMap.enabled = true
    renderer.shadowMap.type = THREE.PCFSoftShadowMap
    renderer.domElement.className = 'flora-model-canvas'
    renderer.domElement.setAttribute('aria-hidden', 'true')
    mount.appendChild(renderer.domElement)

    const scene = new THREE.Scene()
    const camera = new THREE.PerspectiveCamera(35, 1, 0.1, 40)
    camera.position.set(5.9, 4.3, 6.5)
    camera.lookAt(0, 0.87, 0)

    scene.add(new THREE.HemisphereLight('#e7f7d6', '#274533', 2.15))
    const keyLight = new THREE.DirectionalLight('#fff3d4', 3.1)
    keyLight.position.set(-3.5, 7, 5)
    keyLight.castShadow = true
    keyLight.shadow.mapSize.set(1024, 1024)
    keyLight.shadow.camera.left = -5
    keyLight.shadow.camera.right = 5
    keyLight.shadow.camera.top = 5
    keyLight.shadow.camera.bottom = -5
    keyLight.shadow.bias = -0.0005
    scene.add(keyLight)
    const fillLight = new THREE.DirectionalLight('#98d5a0', 1.15)
    fillLight.position.set(5, 3, -4)
    scene.add(fillLight)

    const root = new THREE.Group()
    root.rotation.set(-0.07, -0.36, 0)
    scene.add(root)
    const animated = buildDevice(root)
    modelRef.current = { root, initialX: root.rotation.x }

    const shadow = new THREE.Mesh(new THREE.CircleGeometry(3.5, 48), new THREE.ShadowMaterial({ color: '#09271a', opacity: 0.24 }))
    shadow.rotation.x = -Math.PI / 2
    shadow.position.y = -0.34
    shadow.receiveShadow = true
    scene.add(shadow)

    let frameId = 0
    let lastTime = 0
    let lastInteraction = -10
    const resize = () => {
      const rect = mount.getBoundingClientRect()
      const width = Math.max(1, rect.width)
      const height = Math.max(1, rect.height)
      camera.aspect = width / height
      const isNarrow = width < 500
      camera.position.set(isNarrow ? 6.5 : 5.9, isNarrow ? 4.8 : 4.3, isNarrow ? 7.1 : 6.5)
      camera.updateProjectionMatrix()
      renderer.setSize(width, height, false)
    }
    const resizeObserver = new ResizeObserver(resize)
    resizeObserver.observe(mount)
    resize()

    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const render = (time) => {
      frameId = window.requestAnimationFrame(render)
      const seconds = time * 0.001
      const delta = Math.min(0.05, lastTime ? seconds - lastTime : 0.016)
      lastTime = seconds
      const dragging = mount.dataset.dragging === 'true'
      if (!reducedMotion) {
        if (!dragging && seconds - lastInteraction > 2) root.rotation.y += delta * 0.09
        animated.carriage.position.x = Math.sin(seconds * 0.7) * 1.55
        animated.droplets.forEach((drop, index) => {
          const phase = (seconds * 0.72 + drop.userData.phase) % 1
          drop.position.y = drop.userData.originY - phase * 0.3
          drop.scale.setScalar(0.52 + Math.sin(phase * Math.PI) * 0.48)
          drop.visible = phase > 0.02 && phase < 0.995
        })
      }
      renderer.render(scene, camera)
    }
    frameId = window.requestAnimationFrame(render)

    let dragging = false
    let previous = { x: 0, y: 0 }
    const pointerDown = (event) => {
      if (event.button !== 0 || event.target.closest('button')) return
      dragging = true
      previous = { x: event.clientX, y: event.clientY }
      mount.dataset.dragging = 'true'
      mount.classList.add('is-dragging')
      lastInteraction = performance.now() * 0.001
      try { mount.setPointerCapture(event.pointerId) } catch { /* Pointer capture may be unavailable. */ }
    }
    const pointerMove = (event) => {
      if (!dragging) return
      root.rotation.y += (event.clientX - previous.x) * 0.008
      root.rotation.x = THREE.MathUtils.clamp(root.rotation.x + (event.clientY - previous.y) * 0.004, -0.32, 0.38)
      previous = { x: event.clientX, y: event.clientY }
      lastInteraction = performance.now() * 0.001
    }
    const pointerUp = (event) => {
      if (!dragging) return
      dragging = false
      mount.dataset.dragging = 'false'
      mount.classList.remove('is-dragging')
      lastInteraction = performance.now() * 0.001
      try { mount.releasePointerCapture(event.pointerId) } catch { /* Pointer already released. */ }
    }
    const keyDown = (event) => {
      const model = modelRef.current
      if (!model) return
      const step = 0.12
      if (event.key === 'ArrowLeft') root.rotation.y -= step
      else if (event.key === 'ArrowRight') root.rotation.y += step
      else if (event.key === 'ArrowUp') root.rotation.x = THREE.MathUtils.clamp(root.rotation.x - step, -0.32, 0.38)
      else if (event.key === 'ArrowDown') root.rotation.x = THREE.MathUtils.clamp(root.rotation.x + step, -0.32, 0.38)
      else return
      event.preventDefault()
      lastInteraction = performance.now() * 0.001
    }
    mount.dataset.dragging = 'false'
    mount.addEventListener('pointerdown', pointerDown)
    mount.addEventListener('pointermove', pointerMove)
    mount.addEventListener('pointerup', pointerUp)
    mount.addEventListener('pointercancel', pointerUp)
    mount.addEventListener('keydown', keyDown)

    return () => {
      window.cancelAnimationFrame(frameId)
      resizeObserver.disconnect()
      mount.removeEventListener('pointerdown', pointerDown)
      mount.removeEventListener('pointermove', pointerMove)
      mount.removeEventListener('pointerup', pointerUp)
      mount.removeEventListener('pointercancel', pointerUp)
      mount.removeEventListener('keydown', keyDown)
      renderer.dispose()
      renderer.domElement.remove()
      scene.traverse((object) => {
        object.geometry?.dispose()
        if (Array.isArray(object.material)) object.material.forEach((entry) => entry.dispose())
        else object.material?.dispose()
      })
      modelRef.current = null
    }
  }, [])

  function resetView() {
    const model = modelRef.current
    if (model) model.root.rotation.set(model.initialX, -0.36, 0)
  }

  return (
    <div
      ref={mountRef}
      className="model-stage"
      role="group"
      aria-label="Model 3D prototipe FLORA dengan empat area tanam, kamera pada rel, sensor tanah, kontrol elektronik, dan penyiraman otomatis. Gunakan mouse, sentuhan, atau tombol panah untuk memutar model."
      tabIndex={0}
    >
      <button type="button" className="model-reset" onClick={resetView} aria-label="Atur ulang sudut model">
        <span aria-hidden="true">↻</span>
      </button>
    </div>
  )
}
