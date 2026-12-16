import {defineConfig,devices} from '@playwright/test'

export default defineConfig({
  testDir:'./tests',
  testMatch:'**/*.spec.ts',
  forbidOnly:!!process.env.CI,
  retries:0,
  workers:1,
  reporter:'list',
  use:{
    baseURL:process.env.TEST_BASE_URL||'http://127.0.0.1:3000',
    trace:'off',
  },
  projects:[
    {name:'chromium',use:{...devices['Desktop Chrome'],launchOptions:{executablePath:process.env.CHROMIUM_PATH}}},
    {name:'firefox',use:{...devices['Desktop Firefox']}},
    {name:'webkit',use:{...devices['Desktop Safari']}}
  ],
})
