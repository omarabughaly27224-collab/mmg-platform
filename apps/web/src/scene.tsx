import type { Model } from '@mmg/engine'
import type { SiteInput } from '@mmg/schema'
import { useEffect, useRef, useState } from 'react'
import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { SPACE_COLOR } from './colors.ts'
import { prism, solids } from './solid.ts'
import { t } from './text.ts'

const COLOR = { ...SPACE_COLOR, wall: '#efe6d2', slab: '#c9a13e', basement: '#9a9a9a', glass: '#27435e', door: '#5a3a1c' } as const
type Kit = { renderer: THREE.WebGLRenderer; scene: THREE.Scene; camera: THREE.PerspectiveCamera; controls: OrbitControls; group: THREE.Group; draw: () => void }

/** `face` turns the camera to one side of the building; null gives the corner view */
export default function Scene({ model, site, open, face }: { model: Model; site: SiteInput; open: number | null; face: number | null }) {
  const box = useRef<HTMLDivElement>(null), kit = useRef<Kit>(null), [failed, setFailed] = useState(false)
  useEffect(() => {
    const el = box.current!
    let renderer: THREE.WebGLRenderer
    try { renderer = new THREE.WebGLRenderer({ antialias: true }) } catch { setFailed(true); return }
    renderer.setPixelRatio(Math.min(2, devicePixelRatio)); renderer.shadowMap.enabled = true
    const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(40, 1, 0.5, 5000), controls = new OrbitControls(camera, renderer.domElement), group = new THREE.Group()
    scene.background = new THREE.Color('#dfe7ee'); scene.add(group, new THREE.HemisphereLight('#ffffff', '#b8ab8c', 1.7))
    controls.maxPolarAngle = Math.PI * 0.95
    const draw = () => renderer.render(scene, camera), size = () => { const w = el.clientWidth, h = el.clientHeight; if (!w || !h) return; renderer.setSize(w, h); camera.aspect = w / h; camera.updateProjectionMatrix(); draw() }
    controls.addEventListener('change', draw)
    const ro = new ResizeObserver(size); ro.observe(el); el.append(renderer.domElement); kit.current = { renderer, scene, camera, controls, group, draw }
    return () => { ro.disconnect(); controls.dispose(); clear(group); renderer.dispose(); renderer.domElement.remove(); kit.current = null }
  }, [])

  useEffect(() => {
    const k = kit.current
    if (!k) return
    clear(k.group)
    const mat = (color: string, o: THREE.MeshLambertMaterialParameters = {}) => new THREE.MeshLambertMaterial({ color, ...o }), add = (g: THREE.BufferGeometry, m: THREE.Material, shadow = true) => { const x = new THREE.Mesh(g, m); x.castShadow = x.receiveShadow = shadow; k.group.add(x); return x }
    const parts = solids(model, open), mats = new Map<string, THREE.Material>()
    for (const p of parts) {
      if (!mats.has(p.kind)) mats.set(p.kind, mat(COLOR[p.kind], p.kind === 'basement' ? { transparent: true, opacity: 0.35 } : {}))
      add(p.geometry, mats.get(p.kind)!, p.kind !== 'basement')
      if (p.level === open && p.geometry.type === 'ExtrudeGeometry') k.group.add(new THREE.LineSegments(new THREE.EdgesGeometry(p.geometry, 30), new THREE.LineBasicMaterial({ color: '#1c1c1c' })))
    }
    const xs = site.points.map(p => p[0]), ys = site.points.map(p => p[1]), cx = (Math.min(...xs) + Math.max(...xs)) / 2, cy = (Math.min(...ys) + Math.max(...ys)) / 2, reach = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys))
    // The plot itself; see-through when basements are shown
    const deep = model.floors.some(f => f.level < 0), ring = model.site.area && site.points.reduce((s, [x, y], i) => { const [a, b] = site.points[(i + 1) % site.points.length]; return s + x * b - a * y }, 0) < 0 ? [...site.points].reverse() : site.points
    add(prism([ring as [number, number][]], -0.25, 0.2), mat('#b9c7a3', deep ? { transparent: true, opacity: 0.55 } : {}))
    site.sides.forEach((s, i) => {
      if (!s.street) return
      const a = site.points[i], b = site.points[(i + 1) % site.points.length], l = Math.hypot(b[0] - a[0], b[1] - a[1]), turn = ring === site.points ? 1 : -1, w = s.streetWidth ?? 8, nx = (b[1] - a[1]) / l * turn, ny = -(b[0] - a[0]) / l * turn
      const g = new THREE.BoxGeometry(l + w, 0.1, w); g.rotateY(Math.atan2(b[1] - a[1], b[0] - a[0])); g.translate((a[0] + b[0]) / 2 + nx * w / 2, -0.3, -((a[1] + b[1]) / 2 + ny * w / 2)); add(g, mat('#7d7d7d'), false)
    })
    const sun = new THREE.DirectionalLight('#fff6e0', 2.2), h = model.areas.height, far = Math.max(reach, h) * 1.4
    sun.position.set(cx - far * .7, far * 1.5, -cy + far); sun.target.position.set(cx, 0, -cy); sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048); Object.assign(sun.shadow.camera, { left: -far, right: far, top: far, bottom: -far, far: far * 4 }); sun.shadow.bias = -0.0005; sun.shadow.normalBias = 0.05
    k.group.add(sun, sun.target); k.draw()
    box.current!.dataset.parts = String(parts.length)
  }, [model, site, open])

  // Move the camera only when the view is asked for or the plot changes, so editing keeps the chosen angle
  useEffect(() => {
    const k = kit.current
    if (!k || !model.footprint.length) return
    const f = model.footprint, x = f.reduce((s, p) => s + p[0], 0) / f.length, y = f.reduce((s, p) => s + p[1], 0) / f.length, h = model.areas.height, size = Math.max(...model.sides, h) * 1.9 + 14
    let dir: [number, number] = [0.75, -1]
    if (face !== null && f[face]) { const a = f[face], b = f[(face + 1) % f.length], l = model.sides[face]; dir = [(b[1] - a[1]) / l, -(b[0] - a[0]) / l] }
    const n = Math.hypot(...dir)
    k.controls.target.set(x, h * 0.42, -y); k.camera.position.set(x + dir[0] / n * size, face === null ? h * 0.5 + size * 0.62 : h * 0.5, -(y + dir[1] / n * size)); k.controls.update(); k.draw()
  }, [face, site])
  return failed ? <p className="err" role="alert">{t('noWebgl')}</p> : <div ref={box} className="scene" role="img" aria-label={t('view3d')} data-testid="scene" />
}
function clear(g: THREE.Group) { g.traverse(o => { const m = o as THREE.Mesh; m.geometry?.dispose(); if (m.material) (Array.isArray(m.material) ? m.material : [m.material]).forEach(x => x.dispose()); if (o instanceof THREE.DirectionalLight) o.dispose() }); g.clear() }
