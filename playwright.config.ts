import { defineConfig } from '@playwright/test'

export default defineConfig({
  testMatch: 'tests/*.spec.ts',
  use: {
    baseURL: 'http://127.0.0.1:4173/TinyTitan/',
    launchOptions: { executablePath: process.env.CHROMIUM_PATH }
  },
  webServer: { command: 'npm run preview', url: 'http://127.0.0.1:4173/TinyTitan/', reuseExistingServer: !process.env.CI }
})
