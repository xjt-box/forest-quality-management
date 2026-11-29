import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)
const backendRoot = resolve(fileURLToPath(new URL('..', import.meta.url)))
const projectRoot = resolve(backendRoot, '..')
const fixtureRoot = join(backendRoot, 'tests', 'fixtures')
const port = 18084
const dataDir = await mkdtemp(join(tmpdir(), 'forest-quality-document-smoke-'))
const documentDir = await mkdtemp(join(tmpdir(), 'forest-quality-document-fixture-'))

function firstExecutable(candidates) {
  return candidates.find((candidate) => candidate && (candidate.includes('/') ? existsSync(candidate) : (process.env.PATH || '').split(':').some((directory) => existsSync(join(directory, candidate)))))
}

const officeBin = firstExecutable([
  process.env.FOREST_QUALITY_OFFICE_BIN,
  '/Users/afeicn/.cache/codex-runtimes/codex-primary-runtime/dependencies/bin/override/soffice',
  '/usr/bin/soffice',
  'soffice',
])
const pdfToTextBin = firstExecutable([process.env.FOREST_QUALITY_PDFTOTEXT_BIN, '/opt/homebrew/bin/pdftotext', 'pdftotext'])
const unzipBin = firstExecutable([process.env.FOREST_QUALITY_ARCHIVE_BIN, '/usr/bin/unzip', 'unzip'])
assert.ok(officeBin, '生产文档冒烟测试需要可执行的 LibreOffice soffice。')
assert.ok(pdfToTextBin, '生产文档冒烟测试需要可执行的 pdftotext。')
assert.ok(unzipBin, '生产文档冒烟测试需要可执行的 unzip。')

const taskSource = join(documentDir, 'task-input.txt')
const taskMissingSource = join(documentDir, 'task-missing.md')
const taskPdf = join(documentDir, 'task-input.pdf')
const taskDocx = join(documentDir, 'task-input.docx')
const quoteSource = join(documentDir, 'budget-input.csv')
const quoteXlsx = join(documentDir, 'budget-input.xlsx')
await writeFile(taskSource, await readFile(join(fixtureRoot, '07_任务书-完整字段.md')))
await writeFile(taskMissingSource, await readFile(join(fixtureRoot, '08_任务书-缺字段.md')))
await writeFile(quoteSource, await readFile(join(fixtureRoot, '13_概算价格来源.csv')))
await execFileAsync(officeBin, ['--headless', '--convert-to', 'pdf', '--outdir', documentDir, taskSource])
await execFileAsync(officeBin, ['--headless', '--convert-to', 'docx', '--outdir', documentDir, taskSource])
await execFileAsync(officeBin, ['--headless', '--convert-to', 'xlsx', '--outdir', documentDir, quoteSource])
assert.ok(existsSync(taskPdf))
assert.ok(existsSync(taskDocx))
assert.ok(existsSync(quoteXlsx))

const server = spawn(process.execPath, ['src/server.mjs'], {
  cwd: backendRoot,
  env: {
    ...process.env,
    PORT: String(port),
    HOST: '127.0.0.1',
    FOREST_QUALITY_DATA_DIR: dataDir,
    FOREST_QUALITY_OFFICE_BIN: officeBin,
    FOREST_QUALITY_PDFTOTEXT_BIN: pdfToTextBin,
    FOREST_QUALITY_ARCHIVE_BIN: unzipBin,
  },
  stdio: ['ignore', 'pipe', 'pipe'],
})

function request(path, options = {}) {
  return fetch(`http://127.0.0.1:${port}${path}`, options).then(async (response) => ({ response, body: await response.json() }))
}

async function waitForHealth() {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    try {
      const result = await request('/api/health')
      if (result.response.ok) return
    } catch {}
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 50))
  }
  throw new Error('文档冒烟测试服务未能启动')
}

async function upload(projectId, type, filePath, fileName) {
  const form = new FormData()
  form.append('file', new File([await readFile(filePath)], fileName))
  return request(`/api/projects/${projectId}/data-package/datasets/${type}`, { method: 'POST', body: form })
}

try {
  await waitForHealth()
  const capabilities = await request('/api/capabilities')
  assert.equal(capabilities.response.status, 200, JSON.stringify(capabilities.body))
  assert.equal(capabilities.body.documents.status, 'READY')
  assert.equal(capabilities.body.documents.tools.pdftotext, 'READY')

  const form = JSON.parse(await readFile(join(fixtureRoot, '01_有效项目档案.json'), 'utf8'))
  delete form.sourceMode
  const created = await request('/api/projects', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ form, status: 'READY_FOR_DATA' }) })
  assert.equal(created.response.status, 201, JSON.stringify(created.body))
  const projectId = created.body.id

  const pdf = await upload(projectId, 'TASK_BOOK', taskPdf, '任务书-真实PDF.pdf')
  assert.equal(pdf.response.status, 200, JSON.stringify(pdf.body))
  let taskBook = pdf.body.datasets.find((dataset) => dataset.type === 'TASK_BOOK')
  assert.equal(taskBook.status, 'QUALITY_REVIEW')
  assert.equal(taskBook.qualityReport.checks[0].status, 'PASS')
  assert.equal(taskBook.notes[0], '已使用 pdftotext 提取文档文本。')
  assert.equal(taskBook.qualityReport.extractedFields.projectName, '青岭演示林场森林质量提升示范项目')
  assert.equal(taskBook.qualityReport.extractedFields.plannedArea, '920')
  assert.equal(taskBook.qualityReport.extractedFields.startDate, '2026-01-01')
  assert.equal(taskBook.qualityReport.extractedFields.endDate, '2026-12-31')

  const docx = await upload(projectId, 'TASK_BOOK', taskDocx, '任务书-真实Word.docx')
  assert.equal(docx.response.status, 200, JSON.stringify(docx.body))
  taskBook = docx.body.datasets.find((dataset) => dataset.type === 'TASK_BOOK')
  assert.equal(taskBook.status, 'QUALITY_REVIEW')
  assert.equal(taskBook.notes[0], '已使用 DOCX XML 提取文档文本。')
  assert.equal(taskBook.qualityReport.extractedFields.deliveryScope, '说明书、概算表、空间数据包、落图成果清单')

  const missingCreated = await request('/api/projects', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ form, status: 'READY_FOR_DATA' }) })
  assert.equal(missingCreated.response.status, 201, JSON.stringify(missingCreated.body))
  const missingTask = await upload(missingCreated.body.id, 'TASK_BOOK', taskMissingSource, '任务书-缺字段.md')
  assert.equal(missingTask.response.status, 200, JSON.stringify(missingTask.body))
  const missingTaskBook = missingTask.body.datasets.find((dataset) => dataset.type === 'TASK_BOOK')
  assert.equal(missingTaskBook.status, 'NEEDS_MAPPING')
  assert.equal(missingTaskBook.qualityReport.checks[0].status, 'WARNING')
  assert.match(missingTaskBook.notes[0], /建设开始日期/)
  assert.match(missingTaskBook.notes[0], /建设结束日期/)
  assert.equal(missingTaskBook.qualityReport.extractedFields.investment, '')

  const xlsx = await upload(projectId, 'SEEDLING_QUOTE', quoteXlsx, '苗木询价-真实Excel.xlsx')
  assert.equal(xlsx.response.status, 200, JSON.stringify(xlsx.body))
  const quote = xlsx.body.datasets.find((dataset) => dataset.type === 'SEEDLING_QUOTE')
  assert.equal(quote.status, 'QUALITY_REVIEW')
  assert.equal(quote.notes[0], '已使用 LibreOffice 读取工作簿活动表。')
  assert.equal(quote.qualityReport.featureCount, '3 条价格依据')

  console.log(JSON.stringify({ ok: true, projectId, documents: ['PDF', 'DOCX', 'XLSX'], taskBookStatus: taskBook.status, missingTaskStatus: missingTaskBook.status, quoteStatus: quote.status, parserNotes: [taskBook.notes[0], quote.notes[0]] }))
} finally {
  if (server.exitCode === null && server.signalCode === null) {
    const closed = new Promise((resolvePromise) => server.once('close', resolvePromise))
    server.kill('SIGTERM')
    await closed
  }
  await rm(dataDir, { recursive: true, force: true })
  await rm(documentDir, { recursive: true, force: true })
}
