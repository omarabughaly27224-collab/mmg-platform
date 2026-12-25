import { betterAuth } from 'better-auth'
import { drizzleAdapter } from 'better-auth/adapters/drizzle'
import { eq } from 'drizzle-orm'
import type { Db } from './db.ts'
import * as schema from './schema.ts'

export function createAuth(db: Db, { secret, baseURL }: { secret: string; baseURL: string }) {
  return betterAuth({
    secret, baseURL, basePath: '/api/auth', trustedOrigins: [baseURL], telemetry: { enabled: false },
    database: drizzleAdapter(db, { provider: 'pg', schema }),
    emailAndPassword: { enabled: true, disableSignUp: true, minPasswordLength: 10, maxPasswordLength: 128, revokeSessionsOnPasswordReset: true },
    user: { additionalFields: { roleId: { type: 'string', required: true, input: false }, active: { type: 'boolean', required: false, input: false } } },
    session: { expiresIn: 60 * 60 * 12, updateAge: 60 * 60 },
    // Memory storage is enough for one server process. shortcut: per process, move to database storage when running several.
    rateLimit: { enabled: true, window: 60, max: 100, customRules: { '/sign-in/email': { window: 60, max: 5 }, '/get-session': false } },
    advanced: { cookiePrefix: `mmg-${new URL(baseURL).port || 'web'}`, ipAddress: { ipAddressHeaders: ['x-mmg-client-ip'] } },
    databaseHooks: {
      session: { create: { before: async s => {
        const [u] = await db.select({ active: schema.user.active }).from(schema.user).where(eq(schema.user.id, s.userId))
        return u?.active ? undefined : false
      } } },
    },
  })
}
export type Auth = ReturnType<typeof createAuth>
