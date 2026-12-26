// Facade compositions taken from MMG's own Wesal, Azha and 9Hub pictures. Elevations and 3D both draw these parts.
// Projections are decoration: they are not counted in any area.
import type { BuildingInput } from '@mmg/schema'
import type { Model } from './building.ts'

export type Material = 'concrete' | 'dark' | 'brick' | 'wood' | 'white' | 'glass' | 'lit' | 'rail' | 'metal' | 'glow' | 'green' | 'sign'
/** A box on one side of the building. `along` runs from the side's first corner, `out` is the distance from the wall. */
export type Part = { material: Material; side: number; along: number; width: number; bottom: number; height: number; out: number; depth: number; round?: true }
export const MAX_PROJECTION = 1.5, MAX_PARAPET = 1.6

export function facade(m: Model, b: BuildingInput): Part[] {
  const style = b.style ?? 'wesal', parts: Part[] = []
  if (style === 'plain' || !m.valid) return parts
  const entrance = m.openings.find(o => o.kind === 'door')
  m.walls.forEach(({ length: L, block }, side) => {
    const k = m.blocks[block], base = block ? k.bottom : b.groundHeight, top = k.top, upper = m.floors.filter(f => f.level > 0 && f.level >= k.from && f.level <= k.to)
    const put = (material: Material, along: number, width: number, bottom: number, height: number, out: number, depth: number, round?: true) => { const from = Math.max(0, along), to = Math.min(L, along + width); if (to - from > 0.02 && height > 0.02) parts.push({ material, side, along: from, width: to - from, bottom, height, out, depth, ...(round && { round }) }) }
    /** Glass with thin bars; a fixed pattern of rooms has its lights on */
    const glass = (u: number, w: number, z: number, h: number, out = 0.02, lit?: boolean) => {
      const n = Math.max(1, Math.round(w / 1.4)), p = w / n
      for (let i = 0; i < n; i++) put(lit ?? (Math.floor(z) * 7 + side * 5 + Math.floor(u) * 3 + i) % 5 === 0 ? 'lit' : 'glass', u + i * p, p, z, h, out, 0.05)
      for (let i = 0; i <= n; i++) put('metal', u + Math.min(i * p, w - 0.06), 0.06, z, h, out, 0.11)
      put('metal', u, w, z, 0.07, out, 0.11); put('metal', u, w, z + h - 0.07, 0.07, out, 0.11)
    }
    const slats = (u: number, w: number, z: number, h: number, out = 0.02) => { const n = Math.max(1, Math.floor(w / 0.24)), p = w / n; for (let i = 0; i < n; i++) put('wood', u + i * p + p * 0.2, p * 0.55, z, h, out, 0.16) }
    const frame = (u: number, w: number, z: number, h: number, t: number, depth: number, material: Material = 'dark') => { put(material, u, t, z, h, 0, depth); put(material, u + w - t, t, z, h, 0, depth); put(material, u + t, w - 2 * t, z, t, 0, depth); put(material, u + t, w - 2 * t, z + h - t, t, 0, depth) }
    const balcony = (u: number, w: number, z: number, depth: number, floor: number) => {
      put('dark', u, w, z - 0.12, 0.22, 0, depth); put('glow', u + 0.1, w - 0.2, z - 0.16, 0.04, depth - 0.2, 0.06)
      put('rail', u, w, z + 0.1, 0.85, depth - 0.05, 0.04); put('metal', u, w, z + 0.95, 0.06, depth - 0.07, 0.07)
      if ((floor + side + Math.floor(u)) % 3 !== 0) put('green', u + w * 0.12, w * 0.45, z + 0.1, 0.55, depth - 0.45, 0.32)
    }
    const balconies = (u: number, w: number, depth: number) => { for (const f of upper) { glass(u, w, f.bottom + 0.1, f.height - 0.45); balcony(u, w, f.bottom, depth, f.level) } }
    const brickWindows = (u: number, w: number, extra: number, out = 0.35) => { put('brick', u, w, base, top + extra - base, 0, out); const g = Math.min(w * 0.68, 2.4), a = u + (w - g) / 2; for (const f of upper) { put('dark', a - 0.14, g + 0.28, f.bottom + 0.45, f.height - 0.85, 0, out + 0.16); glass(a, g, f.bottom + 0.59, f.height - 1.13, out + 0.17) } }
    const sign = (u: number, w: number, z: number, out: number) => { const s = Math.min(w * 0.75, 3.8); if (s > 1.4 && !block) put('sign', u + (w - s) / 2, s, z, s * 51 / 160, out, 0.05) }

    // Ground floor: shops and lobbies are full glass with the lights on, homes get a stone base with windows
    const isDoor = entrance?.side === side
    if (L >= 2.5 && !block) {
      const n = Math.max(1, Math.round(L / 4.4)), p = L / n, open = b.groundUse !== 'units'
      for (let i = 0; i < n; i++) {
        put(open ? 'dark' : 'concrete', i * p - (i ? 0.3 : 0), i ? 0.6 : 0.3, 0, base, 0, 0.45)
        const u = i * p + 0.3, w = p - 0.6, here = isDoor && entrance!.from >= i * p && entrance!.from < (i + 1) * p
        if (open || here) { glass(u, w, 0.15, base - 0.95, 0.04, true); if (here) { put('dark', u + w / 2 - 1.1, 2.2, 0, 2.6, 0.1, 0.12); glass(u + w / 2 - 0.95, 1.9, 0.05, 2.4, 0.23, true); put('dark', u + w / 2 - 1.8, 3.6, 2.75, 0.18, 0, 1.4) } }
        else { put('concrete', u, w, 0, 0.9, 0, 0.2); put('concrete', u, w, base - 1, 1, 0, 0.2); glass(u, w, 0.9, base - 1.9, 0.04) }
        if (open) put('metal', u, w, base - 0.8, 0.3, 0, 0.2)
      }
      put('dark', L - 0.3, 0.3, 0, base, 0, 0.45); put('dark', 0, L, base - 0.45, 0.45, 0, 1); put('glow', 0.1, L - 0.2, base - 0.5, 0.05, 0.8, 0.08)
    }
    if (!upper.length) { put('dark', 0, L, top, 0.8, 0, 0.3); return }
    if (L < 5) { brickWindows(0, L, 0.6, 0.2); return }

    if (style === 'wesal') {
      const small = L < 13, a = small ? 0 : L * 0.2, c = small ? L * 0.36 : L * 0.15, d = small ? 0 : L * 0.27, p = L - a - c - d
      if (a) { balconies(0.5, a - 1, 0.95); frame(0, a, base, top + 0.5 - base, 0.5, 1.3) }
      brickWindows(a, c, 0.8)
      // The tall light portal, with a deep slot of slats and glass
      const u = a + c, slot = u + p * 0.3, w = p * 0.58, head = top - 0.5
      put('concrete', u, p * 0.3, base, top + 1.3 - base, 0, 0.95); put('concrete', slot + w, p * 0.12, base, top + 1.3 - base, 0, 0.95); put('concrete', slot, w, head, top + 1.3 - head, 0, 0.95)
      put('dark', slot, 0.12, base, head - base, 0, 0.97); put('dark', slot, w, head - 0.12, 0.12, 0, 0.97)
      for (const f of upper) { const h = Math.min(f.height, head - f.bottom - 0.12); glass(slot + 0.12, w * 0.4, f.bottom + 0.35, h - 0.35); put('brick', slot + 0.12, w * 0.4, f.bottom, 0.35, 0, 0.18); glass(slot + w * 0.72, w * 0.28, f.bottom + 0.1, h - 0.1); balcony(slot + w * 0.72, w * 0.28, f.bottom, 0.85, f.level) }
      slats(slot + 0.12 + w * 0.4, w * 0.72 - w * 0.4 - 0.12, base, head - base - 0.12, 0.3); put('glow', slot + 0.13, 0.05, base, head - base - 0.12, 0.3, 0.06)
      sign(u, p, head + 0.35, 0.97)
      if (d) { balconies(u + p, d - 0.5, 1.05); put('dark', L - 0.5, 0.5, base, top + 0.5 - base, 0, 1.3); put('dark', u + p, d - 0.5, top, 0.5, 0, 1.3) }
    } else if (style === 'azha') {
      type Bay = [('balcony' | 'pier' | 'brick' | 'curtain' | 'fin' | 'glow'), number]
      const list: Bay[] = L < 13 ? [['brick', 2.2], ['glow', 0.12], ['pier', 1.4], ['curtain', 2.2], ['fin', 0.5]] : [['balcony', 2.8], ['pier', 1], ['brick', 1.9], ['glow', 0.12], ['pier', 2], ['curtain', 2.4], ['fin', 0.45], ['glow', 0.12], ['brick', 1.9], ['fin', 0.45], ['pier', 1.3], ['balcony', 2.8]]
      const k = L / list.reduce((s, x) => s + x[1], 0); let u = 0
      for (const [kind, size] of list) {
        const w = size * k
        if (kind === 'balcony') { balconies(u, w, 1); put('dark', u, w, top, 0.55, 0, 1.25) }
        if (kind === 'pier') { put('concrete', u, w, base, top + 1.4 - base, 0, 0.85); if (w > 1.6) for (const f of upper) glass(u + w * 0.62, w * 0.2, f.bottom, f.height, 0.86) }
        if (kind === 'brick') brickWindows(u, w, 0.4)
        if (kind === 'curtain') { glass(u, w, base, top + 0.5 - base, 0.5); for (const f of upper) put('metal', u, w, f.bottom - 0.05, 0.1, 0.5, 0.14) }
        if (kind === 'fin') put('dark', u, w, base, top + 1.1 - base, 0, 1.25)
        if (kind === 'glow') { put('dark', u, w, base, top - base, 0, 0.3); put('glow', u + w / 2 - 0.035, 0.07, base + 0.2, top - base - 0.4, 0.3, 0.05) }
        u += w
      }
      const at = list.findIndex((x, i) => x[0] === 'pier' && x[1] === Math.max(...list.filter(y => y[0] === 'pier').map(y => y[1])) && i > 0), before = list.slice(0, at).reduce((s, x) => s + x[1], 0) * k
      sign(before, list[at][1] * k, top + 0.2, 0.87)
    } else {
      // 9Hub: a dark rounded frame, full glass behind, and curved white balconies that shift from floor to floor
      const mid = L * 0.4, gap = Math.min(1.6, L * 0.08)
      for (const f of upper) {
        glass(0.5, mid - 0.5, f.bottom, f.height); glass(mid + gap, L - mid - gap - 0.5, f.bottom, f.height)
        for (const [s, w] of [[mid * 0.42, 1.1], [mid + gap + (L - mid - gap) * 0.3, 1.1], [mid + gap + (L - mid - gap) * 0.72, 1.1]]) slats(s, w, f.bottom, f.height, 0.16)
        put('dark', 0.4, mid - 0.4, f.bottom - 0.15, 0.32, 0, 1.15, true); put('glow', 0.7, mid - 1, f.bottom - 0.19, 0.05, 0.95, 0.08); put('rail', 0.7, mid - 1, f.bottom + 0.17, 0.75, 1.05, 0.04); put('green', 1 + (f.level % 2) * mid * 0.35, mid * 0.25, f.bottom + 0.17, 0.5, 0.65, 0.35)
        const u = mid + gap, w = L - u - 0.2, cut = f.level % 2 ? 0.52 : 0.4, one = w * cut - 0.25
        for (const [s, len] of [[u, one], [u + one + 0.5, w - one - 0.5]]) { put('white', s, len, f.bottom - 0.2, 0.75, 0, 1.4, true); put('glow', s + 0.4, len - 0.8, f.bottom - 0.25, 0.05, 1.1, 0.08); put('green', s + len * 0.3, len * 0.3, f.bottom + 0.55, 0.4, 0.85, 0.35) }
      }
      slats(mid, gap, base, top - base, 0.02); put('dark', 0, 0.4, base - 0.2, top + 0.6 - base, 0, 1.2); put('dark', L - 0.2, 0.2, base - 0.2, top + 0.6 - base, 0, 1.2)
      put('dark', 0, L, top - 0.1, 0.75, 0, 1.45, true); put('glow', 0.4, L - 0.8, top - 0.15, 0.05, 1.2, 0.08)
      sign(L * 0.62, L * 0.36, top + 0.68, 1.2)
    }
    put('dark', 0, L, top, 0.5, -0.25, 0.25)
  })
  return parts
}
