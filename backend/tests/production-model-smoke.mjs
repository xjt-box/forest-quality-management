import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const backendRoot = resolve(fileURLToPath(new URL('..', import.meta.url)))
const projectRoot = resolve(backendRoot, '..')
const fixtureRoot = join(backendRoot, 'tests', 'fixtures')
const port = Number(process.env.FOREST_QUALITY_MODEL_TEST_PORT || 18084)
const requiredModelEnv = ['FOREST_QUALITY_MODEL_BASE_URL', 'FOREST_QUALITY_MODEL_API_KEY', 'FOREST_QUALITY_MODEL_NAME']
for (const key of requiredModelEnv) {
  if (!process.env[key]) throw new Error(`运行真实模型验收前必须配置 ${key}`)
}

const dataDir = await mkdtemp(join(tmpdir(), 'forest-quality-model-smoke-'))
const server = spawn(process.execPath, ['src/server.mjs'], {
  cwd: backendRoot,
  env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', FOREST_QUALITY_DATA_DIR: dataDir },
  stdio: ['ignore', 'pipe', 'pipe'],
})

function request(path, options = {}) {
  return fetch(`http://127.0.0.1:${port}${path}`, options).then(async (response) => {
    const body = await response.json()
    return { response, body }
  })
}

async function waitForHealth() {
  for (let attempt = 0; attempt < 120; attempt += 1) {
    try {
      const result = await request('/api/health')
      if (result.response.ok) return
    } catch {}
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 100))
  }
  throw new Error('真实模型验收服务未能启动')
}

async function upload(projectId, type, filename) {
  const form = new FormData()
  form.append('file', new File([await readFile(join(fixtureRoot, filename))], filename))
  return request(`/api/projects/${projectId}/data-package/datasets/${type}`, { method: 'POST', body: form })
}

try {
  await waitForHealth()
  const initialCapabilities = await request('/api/capabilities')
  assert.equal(initialCapabilities.response.status, 200)
  assert.equal(initialCapabilities.body.model.status, 'CONFIGURED')
  assert.equal(initialCapabilities.body.model.model, process.env.FOREST_QUALITY_MODEL_NAME)

  const projectForm = JSON.parse(await readFile(join(fixtureRoot, '01_有效项目档案.json'), 'utf8'))
  delete projectForm.sourceMode
  const created = await request('/api/projects', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ form: projectForm, status: 'READY_FOR_DATA' }) })
  assert.equal(created.response.status, 201)
  const projectId = created.body.id

  for (const [type, filename] of [['SMALL_CLASS_VECTOR', '04_小班矢量-正常样本.csv'], ['TASK_BOOK', '07_任务书-完整字段.md'], ['DEM', '11_DEM-部分覆盖.md']]) {
    const uploaded = await upload(projectId, type, filename)
    assert.equal(uploaded.response.status, 200)
  }
  const acknowledged = await request(`/api/projects/${projectId}/data-package/acknowledge`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ actor: '真实模型验收' }) })
  assert.equal(acknowledged.response.status, 200)
  const confirmed = await request(`/api/projects/${projectId}/data-package/confirm`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ actor: '真实模型验收' }) })
  assert.equal(confirmed.response.status, 200)
  assert.equal(confirmed.body.status, 'READY_FOR_DESIGN')

  const diagnosis = await request(`/api/projects/${projectId}/agents/diagnosis/generate`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ actor: '真实规则服务' }) })
  assert.equal(diagnosis.response.status, 201)
  const review = await request(`/api/projects/${projectId}/agents/diagnosis/model-review`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ actor: '真实模型服务' }) })
  assert.equal(review.response.status, 201, `真实模型调用失败：${review.body?.error?.code || 'UNKNOWN'} ${review.body?.error?.message || ''}`)
  assert.equal(review.body.record.sourceMode, 'model')
  assert.equal(review.body.record.provenance.service, 'openai-compatible-chat-completions')
  assert.equal(review.body.record.model, process.env.FOREST_QUALITY_MODEL_NAME)
  assert.ok(review.body.record.generatedAt)
  assert.ok(typeof review.body.record.summary === 'string')

  const finalCapabilities = await request('/api/capabilities')
  assert.equal(finalCapabilities.response.status, 200)
  assert.equal(finalCapabilities.body.model.status, 'READY')
  assert.equal(finalCapabilities.body.model.model, process.env.FOREST_QUALITY_MODEL_NAME)
  console.log(JSON.stringify({ ok: true, projectId, model: finalCapabilities.body.model.model, modelStatus: finalCapabilities.body.model.status, sourceMode: review.body.record.sourceMode, latencyMs: review.body.record.provenance.latencyMs }))
} finally {
  if (server.exitCode === null && server.signalCode === null) {
    const closed = new Promise((resolvePromise) => server.once('close', resolvePromise))
    server.kill('SIGTERM')
    await closed
  }
  await rm(dataDir, { recursive: true, force: true })
}
