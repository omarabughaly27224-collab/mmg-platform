import { facade, floorPlans, type Model } from '@mmg/engine'
import type { BuildingInput, SiteInput } from '@mmg/schema'
import { useEffect, useRef, useState } from 'react'
import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js'
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js'
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js'
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { FACADE_COLOR, lookOf, ROOM_COLOR, SPACE_COLOR, WALL_COLOR } from './colors.ts'
import { makeMaterials, sky } from './materials.ts'
import { leaves, partShape, prism, solids } from './solid.ts'
import { t } from './text.ts'

type Kit = { camera: THREE.PerspectiveCamera; controls: OrbitControls; group: THREE.Group; mats: ReturnType<typeof makeMaterials>; draw: () => void }

/** `face` turns the camera to one side of the building; null gives the street corner view */
export default function Scene({ model, building, site, open, face }: { model: Model; building: BuildingInput; site: SiteInput; open: number | null; face: number | null }) {
  const box = useRef<HTMLDivElement>(null), kit = useRef<Kit>(null), [failed, setFailed] = useState(false)
  useEffect(() => {
    const el = box.current!
    let renderer: THREE.WebGLRenderer
    try { renderer = new THREE.WebGLRenderer({ antialias: true }) } catch { setFailed(true); return }
    renderer.setPixelRatio(Math.min(2, devicePixelRatio)); renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap; renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.05
    const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(36, 1, 0.5, 3000), controls = new OrbitControls(camera, renderer.domElement), group = new THREE.Group(), mats = makeMaterials()
    const air = sky(), pmrem = new THREE.PMREMGenerator(renderer), env = pmrem.fromEquirectangular(air)
    scene.background = air; scene.environment = env.texture; scene.environmentIntensity = 0.75; scene.fog = new THREE.Fog('#d3cbc0', 90, 420); scene.add(group); controls.maxPolarAngle = Math.PI * 0.495
    const composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: 4 }))
    composer.addPass(new RenderPass(scene, camera)); composer.addPass(new UnrealBloomPass(new THREE.Vector2(4, 4), 0.32, 0.5, 1.1)); composer.addPass(new OutputPass())
    let frame = 0
    const draw = () => { frame ||= requestAnimationFrame(() => { frame = 0; composer.render() }) }, size = () => { const w = el.clientWidth, h = el.clientHeight; if (!w || !h) return; renderer.setSize(w, h); composer.setPixelRatio(renderer.getPixelRatio()); composer.setSize(w, h); camera.aspect = w / h; camera.updateProjectionMatrix(); draw() }
    controls.addEventListener('change', draw); mats.sign.map!.source.dataReady ? draw() : THREE.DefaultLoadingManager.onLoad = draw
    const ro = new ResizeObserver(size); ro.observe(el); el.append(renderer.domElement); kit.current = { camera, controls, group, mats, draw }
    return () => { cancelAnimationFrame(frame); ro.disconnect(); controls.dispose(); clear(group); Object.values(mats).forEach(m => { (m as THREE.MeshStandardMaterial).map?.dispose(); m.dispose() }); air.dispose(); env.dispose(); pmrem.dispose(); composer.dispose(); renderer.dispose(); renderer.domElement.remove(); kit.current = null }
  }, [])

  useEffect(() => {
    const k = kit.current
    if (!k) return
    clear(k.group)
    // Everything with the same material becomes one mesh, so thousands of parts stay fast
    const bins = new Map<THREE.Material, THREE.BufferGeometry[]>(), own = new Map<string, THREE.Material>()
    const add = (g: THREE.BufferGeometry, m: THREE.Material) => { const flat = g.index ? g.toNonIndexed() : g; if (flat !== g) g.dispose(); bins.has(m) ? bins.get(m)!.push(flat) : bins.set(m, [flat]) }
    const color = (c: string, o: THREE.MeshStandardMaterialParameters = {}) => { const key = c + JSON.stringify(o); if (!own.has(key)) { const m = new THREE.MeshStandardMaterial({ color: c, roughness: 0.9, ...o }); m.userData.own = true; own.set(key, m) } return own.get(key)! }
    /** A facade part as the user wants it; `plain` is what it is without a choice */
    const chosen = (part: string, plain: THREE.Material) => {
      const look = lookOf(building, part)
      if (!look) return plain
      if (!own.has(part)) { const m = (look.finish ? k.mats[look.finish === 'metal' ? 'steel' : look.finish] : plain).clone() as THREE.MeshStandardMaterial; m.color.set(look.color ?? (part === 'wall' ? WALL_COLOR : FACADE_COLOR[part as keyof typeof FACADE_COLOR])); m.userData.own = true; own.set(part, m) }
      return own.get(part)!
    }
    const styled = (building.style ?? 'wesal') !== 'plain', shown = model.floors.find(f => f.level === open), parts = solids(model, open, shown && floorPlans(shown, building, site.usage)), cut = open === null ? Infinity : model.floors.find(f => f.level === open)?.bottom ?? Infinity
    const skin = styled ? facade(model, building).filter(p => p.bottom < cut).map(p => p.bottom + p.height > cut ? { ...p, height: cut - p.bottom } : p).filter(p => p.material !== 'sign' || cut === Infinity) : []
    for (const p of parts) {
      if (p.kind === 'glass' || p.kind === 'door') { if (!styled) add(p.geometry, p.kind === 'door' ? chosen('wood', k.mats.wood) : chosen('glass', k.mats.glass)); else p.geometry.dispose(); continue }
      if (p.level === open && p.kind !== 'partition' && !(p.kind in ROOM_COLOR)) k.group.add(new THREE.LineSegments(new THREE.EdgesGeometry(p.geometry, 30), new THREE.LineBasicMaterial({ color: '#1c1c1c' })))
      add(p.geometry, p.kind === 'wall' || p.kind === 'slab' ? styled ? color('#57514b') : p.kind === 'wall' ? chosen('wall', color(WALL_COLOR)) : color('#c9a13e') : p.kind === 'basement' ? color('#9a9a9a', { transparent: true, opacity: 0.35 }) : color(p.kind === 'partition' ? '#efe9dc' : { ...ROOM_COLOR, ...SPACE_COLOR }[p.kind]))
    }
    for (const p of skin) add(partShape(model, p), chosen(p.material, k.mats[p.material]))

    const pts = site.points as [number, number][], xs = pts.map(p => p[0]), ys = pts.map(p => p[1]), cx = (Math.min(...xs) + Math.max(...xs)) / 2, cy = (Math.min(...ys) + Math.max(...ys)) / 2, reach = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys))
    const turn = pts.reduce((s, [x, y], i) => { const [a, b] = pts[(i + 1) % pts.length]; return s + x * b - a * y }, 0) < 0 ? -1 : 1
    add(prism([turn < 0 ? [...pts].reverse() : pts], -0.2, 0.17), k.mats.paving)
    add(new THREE.CircleGeometry(reach * 9 + 200, 48).rotateX(-Math.PI / 2).translate(cx, -0.25, -cy), color('#9b968c'))
    site.sides.forEach((s, i) => {
      if (!s.street) return
      const a = pts[i], b = pts[(i + 1) % pts.length], l = Math.hypot(b[0] - a[0], b[1] - a[1]), ux = (b[0] - a[0]) / l, uy = (b[1] - a[1]) / l, nx = uy * turn, ny = -ux * turn, w = s.streetWidth ?? 8, angle = Math.atan2(uy, ux)
      const strip = (from: number, wide: number, long: number, y: number, m: THREE.Material, shift = 0) => { const g = new THREE.BoxGeometry(long, 0.05, wide); g.rotateY(angle).translate((a[0] + b[0]) / 2 + nx * (from + wide / 2) + ux * shift, y, -((a[1] + b[1]) / 2 + ny * (from + wide / 2) + uy * shift)); add(g, m) }
      strip(1.6, Math.max(2, w - 3.2), l + reach * 6, -0.2, k.mats.asphalt); strip(0, 1.6, l, -0.08, k.mats.paving)
      for (let d = -reach * 1.5; d < reach * 1.5; d += 6) strip(w / 2 - 0.08, 0.16, 2.6, -0.16, k.mats.line, d)
      // Clipped shrubs, and a tree now and then, on the pavement edge
      for (let d = 2, n = 0; d < l - 1.5; d += 3.2, n++) {
        const x = a[0] + ux * d + nx * 0.75, y = a[1] + uy * d + ny * 0.75, put = (g: THREE.BufferGeometry, h: number, m: THREE.Material) => add(g.translate(x, h, -y), m)
        if (n % 4 === 3) { put(new THREE.CylinderGeometry(0.07, 0.1, 1.9, 6), 0.9, k.mats.trunk); for (const [dx, h, r] of [[0, 2.9, .85], [.5, 2.4, .6], [-.5, 2.5, .62], [.1, 3.5, .55]]) add(leaves(r, n + h).translate(x + dx, h, -y + dx * .6), k.mats.green) }
        else { put(new THREE.CylinderGeometry(0.34, 0.26, 0.45, 10), 0.15, k.mats.dark); put(leaves(0.42, n), 0.72, k.mats.green) }
      }
    })
    for (const [m, list] of bins) { const g = mergeGeometries(list); list.forEach(x => x.dispose()); const mesh = new THREE.Mesh(g, m), clearish = (m as THREE.MeshStandardMaterial).transparent; mesh.castShadow = !clearish && m !== k.mats.glow; mesh.receiveShadow = !clearish; k.group.add(mesh) }

    // Low evening sun on the entrance side
    const f = model.footprint, side = model.openings.find(o => o.kind === 'door')?.side ?? 0, a = f[side], b = f[(side + 1) % f.length], l = model.sides[side] || 1, ux = a ? (b[0] - a[0]) / l : 1, uy = a ? (b[1] - a[1]) / l : 0
    const sun = new THREE.DirectionalLight('#ffdcae', 3.1), far = Math.max(reach, model.areas.height) * 1.4
    sun.position.set(cx + (uy - ux * 0.9) * far, far * 0.95, -(cy + (-ux - uy * 0.9) * far)); sun.target.position.set(cx, 0, -cy); sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048); Object.assign(sun.shadow.camera, { left: -far, right: far, top: far, bottom: -far, far: far * 4 }); sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.04
    k.group.add(sun, sun.target, new THREE.HemisphereLight('#a9c6ea', '#6d6254', 0.55)); k.draw()
    box.current!.dataset.parts = String(parts.length + skin.length)
  }, [model, building, site, open])

  // Move the camera only when a view is asked for, so editing keeps the chosen angle
  const inside = open !== null
  useEffect(() => {
    const k = kit.current
    if (!k || !model.footprint.length) return
    const f = model.footprint, x = f.reduce((s, p) => s + p[0], 0) / f.length, y = f.reduce((s, p) => s + p[1], 0) / f.length, h = model.areas.height, i = face !== null && f[face] ? face : model.openings.find(o => o.kind === 'door')?.side ?? 0
    const a = f[i], b = f[(i + 1) % f.length], l = model.sides[i], u = [(b[0] - a[0]) / l, (b[1] - a[1]) / l], turnBy = face === null ? 0.62 : 0, dir = [u[1] + u[0] * turnBy, -u[0] + u[1] * turnBy], n = Math.hypot(...dir), size = Math.max(...model.sides, h * 1.25) * 1.5 + 19
    k.controls.target.set(x, h * 0.45, -y); k.camera.position.set(x + dir[0] / n * size, inside ? h + size * 0.75 : h * 0.4 + 1.5, -(y + dir[1] / n * size)); k.controls.update(); k.draw()
  }, [face, site, inside])
  return failed ? <p className="err" role="alert">{t('noWebgl')}</p> : <div ref={box} className="scene" role="img" aria-label={t('view3d')} data-testid="scene" />
}
/** Shared surfaces are kept; only shapes and one-off colours are released */
function clear(g: THREE.Group) { g.traverse(o => { const m = o as THREE.Mesh; m.geometry?.dispose(); const x = m.material as THREE.Material | undefined; if (x && (x.userData.own || o instanceof THREE.LineSegments)) x.dispose(); if (o instanceof THREE.DirectionalLight) o.dispose() }); g.clear() }
