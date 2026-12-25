import { defineConfig } from '@playwright/test'

// Each journey starts from an empty system, so each has its own server
const journeys = { journey: 4198, plot: 4196, design: 4194 }
export default defineConfig({
  testDir: 'e2e', timeout: 40000, reporter: 'list', fullyParallel: true,
  use: { channel: 'chrome', screenshot: 'only-on-failure' },
  projects: Object.entries(journeys).map(([name, port]) => ({ name, testMatch: `${name}.spec.ts`, use: { baseURL: `http://localhost:${port}` } })),
  webServer: Object.values(journeys).map(port => ({ command: 'node e2e/demo.ts', env: { EMPTY: '1', PORT: String(port) }, url: `http://localhost:${port}`, reuseExistingServer: false })),
})
