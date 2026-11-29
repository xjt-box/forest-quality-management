import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const backendRoot = resolve(fileURLToPath(new URL('..', import.meta.url)))
const projectRoot = resolve(backendRoot, '..')
const fixtureRoot = join(backendRoot, 'tests', 'fixtures')
const port = 18086
const dataDir = await mkdtemp(join(tmpdir(), 'forest-quality-auth-smoke-'))
const server = spawn(process.execPath, ['src/server.mjs'], {
  cwd: backendRoot,
  env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', FOREST_QUALITY_DATA_DIR: dataDir, FOREST_QUALITY_AUTH_MODE: 'proxy' },
  stdio: ['ignore', 'pipe', 'pipe'],
})

function request(path, options = {}) {
  return fetch(`http://127.0.0.1:${port}${path}`, options).then(async (response) => ({ response, body: await response.json() }))
}

function identityHeaders(actor, role) {
  return { 'x-authenticated-user': actor, 'x-authenticated-role': role }
}

async function waitForHealth() {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    try {
      const result = await request('/api/health')
      if (result.response.ok) return
    } catch {}
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 50))
  }
  throw new Error('权限验收服务未能启动')
}

try {
  await waitForHealth()
  const health = await request('/api/health')
  assert.equal(health.response.status, 200)

  const unauthenticated = await request('/api/projects')
  assert.equal(unauthenticated.response.status, 401, JSON.stringify(unauthenticated.body))
  assert.equal(unauthenticated.body.error.code, 'AUTHENTICATION_REQUIRED')

  const unknownRole = await request('/api/projects', { headers: identityHeaders('unknown-user', 'INTERN') })
  assert.equal(unknownRole.response.status, 403, JSON.stringify(unknownRole.body))
  assert.equal(unknownRole.body.error.code, 'ROLE_NOT_ALLOWED')

  const projectForm = JSON.parse(await readFile(join(fixtureRoot, '01_有效项目档案.json'), 'utf8'))
  delete projectForm.sourceMode
  const forbiddenCreate = await request('/api/projects', {
    method: 'POST',
    headers: { ...identityHeaders('reviewer-user', 'REVIEWER'), 'content-type': 'application/json' },
    body: JSON.stringify({ form: projectForm, status: 'READY_FOR_DATA', actor: '冒充创建人' }),
  })
  assert.equal(forbiddenCreate.response.status, 403, JSON.stringify(forbiddenCreate.body))
  assert.equal(forbiddenCreate.body.error.code, 'ROLE_FORBIDDEN')

  const created = await request('/api/projects', {
    method: 'POST',
    headers: { ...identityHeaders('designer-user', 'DESIGNER'), 'content-type': 'application/json' },
    body: JSON.stringify({ form: projectForm, status: 'READY_FOR_DATA', actor: '请求体伪造人' }),
  })
  assert.equal(created.response.status, 201, JSON.stringify(created.body))
  const projectId = created.body.id

  const forbiddenDataAction = await request(`/api/projects/${projectId}/data-package/acknowledge`, {
    method: 'POST',
    headers: { ...identityHeaders('reviewer-user', 'REVIEWER'), 'content-type': 'application/json' },
    body: JSON.stringify({ actor: '请求体伪造人' }),
  })
  assert.equal(forbiddenDataAction.response.status, 403, JSON.stringify(forbiddenDataAction.body))

  const uploadForm = new FormData()
  uploadForm.append('file', new File([await readFile(join(fixtureRoot, '04_小班矢量-正常样本.csv'))], '真实小班资料.csv'))
  const uploaded = await request(`/api/projects/${projectId}/data-package/datasets/SMALL_CLASS_VECTOR`, { method: 'POST', headers: identityHeaders('data-manager-user', 'DATA_MANAGER'), body: uploadForm })
  assert.equal(uploaded.response.status, 200, JSON.stringify(uploaded.body))
  const audit = await request(`/api/projects/${projectId}/data-package/audit`, { headers: identityHeaders('data-manager-user', 'DATA_MANAGER') })
  assert.equal(audit.response.status, 200, JSON.stringify(audit.body))
  assert.equal(audit.body.items[0].actor, 'data-manager-user')
  assert.equal(audit.body.items[0].actorRole, 'DATA_MANAGER')

  const dataActionWithoutFiles = await request(`/api/projects/${projectId}/data-package/acknowledge`, { method: 'POST', headers: { ...identityHeaders('data-manager-user', 'DATA_MANAGER'), 'content-type': 'application/json' }, body: JSON.stringify({ actor: '请求体伪造人' }) })
  assert.equal(dataActionWithoutFiles.response.status, 200, JSON.stringify(dataActionWithoutFiles.body))
  assert.equal(dataActionWithoutFiles.body.status, 'NEEDS_CONFIRMATION')
  console.log(JSON.stringify({ ok: true, projectId, unauthenticated: unauthenticated.body.error.code, forbidden: forbiddenDataAction.body.error.code, auditRole: audit.body.items[0].actorRole }))
} finally {
  if (server.exitCode === null && server.signalCode === null) {
    const closed = new Promise((resolvePromise) => server.once('close', resolvePromise))
    server.kill('SIGTERM')
    await closed
  }
  await rm(dataDir, { recursive: true, force: true })
}
