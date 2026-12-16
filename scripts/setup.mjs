import { randomBytes } from 'node:crypto'
import { existsSync, writeFileSync } from 'node:fs'

if (process.env.IRON_SESSION_SECRET_KEY || ['.env', '.env.local', '.env.development.local', '.env.production.local'].some(file => existsSync(file))) {
  console.log('Existing configuration detected. Left all files unchanged. Check IRON_SESSION_SECRET_KEY before generating.')
} else {
  writeFileSync('.env.local', 'NEXT_TELEMETRY_DISABLED=1\nIRON_SESSION_SECRET_KEY=' + randomBytes(48).toString('hex') + '\n', { flag: 'wx', mode: 0o600 })
  console.log('Created a private session secret in .env.local. Keep this file on your machine.')
}
