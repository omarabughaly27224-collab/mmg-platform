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
export const auditQuery = z.object({ before: z.coerce.number().int().positive().optional(), limit: z.coerce.number().int().min(1).max(200).default(50) })

export type Role = { id: string; name: string; permissions: Permission[] }
export type User = { id: string; name: string; email: string; roleId: string; active: boolean }
export type Project = z.infer<typeof projectInput> & { id: string; version: number; updatedAt: string }
export type AuditEntry = { id: number; at: string; userEmail: string; action: string; entity: string; entityId: string; details: unknown }

// Feature labels. "implemented" is allowed only when the acceptance tests of the feature pass.
export type FeatureStatus = 'implemented' | 'partial' | 'simulated' | 'planned'
export const FEATURES: { key: string; status: FeatureStatus; milestone: string }[] = [
  { key: 'dashboard', status: 'planned', milestone: 'M6' },
  { key: 'projects', status: 'implemented', milestone: 'M0' },
  { key: 'historical', status: 'planned', milestone: 'M5' },
  { key: 'newSite', status: 'planned', milestone: 'M1' },
  { key: 'siteEditor', status: 'planned', milestone: 'M1' },
  { key: 'generator', status: 'planned', milestone: 'M4' },
  { key: 'proposalViewer', status: 'planned', milestone: 'M2' },
  { key: 'floorPlans', status: 'planned', milestone: 'M2' },
  { key: 'studio3d', status: 'planned', milestone: 'M2' },
  { key: 'comparison', status: 'planned', milestone: 'M3' },
  { key: 'finance', status: 'planned', milestone: 'M3' },
  { key: 'projectManagement', status: 'planned', milestone: 'M6' },
  { key: 'versions', status: 'planned', milestone: 'M3' },
  { key: 'users', status: 'implemented', milestone: 'M0' },
  { key: 'settings', status: 'partial', milestone: 'M0' },
]
