import { defineConfig } from 'vitest/config'
export default defineConfig({ test: { include: ['apps/api/test/**/*.test.ts', 'packages/*/test/**/*.test.ts', 'apps/web/test/**/*.test.ts'], testTimeout: 30000, hookTimeout: 40000 } })
