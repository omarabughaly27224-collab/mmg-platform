import type { Material } from '@mmg/engine'
import * as THREE from 'three'
import { FACADE_COLOR } from './colors.ts'
import { asset } from './ui.tsx'

/** Surface patterns are painted here, so nothing has to be downloaded. One repeat covers `size` metres. */
function paint(size: number, draw: (c: CanvasRenderingContext2D, n: number, rnd: () => number) => void) {
  const n = 256, el = Object.assign(document.createElement('canvas'), { width: n, height: n }), c = el.getContext('2d')!
  let s = 11; const rnd = () => (s = s * 16807 % 2147483647) / 2147483647
  c.fillStyle = '#fff'; c.fillRect(0, 0, n, n); draw(c, n, rnd)
  const t = new THREE.CanvasTexture(el); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(1 / size, 1 / size); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8
  return t
}
const speckle = (c: CanvasRenderingContext2D, n: number, rnd: () => number, count: number, dark: number, w: number, h: number) => { for (let i = 0; i < count; i++) { c.fillStyle = `rgba(0,0,0,${rnd() * dark})`; c.fillRect(rnd() * n, rnd() * n, rnd() * w + 1, rnd() * h + 1) } }

export function makeMaterials() {
  const std = (color: string, roughness: number, metalness: number, o: THREE.MeshStandardMaterialParameters = {}) => new THREE.MeshStandardMaterial({ color, roughness, metalness, ...o })
  const concrete = paint(3, (c, n, r) => speckle(c, n, r, 5200, 0.045, 9, 4)), brick = paint(1, (c, n) => { for (let y = 0; y < n; y += 16) { c.fillStyle = 'rgba(0,0,0,.45)'; c.fillRect(0, y, n, 3); c.fillStyle = 'rgba(255,255,255,.12)'; c.fillRect(0, y + 3, n, 2) } }), wood = paint(1, (c, n, r) => speckle(c, n, r, 500, 0.16, 3, 120)), stone = paint(1.8, (c, n, r) => { speckle(c, n, r, 1500, 0.06, 7, 4); for (let y = 0; y < 4; y++) for (let x = 0; x < 2; x++) { const u = x * n / 2 + y % 2 * n / 4, v = y * n / 4; c.fillStyle = `rgba(0,0,0,${r() * 0.13})`; c.fillRect(u, v, n / 2, n / 4); if (u + n / 2 > n) c.fillRect(u - n, v, n / 2, n / 4); c.fillStyle = 'rgba(0,0,0,.4)'; c.fillRect(u, v, 3, n / 4); c.fillRect(0, v, n, 3) } }), rough = paint(6, (c, n, r) => speckle(c, n, r, 5000, 0.13, 3, 3))
  // A room seen through glass: bright ceiling, curtain at one side, furniture as dark shapes
  const room = paint(1, (c, n, r) => {
    const g = c.createLinearGradient(0, n, 0, 0); g.addColorStop(0, '#3a2413'); g.addColorStop(.35, '#8a5a2c'); g.addColorStop(.8, '#e0a45c'); g.addColorStop(.93, '#fff0cf'); g.addColorStop(1, '#c98f4b')
    c.fillStyle = g; c.fillRect(0, 0, n, n)
    c.fillStyle = 'rgba(255,240,215,.35)'; for (let x = 0; x < n * .3; x += 9) c.fillRect(x, 12, 5, n)
    c.fillStyle = 'rgba(25,14,8,.75)'; for (let i = 0; i < 5; i++) { const h = n * (.12 + r() * .22); c.fillRect(n * (.32 + i * .13), n - h, n * .1, h) }
    c.fillStyle = 'rgba(255,225,170,.9)'; for (const x of [.42, .62, .82]) { c.beginPath(); c.arc(n * x, n * .2, 6, 0, 7); c.fill() }
  })
  const logo = new THREE.TextureLoader().load(asset('logo.png')); logo.colorSpace = THREE.SRGBColorSpace
  const C = FACADE_COLOR
  return {
    concrete: std(C.concrete, 0.85, 0, { map: concrete }), dark: std(C.dark, 0.5, 0.35), brick: std(C.brick, 0.75, 0.05, { map: brick }), wood: std(C.wood, 0.6, 0, { map: wood }), white: std(C.white, 0.4, 0), metal: std(C.metal, 0.4, 0.7),
    glass: std(C.glass, 0.07, 0.85, { envMapIntensity: 1.5 }), lit: std('#1d1510', 0.08, 0.5, { emissive: '#ffffff', emissiveMap: room, emissiveIntensity: 1 }), rail: std('#a9c4d4', 0.05, 0.4, { transparent: true, opacity: 0.35, depthWrite: false }),
    glow: std('#ffcf8a', 1, 0, { emissive: '#ffb347', emissiveIntensity: 3.2 }), green: std(C.green, 0.95, 0), sign: new THREE.MeshBasicMaterial({ map: logo, transparent: true, color: new THREE.Color(2.2, 1.75, 1.15), side: THREE.DoubleSide, toneMapped: false }),
    // Surfaces a user can put on any part, together with concrete, brick and wood
    smooth: std('#ffffff', 0.7, 0), stone: std('#ffffff', 0.8, 0, { map: stone }), steel: std('#ffffff', 0.35, 0.75),
    asphalt: std('#4b4c4f', 0.95, 0, { map: rough }), paving: std('#a5a099', 0.9, 0, { map: rough }), line: std('#e9e6da', 0.9, 0), trunk: std('#4a3626', 1, 0),
  } satisfies Record<Material | 'smooth' | 'stone' | 'steel' | 'asphalt' | 'paving' | 'line' | 'trunk', THREE.Material>
}
/** Early evening: deep blue above, pale warm horizon */
export function sky() {
  const el = Object.assign(document.createElement('canvas'), { width: 4, height: 512 }), c = el.getContext('2d')!, g = c.createLinearGradient(0, 0, 0, 512)
  for (const [at, color] of [[0, '#234a7d'], [.32, '#4a78ab'], [.47, '#a9c2d8'], [.505, '#dcd3c6'], [.56, '#8f8d8a'], [1, '#5d5c5a']] as const) g.addColorStop(at, color)
  c.fillStyle = g; c.fillRect(0, 0, 4, 512)
  const t = new THREE.CanvasTexture(el); t.colorSpace = THREE.SRGBColorSpace; t.mapping = THREE.EquirectangularReflectionMapping
  return t
}
