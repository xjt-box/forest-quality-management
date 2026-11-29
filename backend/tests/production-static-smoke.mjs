import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const backendRoot = resolve(fileURLToPath(new URL('..', import.meta.url)))
const projectRoot = resolve(backendRoot, '..')
const frontendDist = join(projectRoot, 'frontend', 'dist')
const port = 18085
const dataDir = await mkdtemp(join(tmpdir(), 'forest-quality-static-'))
assert.ok(existsSync(join(frontendDist, 'index.html')), '静态资源测试需要先构建 frontend/dist。')

const server = spawn(process.execPath, ['src/server.mjs'], {
  cwd: backendRoot,
  env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', FOREST_QUALITY_DATA_DIR: dataDir, FOREST_QUALITY_FRONTEND_DIST: frontendDist },
  stdio: ['ignore', 'pipe', 'pipe'],
})

async function request(path) {
  const response = await fetch(`http://127.0.0.1:${port}${path}`)
  return { response, text: await response.text() }
}

async function waitForHealth() {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    try {
      const result = await request('/api/health')
      if (result.response.ok) return
    } catch {}
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 50))
  }
  throw new Error('静态资源测试服务未能启动')
}

try {
  await waitForHealth()
  const shell = await request('/forest-quality/')
  assert.equal(shell.response.status, 200)
  assert.match(shell.response.headers.get('content-type') || '', /text\/html/)
  assert.match(shell.text, /id="root"/)

  const deepRoute = await request('/forest-quality/agent/design/data-ingest')
  assert.equal(deepRoute.response.status, 200)
  assert.match(deepRoute.text, /id="root"/)

  const indexHtml = await readFile(join(frontendDist, 'index.html'), 'utf8')
  const assetMatch = indexHtml.match(/(?:src|href)="(\/forest-quality\/assets\/[^\"]+)"/)
  assert.ok(assetMatch, '生产构建应包含带 base path 的静态资源引用。')
  const asset = await request(assetMatch[1])
  assert.equal(asset.response.status, 200)
  assert.ok(asset.text.length > 100)

  const missingAsset = await request('/forest-quality/assets/not-found.js')
  assert.equal(missingAsset.response.status, 404)
  const missingAssetBody = JSON.parse(missingAsset.text)
  assert.equal(missingAssetBody.error.code, 'FRONTEND_ASSET_NOT_FOUND')

  console.log(JSON.stringify({ ok: true, frontendDist, shellStatus: shell.response.status, deepRouteStatus: deepRoute.response.status, assetPath: assetMatch[1], assetStatus: asset.response.status, missingAssetStatus: missingAsset.response.status }))
} finally {
  if (server.exitCode === null && server.signalCode === null) {
    const closed = new Promise((resolvePromise) => server.once('close', resolvePromise))
    server.kill('SIGTERM')
    await closed
  }
  await rm(dataDir, { recursive: true, force: true })
}
