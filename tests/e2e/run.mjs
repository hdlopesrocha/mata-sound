// Orchestrates the browser end-to-end test: fixture generation → production build →
// local preview server → smoke.mjs → cleanup. Requires a Chromium binary
// (set CHROME_PATH or have playwright's chromium installed).
import { spawn, spawnSync } from 'node:child_process'
import net from 'node:net'
import path from 'node:path'

const root = process.cwd()

function run(cmd, args, opts = {}) {
  const res = spawnSync(cmd, args, { stdio: 'inherit', cwd: root, ...opts })
  if (res.status !== 0) process.exit(res.status ?? 1)
}

function waitForPort(port, timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    const start = Date.now()
    const tryOnce = () => {
      const sock = net.connect(port, '127.0.0.1')
      sock.once('connect', () => {
        sock.end()
        resolve()
      })
      sock.once('error', () => {
        sock.destroy()
        if (Date.now() - start > timeoutMs) reject(new Error('Preview server did not start'))
        else setTimeout(tryOnce, 150)
      })
    }
    tryOnce()
  })
}

console.log('→ generating WAV fixtures')
run('node', ['tests/e2e/make-fixtures.mjs'])
console.log('→ building production bundle')
run('npm', ['run', 'build'])

const port = 4173
const server = spawn('npx', ['vite', 'preview', '--port', String(port), '--host', '127.0.0.1'], { cwd: root, stdio: 'ignore' })
let exitCode = 0
try {
  await waitForPort(port)
  for (const script of ['smoke.mjs', 'cue-regression.mjs', 'cue-edge.mjs', 'real-user.mjs', 'loops.mjs', 'effects.mjs', 'visuals.mjs', 'grv6-top.mjs']) {
    console.log(`→ running browser e2e test ${script} against http://127.0.0.1:${port}`)
    const res = spawnSync('node', ['tests/e2e/' + script], {
      stdio: 'inherit',
      cwd: root,
      env: { ...process.env, APP_URL: `http://127.0.0.1:${port}/` },
    })
    if ((res.status ?? 1) !== 0) exitCode = res.status ?? 1
  }
} catch (err) {
  console.error(err)
  exitCode = 1
} finally {
  server.kill('SIGTERM')
}
process.exit(exitCode)
