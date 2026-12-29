import { z } from 'zod'

// The browser security policy forbids generated code, which zod otherwise probes for
z.config({ jitless: 'document' in globalThis })

// Permission catalogue. It lives in code because each one is enforced by code.
export const PERMISSIONS = [
  'projects:view', 'projects:edit', 'designs:view', 'designs:edit', 'finance:view', 'finance:edit',
  'proposals:approve', 'users:manage', 'audit:view',
] as const
export type Permission = (typeof PERMISSIONS)[number]
export const permission = z.enum(PERMISSIONS)

export const STAGES = ['land', 'feasibility', 'design', 'permit', 'construction', 'handover', 'closed'] as const
export const TYPES = ['residential', 'commercial', 'administrative', 'medical', 'mixed'] as const
export const STATUSES = ['active', 'on_hold', 'archived'] as const

const name = z.string().trim().min(2).max(120)
export const password = z.string().min(10).max(128)
export const id = z.object({ id: z.string().min(1).max(64) })

export const setupInput = z.strictObject({ name, email: z.email().max(200), password })
export const userCreate = z.strictObject({ name, email: z.email().max(200), password, roleId: z.uuid() })
export const userUpdate = z.strictObject({ name: name.optional(), roleId: z.uuid().optional(), active: z.boolean().optional() })
export const passwordReset = z.strictObject({ password })
export const roleInput = z.strictObject({ name, permissions: z.array(permission).max(PERMISSIONS.length) })
export const projectInput = z.strictObject({
  code: z.string().trim().toUpperCase().regex(/^[A-Z0-9]{2,8}$/),
  name,
  location: z.string().trim().max(200).default(''),
  type: z.enum(TYPES),
  stage: z.enum(STAGES),
  status: z.enum(STATUSES).default('active'),
})
export const projectUpdate = projectInput.extend({ version: z.int().positive() })
const metres = (max: number) => z.number().min(0).max(max)
export const siteInput = z.strictObject({
  points: z.array(z.tuple([z.number().min(-5000).max(5000), z.number().min(-5000).max(5000)])).min(3).max(60),
  sides: z.array(z.strictObject({ street: z.boolean(), streetWidth: z.number().positive().max(200).nullable(), setback: metres(500) })).min(3).max(60),
  statedArea: z.number().positive().max(25_000_000).nullable(),
  north: z.number().min(0).max(360), // degrees clockwise from the top of the drawing
  usage: z.enum(TYPES),
  rules: z.strictObject({
    coverage: z.number().positive().max(100).nullable(), // percent of the plot
    far: z.number().positive().max(50).nullable(),
    maxFloors: z.int().positive().max(200).nullable(),
    maxHeight: z.number().positive().max(900).nullable(),
    groundHeight: z.number().min(2).max(20),
    floorHeight: z.number().min(2).max(20),
    areaPerParking: z.number().positive().max(10_000).nullable(), // built m² for one parking space
    source: z.string().trim().max(300), // the official document the limits come from
    notes: z.string().trim().max(2000),
  }),
})
export type SiteInput = z.infer<typeof siteInput>


/** Facade looks taken from MMG's own projects. Designs saved before this existed have none, and get the first one. */
export const STYLES = ['wesal', 'azha', 'hub', 'plain'] as const
/** Facade parts whose look can be chosen. `wall` is only in the plain style. */
export const FACADE_PARTS = ['wall', 'concrete', 'brick', 'wood', 'dark', 'white', 'glass'] as const
export type FacadePart = (typeof FACADE_PARTS)[number]
export const FINISHES = ['smooth', 'concrete', 'stone', 'brick', 'wood', 'metal'] as const
/** Colour and surface of facade parts, kept for each style. What is missing keeps the style's own look. */
const look = z.strictObject({ color: z.string().regex(/^#[0-9a-f]{6}$/).optional(), finish: z.enum(FINISHES).optional() })
export type Look = z.infer<typeof look>
const looks = z.partialRecord(z.enum(STYLES), z.partialRecord(z.enum(FACADE_PARTS), look))
export const GROUND_USES = ['units', 'shops', 'services'] as const
/** Wanted area of each unit on a floor, in m². Real areas follow the space there is. */
const unitMix = z.array(z.number().min(15).max(5000)).min(1).max(24).optional()
/** Unit places: for each stretch of corridor, the units along it in order, counted from 0. Ignored when it does not name every unit once. */
const arrange = z.array(z.array(z.int().min(0).max(23)).max(24)).max(12).optional()
/** Where a core stands: how far along the corridor (0 to 1) and on which side of it */
export const corePlace = z.strictObject({ along: z.number().min(0).max(1), up: z.boolean() })
export type CorePlace = z.infer<typeof corePlace>
export const ROOMS = ['living', 'master', 'bed', 'kitchen', 'bath', 'entry', 'hall', 'store', 'maid', 'office'] as const
export type RoomKind = (typeof ROOMS)[number]
/** A unit is one room, or a wall with a part on each side; parts are numbered by their place in the list.
 *  A wall across ('u') or along ('t') the corridor stands at a share of the unit's box. */
const roomNode = z.union([z.strictObject({ kind: z.enum(ROOMS) }), z.strictObject({ cut: z.enum(['u', 't']), at: z.number().min(0.02).max(0.98), a: z.int().min(1).max(62), b: z.int().min(1).max(62) })])
export type RoomNode = z.infer<typeof roomNode>
const share = z.number().min(-0.05).max(1.05)
export const roomPlan = z.strictObject({
  nodes: z.array(roomNode).min(1).max(63), // a flat list, so a request cannot nest without end
  doors: z.array(z.strictObject({ x: share, y: share })).max(40).optional(), // none given: doors are placed automatically
}).refine(p => { const used = p.nodes.flatMap((n, i) => 'cut' in n ? [n.a > i ? n.a : -1, n.b > i ? n.b : -1] : []); return used.length === p.nodes.length - 1 && new Set(used).size === used.length && used.every(i => i > 0 && i < p.nodes.length) }, { path: ['nodes'] })
export type RoomPlan = z.infer<typeof roomPlan>
const rooms = z.record(z.string().regex(/^\d{1,2}$/), roomPlan).optional() // by unit, counted from 0
/** A group of floors that differs from the typical floor. `cover` is its share of the building's footprint, in percent. */
export const floorGroup = z.strictObject({ from: z.int().min(1).max(199), to: z.int().min(1).max(199), cover: z.number().min(10).max(100), units: z.int().min(1).max(24), mix: unitMix, arrange, rooms })
  .refine(g => g.from <= g.to, { path: ['to'] })
/** An air shaft. Its middle is given as shares of the building's length and depth, its size in metres. */
export const shaft = z.strictObject({ along: z.number().min(0).max(1), across: z.number().min(0).max(1), width: z.number().min(0.5).max(20), depth: z.number().min(0.5).max(20) })
export type Shaft = z.infer<typeof shaft>
export type FloorGroup = z.infer<typeof floorGroup>
export const buildingInput = z.strictObject({
  /** Share of the largest footprint the limits allow, in percent. Ignored when `outline` is set */
  cover: z.number().min(10).max(100),
  /** Footprint drawn by hand, in plot coordinates */
  outline: z.array(z.tuple([z.number().min(-5000).max(5000), z.number().min(-5000).max(5000)])).min(3).max(60).nullable(),
  floors: z.int().min(1).max(200), // above ground, ground floor included
  basements: z.int().min(0).max(6),
  groundHeight: z.number().min(2).max(20),
  floorHeight: z.number().min(2).max(20),
  basementHeight: z.number().min(2).max(10),
  basementExtent: z.enum(['footprint', 'plot']),
  units: z.int().min(1).max(24), // on each typical floor
  groundUse: z.enum(GROUND_USES),
  shops: z.int().min(1).max(24),
  coreWidth: z.number().min(2).max(40),
  coreDepth: z.number().min(2).max(40),
  corridor: z.number().min(1).max(6),
  areaPerSpace: z.number().min(12).max(100), // basement m² for each parking space, ramps and aisles included
  windowWidth: z.number().min(0.5).max(6),
  windowHeight: z.number().min(0.5).max(6),
  bay: z.number().min(1).max(12), // distance between window centres
  style: z.enum(STYLES).optional(),
  looks: looks.optional(),
  mix: unitMix, // replaces `units` on typical floors
  arrange, rooms,
  coreAt: corePlace.optional(), // none: as near the middle as it fits
  cores: z.array(corePlace).max(4).optional(), // further stair and lift cores
  corridorAt: z.number().min(15).max(85).optional(), // percent of the floor on the first side of the corridor
  crossings: z.array(z.number().min(0.02).max(0.98)).max(4).optional(), // corridors across the main one, as shares of its length
  shafts: z.array(shaft).max(16).optional(), // open from the ground floor to the sky
  groups: z.array(floorGroup).max(10).optional(), // where two overlap, the later one counts
})
export type BuildingInput = z.infer<typeof buildingInput>

export const MONEY = ['land', 'buildAbove', 'buildBelow', 'finishing', 'contingency', 'design', 'marketing', 'other', 'priceUnit', 'priceShop', 'priceSpace'] as const
export const SOURCES = ['actual', 'assumption', 'estimate'] as const
const money = z.number().min(0).max(1e12).nullable(), percent = z.number().min(0).max(100).nullable()
const values = { land: money, buildAbove: money, buildBelow: money, finishing: money, contingency: percent, design: percent, marketing: percent, other: money, priceUnit: money, priceShop: money, priceSpace: money }
const months = (min: number) => z.int().min(min).max(240).nullable()
/** Dates in months from today, month 0. Everything is null until the user enters it. */
export const scheduleInput = z.strictObject({
  landMonths: months(1), startMonth: months(0), buildMonths: months(1), salesStart: months(0), salesMonths: months(1),
  down: percent, atHandover: percent, instalmentMonths: months(1), discount: percent,
}).refine(s => (s.down ?? 0) + (s.atHandover ?? 0) <= 100, { path: ['atHandover'] })
export type Schedule = z.infer<typeof scheduleInput>
export const emptySchedule = (): Schedule => ({ landMonths: null, startMonth: null, buildMonths: null, salesStart: null, salesMonths: null, down: null, atHandover: null, instalmentMonths: null, discount: null })
export const financeInput = z.strictObject({
  values: z.strictObject(values), // null means not known yet, which is different from zero
  sources: z.strictObject(Object.fromEntries(MONEY.map(k => [k, z.enum(SOURCES)])) as Record<(typeof MONEY)[number], z.ZodEnum<{ actual: 'actual'; assumption: 'assumption'; estimate: 'estimate' }>>),
  notes: z.string().trim().max(2000),
  schedule: scheduleInput.optional(), // figures saved before cash flow existed have none
})
export type FinanceInput = z.infer<typeof financeInput>
export const emptyFinance = (): FinanceInput => ({ values: Object.fromEntries(MONEY.map(k => [k, null])) as FinanceInput['values'], sources: Object.fromEntries(MONEY.map(k => [k, 'assumption'])) as FinanceInput['sources'], notes: '' })

export const proposalCreate = z.strictObject({ name, building: buildingInput })
export const generateInput = z.strictObject({ names: z.strictObject({ max: name, premium: name, usage: name, court: name }) }) // names in the user's language
export const proposalSave = z.strictObject({ name, building: buildingInput, version: z.int().positive(), useLatestPlot: z.boolean().default(false) })
export const listQuery = z.object({ deleted: z.literal('1').optional() })
export const removeInput = z.strictObject({ removed: z.boolean() })
export const exportQuery = z.object({ format: z.enum(['dxf', 'ifc']) })
export const financeSave = z.strictObject({ input: financeInput, version: z.int().min(0) })
export const restoreInput = z.strictObject({ to: z.int().positive(), version: z.int().positive() })
export const versionOnly = z.strictObject({ version: z.int().positive() })
export const decisionInput = z.strictObject({ decision: z.enum(['approved', 'returned', 'rejected']), comment: z.string().trim().max(2000), version: z.int().positive() })
  .refine(d => d.decision === 'approved' || d.comment.length > 0, { path: ['comment'] })
export type ProposalStatus = 'draft' | 'submitted' | 'approved' | 'returned' | 'rejected'
/** Who made the design: a person, the rule-based generator, AI, or a person changing a generated one */
export type Origin = 'human' | 'rules' | 'ai' | 'modified'

export const NOTICES = ['approval_request', 'decision', 'proposal_new', 'design_changed', 'finance_changed', 'project_status'] as const
export type NoticeKind = (typeof NOTICES)[number]
export const noticeSettings = z.strictObject({ off: z.array(z.enum(NOTICES)).max(NOTICES.length) })

/** version 0 means the project has no saved plot yet */
export const siteSave = z.strictObject({ input: siteInput, version: z.int().min(0) })

export const auditQuery = z.object({ before: z.coerce.number().int().positive().optional(), limit: z.coerce.number().int().min(1).max(200).default(50) })

export type Role = { id: string; name: string; permissions: Permission[] }
export type User = { id: string; name: string; email: string; roleId: string; active: boolean }
export type Project = z.infer<typeof projectInput> & { id: string; version: number; updatedAt: string }
export type AuditEntry = { id: number; at: string; userEmail: string; action: string; entity: string; entityId: string; details: unknown }

// Feature labels. "implemented" is allowed only when the acceptance tests of the feature pass.
export type FeatureStatus = 'implemented' | 'partial' | 'simulated' | 'planned'
export const FEATURES: { key: string; status: FeatureStatus; milestone: string }[] = [
  { key: 'dashboard', status: 'implemented', milestone: 'M6' },
  { key: 'projects', status: 'implemented', milestone: 'M0' },
  { key: 'historical', status: 'planned', milestone: 'M5' },
  { key: 'newSite', status: 'implemented', milestone: 'M1' },
  { key: 'siteEditor', status: 'implemented', milestone: 'M1' },
  { key: 'generator', status: 'partial', milestone: 'M4' },
  { key: 'proposalViewer', status: 'implemented', milestone: 'M2' },
  { key: 'floorPlans', status: 'implemented', milestone: 'M2' },
  { key: 'studio3d', status: 'implemented', milestone: 'M2' },
  { key: 'comparison', status: 'implemented', milestone: 'M3' },
  { key: 'finance', status: 'implemented', milestone: 'M3' },
  { key: 'projectManagement', status: 'partial', milestone: 'M6' },
  { key: 'versions', status: 'implemented', milestone: 'M3' },
  { key: 'cad', status: 'partial', milestone: 'M7' },
  { key: 'users', status: 'implemented', milestone: 'M0' },
  { key: 'settings', status: 'partial', milestone: 'M0' },
]
