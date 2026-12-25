import { defineConfig } from '@playwright/test'
export default defineConfig({
  testDir: 'e2e', timeout: 40000, reporter: 'list',
  use: { baseURL: 'http://localhost:4198', channel: 'chrome', screenshot: 'only-on-failure' },
  webServer: { command: 'node e2e/demo.ts', env: { EMPTY: '1', PORT: '4198' }, url: 'http://localhost:4198', reuseExistingServer: false },
})
