import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const backendRoot = resolve(fileURLToPath(new URL('..', import.meta.url)))
const projectRoot = resolve(backendRoot, '..')
const frontendDist = join(projectRoot, 'frontend', 'dist')
const port = 18086
const dataDir = await mkdtemp(join(tmpdir(), 'forest-quality-routes-'))
const server = spawn(process.execPath, ['src/server.mjs'], {
  cwd: backendRoot,
  env: {
    ...process.env,
    PORT: String(port),
    HOST: '127.0.0.1',
    FOREST_QUALITY_DATA_DIR: dataDir,
    FOREST_QUALITY_FRONTEND_DIST: frontendDist,
  },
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
  throw new Error('路由测试服务未能启动')
}

const canonicalRoutes = [
  '/forest-quality/portal',
  '/forest-quality/archive',
  '/forest-quality/import',
  '/forest-quality/gate',
  '/forest-quality/scheme',
  '/forest-quality/budget',
  '/forest-quality/document',
  '/forest-quality/review',
  '/forest-quality/cycle',
  '/forest-quality/diagnosis',
  '/forest-quality/evaluation',
]

const reviewedRoutes = [
  '/forest-quality/agent/design/overview',
  '/forest-quality/agent/design/project-archive',
  '/forest-quality/agent/design/data-ingest?projectId=FQ-20260919-001',
  '/forest-quality/agent/design/decision?projectId=FQ-20260919-001',
  '/forest-quality/agent/design/budget?projectId=FQ-20260919-001',
  '/forest-quality/agent/design/deliverables?projectId=FQ-20260919-001',
  '/forest-quality/agent/design/review?projectId=FQ-20260919-001',
  '/forest-quality/agent/cycle/overview?projectId=FQ-20260919-001',
  '/forest-quality/agent/diagnosis/overview?projectId=FQ-20260919-001',
  '/forest-quality/agent/evaluation/overview?projectId=FQ-20260919-001',
]

try {
  await waitForHealth()
  for (const path of [...canonicalRoutes, ...reviewedRoutes]) {
    const result = await request(path)
    assert.equal(result.response.status, 200, path)
    assert.match(result.response.headers.get('content-type') || '', /text\/html/, path)
    assert.match(result.text, /id="root"/, path)
  }

  const unknownApi = await request('/api/projects/route-smoke-missing')
  assert.equal(unknownApi.response.status, 404)
  const unknownApiBody = JSON.parse(unknownApi.text)
  assert.equal(unknownApiBody.error.code, 'PROJECT_NOT_FOUND')

  console.log(JSON.stringify({
    ok: true,
    canonicalRouteCount: canonicalRoutes.length,
    reviewedRouteCount: reviewedRoutes.length,
    unknownApiStatus: unknownApi.response.status,
  }))
} finally {
  if (server.exitCode === null && server.signalCode === null) {
    const closed = new Promise((resolvePromise) => server.once('close', resolvePromise))
    server.kill('SIGTERM')
    await closed
  }
  await rm(dataDir, { recursive: true, force: true })
}
